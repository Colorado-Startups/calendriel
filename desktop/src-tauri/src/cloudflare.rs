//! $0 Cloudflare Free Tier Worker + SQLite Durable Object deployer.
//! Uses `new_sqlite_classes: ["CalendrielMirror"]` and `keep_bindings: ["secret_text"]`
//! so re-deploys preserve SYNC_WEBHOOK_SECRET. Never provisions D1 or R2 billing.

use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub const CF_API: &str = "https://api.cloudflare.com/client/v4";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CloudflareAccount {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", content = "detail", rename_all = "kebab-case")]
#[allow(dead_code)]
pub enum DeployError {
    NotConnected,
    Expired,
    NoAccess,
    PlanLimit(String),
    Refused(String),
    Network(String),
}

pub fn validate_account_id(id: &str) -> Result<&str, DeployError> {
    let trimmed = id.trim();
    if trimmed.len() == 32 && trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(trimmed)
    } else {
        Err(DeployError::Refused(String::from("Invalid Cloudflare account ID format")))
    }
}

pub fn validate_script_name(name: &str) -> Result<String, DeployError> {
    let clean = name.trim().to_ascii_lowercase();
    if clean.is_empty()
        || clean.len() > 63
        || !clean.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        || clean.starts_with('-')
        || clean.ends_with('-')
    {
        return Err(DeployError::Refused(String::from(
            "Worker name must use lowercase letters, digits, or hyphens",
        )));
    }
    Ok(clean)
}

pub fn scrub_token(msg: &str, token: &str) -> String {
    if token.is_empty() {
        msg.to_owned()
    } else {
        msg.replace(token, "...")
    }
}

pub fn build_calendriel_worker_multipart(worker_js: &str, initial_migration: bool) -> (String, Vec<u8>) {
    let boundary = "CalendrielBoundary8e4f1a";
    let mut meta = json!({
        "main_module": "worker.mjs",
        "compatibility_date": "2026-12-01",
        "bindings": [
            { "type": "durable_object_namespace", "name": "MIRROR", "class_name": "CalendrielMirror" }
        ],
        "keep_bindings": ["secret_text"]
    });
    if initial_migration {
        meta["migrations"] = json!({
            "new_sqlite_classes": ["CalendrielMirror"],
            "new_tag": "v1"
        });
    }

    let mut body = Vec::new();
    let push_part = |buf: &mut Vec<u8>, disp: &str, ct: &str, data: &[u8]| {
        buf.extend_from_slice(
            format!("--{boundary}\r\nContent-Disposition: {disp}\r\nContent-Type: {ct}\r\n\r\n").as_bytes(),
        );
        buf.extend_from_slice(data);
        buf.extend_from_slice(b"\r\n");
    };
    let meta_bytes = serde_json::to_vec(&meta).expect("metadata json");
    push_part(&mut body, "form-data; name=\"metadata\"", "application/json", &meta_bytes);
    push_part(
        &mut body,
        "form-data; name=\"worker.mjs\"; filename=\"worker.mjs\"",
        "application/javascript+module",
        worker_js.as_bytes(),
    );
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    (format!("multipart/form-data; boundary={boundary}"), body)
}

pub async fn cf_list_accounts(client: &reqwest::Client, token: &str) -> Result<Vec<CloudflareAccount>, DeployError> {
    let resp = client
        .request(Method::GET, format!("{CF_API}/accounts"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| DeployError::Network(scrub_token(&e.to_string(), token)))?;
    let status = resp.status();
    let val: Value = resp
        .json()
        .await
        .map_err(|e| DeployError::Network(scrub_token(&e.to_string(), token)))?;
    if status.as_u16() == 401 {
        return Err(DeployError::Expired);
    }
    if status.as_u16() == 403 {
        return Err(DeployError::NoAccess);
    }
    if !status.is_success() {
        return Err(DeployError::Refused(scrub_token(&val.to_string(), token)));
    }
    let list = val
        .get("result")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|item| {
            Some(CloudflareAccount {
                id: item.get("id")?.as_str()?.to_owned(),
                name: item.get("name")?.as_str()?.to_owned(),
            })
        })
        .collect();
    Ok(list)
}

pub fn needs_initial_migration(status: u16, service_body: &Value) -> Result<bool, DeployError> {
    if status == 404 {
        return Ok(true);
    }
    if !(200..300).contains(&status) {
        return Err(DeployError::Refused(format!(
            "Cloudflare returned HTTP {status} reading Worker service status"
        )));
    }
    let tag = service_body
        .get("result")
        .and_then(|r| r.get("default_environment"))
        .and_then(|e| e.get("script"))
        .and_then(|s| s.get("migration_tag"))
        .and_then(|t| t.as_str())
        .unwrap_or("");
    Ok(tag != "v1")
}

