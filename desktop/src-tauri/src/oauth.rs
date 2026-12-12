//! OAuth 2.0 PKCE loopback helpers (ephemeral 127.0.0.1:0) for Cloudflare Workers deployment.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use url::Url;

pub const DEFAULT_CF_AUTH_URL: &str = "https://dash.cloudflare.com/oauth2/auth";
pub const DEFAULT_CF_TOKEN_URL: &str = "https://dash.cloudflare.com/oauth2/token";
pub const DEFAULT_CF_CLIENT_ID: &str = "fe25f72a1614ac4fe1b1df92a2e8973f";
pub const CF_SCOPE: &str = "workers-scripts.admin";

pub fn resolve_client_id(input: &str) -> &str {
    let trimmed = input.trim();
    if trimmed.is_empty() { DEFAULT_CF_CLIENT_ID } else { trimmed }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PkceChallenge {
    pub verifier: String,
    pub challenge: String,
    pub state: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LoopbackCallback {
    pub code: String,
    pub state: String,
}

pub fn random_b64_bytes(len: usize) -> Result<String, String> {
    let mut buf = vec![0u8; len];
    getrandom::fill(&mut buf).map_err(|e| format!("random source unavailable: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(buf))
}

pub fn create_pkce_challenge() -> Result<PkceChallenge, String> {
    let verifier = random_b64_bytes(32)?;
    let state = random_b64_bytes(24)?;
    let digest = Sha256::digest(verifier.as_bytes());
    let challenge = URL_SAFE_NO_PAD.encode(digest);
    Ok(PkceChallenge {
        verifier,
        challenge,
        state,
    })
}

pub fn build_authorize_url(
    client_id: &str,
    redirect_uri: &str,
    pkce: &PkceChallenge,
) -> Result<String, String> {
    let cid = client_id.trim();
    if cid.is_empty() {
        return Err(String::from("Cloudflare OAuth client ID is required"));
    }
    let mut url = Url::parse(DEFAULT_CF_AUTH_URL).map_err(|e| format!("invalid auth url: {e}"))?;
    url.query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", cid)
        .append_pair("redirect_uri", redirect_uri)
        .append_pair("scope", CF_SCOPE)
        .append_pair("state", &pkce.state)
        .append_pair("code_challenge", &pkce.challenge)
        .append_pair("code_challenge_method", "S256");
    Ok(url.into())
}

pub fn parse_callback_query(request_line: &str, expected_state: &str) -> Result<LoopbackCallback, String> {
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    if method != "GET" || target.is_empty() {
        return Err(String::from("unexpected HTTP callback method"));
    }
    let full = format!("http://127.0.0.1{target}");
    let url = Url::parse(&full).map_err(|e| format!("malformed callback URL: {e}"))?;
    let mut code = None;
    let mut state = None;
    let mut err = None;
    for (k, v) in url.query_pairs() {
        if k == "code" {
            code = Some(v.into_owned());
        } else if k == "state" {
            state = Some(v.into_owned());
        } else if k == "error" {
            err = Some(v.into_owned());
        }
    }
    if let Some(reason) = err {
        return Err(format!("Cloudflare authorization declined: {reason}"));
    }
    let got_state = state.ok_or_else(|| String::from("missing OAuth state parameter"))?;
    if got_state != expected_state {
        return Err(String::from("OAuth state mismatch; callback rejected"));
    }
    let got_code = code.ok_or_else(|| String::from("missing OAuth authorization code"))?;
    Ok(LoopbackCallback {
        code: got_code,
        state: got_state,
    })
}

pub async fn bind_loopback() -> Result<(TcpListener, String), String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("failed to bind ephemeral loopback port: {e}"))?;
    let addr = listener
        .local_addr()
        .map_err(|e| format!("failed to read loopback port: {e}"))?;
    Ok((listener, format!("http://127.0.0.1:{}/callback", addr.port())))
}

pub async fn wait_for_callback(
    listener: TcpListener,
    expected_state: &str,
) -> Result<LoopbackCallback, String> {
    tokio::time::timeout(std::time::Duration::from_secs(180), async {
        loop {
            let (mut stream, _) = listener
                .accept()
                .await
                .map_err(|e| format!("loopback accept failed: {e}"))?;
            let mut buf = [0u8; 4096];
            let n = stream
                .read(&mut buf)
                .await
                .map_err(|e| format!("failed to read OAuth callback: {e}"))?;
            let raw = String::from_utf8_lossy(&buf[..n]);
            let first_line = raw.lines().next().unwrap_or("");
            let target = first_line.split_whitespace().nth(1).unwrap_or("");
            if target == "/favicon.ico" {
                let _ = stream
                    .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                    .await;
                continue;
            }
            let parsed = parse_callback_query(first_line, expected_state);
            let html = if parsed.is_ok() {
                "<!doctype html><html><body style=\"font-family:system-ui;padding:2rem;color:#001970\"><h1>Connected to Calendriel</h1><p>You can close this tab and return to the app.</p></body></html>"
            } else {
                "<!doctype html><html><body style=\"font-family:system-ui;padding:2rem;color:#001970\"><h1>Authorization Cancelled</h1><p>Return to Calendriel for details.</p></body></html>"
            };
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                html.len(),
                html
            );
            let _ = stream.write_all(resp.as_bytes()).await;
            return parsed;
        }
    })
    .await
    .map_err(|_| String::from("Cloudflare OAuth sign-in timed out after 3 minutes"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_generates_distinct_verifier_and_valid_callback() {
        let p = create_pkce_challenge().expect("pkce ok");
        assert!(p.verifier.len() >= 32);
        assert_ne!(p.verifier, p.challenge);
        let url = build_authorize_url("cf_client_demo", "http://127.0.0.1:41234/callback", &p).expect("url ok");
        assert!(url.contains("code_challenge_method=S256"));
        let cb = parse_callback_query(&format!("GET /callback?code=abc123&state={} HTTP/1.1", p.state), &p.state)
            .expect("callback ok");
        assert_eq!(cb.code, "abc123");
    }

    #[test]
    fn callback_rejects_mismatched_state() {
        let err = parse_callback_query("GET /callback?code=abc&state=wrong HTTP/1.1", "expected").unwrap_err();
        assert!(err.contains("mismatch"));
    }

    #[test]
    fn resolves_default_cf_client_id_and_single_scope() {
        assert_eq!(DEFAULT_CF_CLIENT_ID.len(), 32);
        assert_eq!(CF_SCOPE, "workers-scripts.admin");
        assert_eq!(resolve_client_id("  "), DEFAULT_CF_CLIENT_ID);
        assert_eq!(resolve_client_id("custom_id"), "custom_id");
    }
}