pub async fn cf_needs_initial_migration(
    client: &reqwest::Client,
    token: &str,
    account_id: &str,
    script_name: &str,
) -> Result<bool, DeployError> {
    let acc = validate_account_id(account_id)?;
    let name = validate_script_name(script_name)?;
    let url = format!("{CF_API}/accounts/{acc}/workers/services/{name}");
    let resp = client
        .request(Method::GET, url)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| DeployError::Network(scrub_token(&e.to_string(), token)))?;
    let status = resp.status().as_u16();
    if status == 401 {
        return Err(DeployError::Expired);
    }
    if status == 403 {
        return Err(DeployError::NoAccess);
    }
    if status == 404 {
        return Ok(true);
    }
    if !(200..300).contains(&status) {
        let text = resp.text().await.unwrap_or_default();
        return Err(DeployError::Refused(scrub_token(
            &format!("Cloudflare HTTP {status}: {text}"),
            token,
        )));
    }
    let val: Value = resp
        .json()
        .await
        .map_err(|e| DeployError::Network(scrub_token(&e.to_string(), token)))?;
    needs_initial_migration(status, &val)
}

pub async fn cf_enable_workers_dev_subdomain(
    client: &reqwest::Client,
    token: &str,
    account_id: &str,
    script_name: &str,
) -> Result<String, DeployError> {
    let acc = validate_account_id(account_id)?;
    let name = validate_script_name(script_name)?;
    let sub_url = format!("{CF_API}/accounts/{acc}/workers/subdomain");
    let sub_resp = client
        .request(Method::GET, sub_url)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| DeployError::Network(scrub_token(&e.to_string(), token)))?;
    if sub_resp.status().as_u16() == 401 {
        return Err(DeployError::Expired);
    }
    let sub_val: Value = sub_resp
        .json()
        .await
        .map_err(|e| DeployError::Network(scrub_token(&e.to_string(), token)))?;
    let subdomain = sub_val
        .get("result")
        .and_then(|r| r.get("subdomain"))
        .and_then(|s| s.as_str())
        .ok_or_else(|| {
            DeployError::Refused(String::from(
                "Enable your free workers.dev subdomain in Cloudflare dashboard first",
            ))
        })?
        .to_owned();

    let en_url = format!("{CF_API}/accounts/{acc}/workers/scripts/{name}/subdomain");
    let en_resp = client
        .request(Method::POST, en_url)
        .bearer_auth(token)
        .json(&json!({ "enabled": true, "previews_enabled": false }))
        .send()
        .await
        .map_err(|e| DeployError::Network(scrub_token(&e.to_string(), token)))?;
    if !en_resp.status().is_success() {
        let text = en_resp.text().await.unwrap_or_default();
        return Err(DeployError::Refused(scrub_token(&text, token)));
    }
    Ok(format!("https://{name}.{subdomain}.workers.dev"))
}

pub async fn cf_upload_worker(
    client: &reqwest::Client,
    token: &str,
    account_id: &str,
    script_name: &str,
    worker_js: &str,
    initial_migration: bool,
) -> Result<(), DeployError> {
    let acc = validate_account_id(account_id)?;
    let name = validate_script_name(script_name)?;
    let (content_type, body) = build_calendriel_worker_multipart(worker_js, initial_migration);
    let url = format!("{CF_API}/accounts/{acc}/workers/scripts/{name}");
    let resp = client
        .request(Method::PUT, url)
        .bearer_auth(token)
        .header("Content-Type", content_type)
        .body(body)
        .send()
        .await
        .map_err(|e| DeployError::Network(scrub_token(&e.to_string(), token)))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if status.as_u16() == 401 {
        return Err(DeployError::Expired);
    }
    if status.as_u16() == 403 {
        return Err(DeployError::NoAccess);
    }
    if status.as_u16() == 402 {
        return Err(DeployError::PlanLimit(scrub_token(&text, token)));
    }
    if !status.is_success() {
        return Err(DeployError::Refused(scrub_token(&text, token)));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn multipart_contains_sqlite_mirror_and_keep_bindings_zero_d1() {
        let (ct, body) = build_calendriel_worker_multipart("export default {};", true);
        assert!(ct.starts_with("multipart/form-data; boundary="));
        let text = String::from_utf8(body).expect("utf8 body");
        assert!(text.contains("\"new_sqlite_classes\":[\"CalendrielMirror\"]"));
        assert!(text.contains("\"keep_bindings\":[\"secret_text\"]"));
        assert!(!text.contains("d1_databases"));
        assert!(!text.contains("r2_buckets"));
    }

    #[test]
    fn scrubs_bearer_token_and_validates_names() {
        assert_eq!(scrub_token("failed using tok123xyz here", "tok123xyz"), "failed using ... here");
        assert_eq!(validate_script_name("My-Cal").unwrap(), "my-cal");
        assert!(validate_script_name("-bad").is_err());
        assert!(validate_account_id("0123456789abcdef0123456789abcdef").is_ok());
        assert!(validate_account_id("short").is_err());
    }

    #[test]
    fn detects_existing_v1_migration_tag() {
        assert_eq!(needs_initial_migration(404, &Value::Null).unwrap(), true);
        assert!(needs_initial_migration(500, &Value::Null).is_err());
        assert_eq!(needs_initial_migration(200, &json!({ "result": {} })).unwrap(), true);
        assert_eq!(
            needs_initial_migration(
                200,
                &json!({ "result": { "default_environment": { "script": { "migration_tag": "v1" } } } })
            )
            .unwrap(),
            false
        );
    }
}
