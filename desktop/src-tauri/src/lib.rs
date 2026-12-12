//! Calendriel Tauri 2 application library: Mirror of Events IPC commands, PKCE OAuth,
//! OS keyring secret storage, $0 Cloudflare Worker deploy, and 8-client AI export.

pub mod bundle;
pub mod cloudflare;
pub mod github;
pub mod oauth;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

use bundle::{ClientSnippet, build_client_bundle};
use cloudflare::{CloudflareAccount, validate_script_name};
use github::{BlueprintDraft, render_blueprint_yaml};

const KEYRING_SERVICE: &str = "org.coloradostartups.calendriel";
const CF_TOKEN_NAME: &str = "cloudflare_oauth_token";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MirrorSealAction {
    pub summary: String,
    pub target_url: String,
    pub worker_name: String,
    pub approved: bool,
}

#[tauri::command]
fn preview_blueprint_command(draft: BlueprintDraft) -> Result<String, String> {
    render_blueprint_yaml(&draft)
}

#[tauri::command]
fn generate_ai_bundle_command(mcp_url: String, slug: String) -> Result<Vec<ClientSnippet>, String> {
    build_client_bundle(&mcp_url, &slug)
}

#[tauri::command]
async fn start_cloudflare_pkce(app: AppHandle, client_id: String) -> Result<Vec<CloudflareAccount>, String> {
    let cid = oauth::resolve_client_id(&client_id);
    let pkce = oauth::create_pkce_challenge()?;
    let (listener, redirect_uri) = oauth::bind_loopback().await?;
    let auth_url = oauth::build_authorize_url(cid, &redirect_uri, &pkce)?;
    app.opener()
        .open_url(&auth_url, None::<&str>)
        .map_err(|e| format!("failed to launch browser for Cloudflare OAuth: {e}"))?;
    let cb = oauth::wait_for_callback(listener, &pkce.state).await?;
    let http = reqwest::Client::new();
    let res = http
        .post(oauth::DEFAULT_CF_TOKEN_URL)
        .form(&[
            ("grant_type", "authorization_code"),
            ("client_id", cid),
            ("code", cb.code.as_str()),
            ("redirect_uri", redirect_uri.as_str()),
            ("code_verifier", pkce.verifier.as_str()),
        ])
        .send()
        .await
        .map_err(|e| format!("Cloudflare token exchange failed: {e}"))?;
    let body: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("Cloudflare token parse failed: {e}"))?;
    let access_token = body
        .get("access_token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| String::from("Cloudflare token response missing access_token"))?;
    let entry = keyring::Entry::new(KEYRING_SERVICE, CF_TOKEN_NAME)
        .map_err(|e| format!("Keyring error: {e}"))?;
    entry
        .set_password(access_token)
        .map_err(|e| format!("Keyring save error: {e}"))?;
    cloudflare::cf_list_accounts(&http, access_token)
        .await
        .map_err(|e| format!("{e:?}"))
}

#[tauri::command]
async fn deploy_calendriel_worker(
    app: AppHandle,
    account_id: String,
    script_name: String,
    worker_js_override: Option<String>,
) -> Result<String, String> {
    let clean_name = validate_script_name(&script_name).map_err(|e| format!("{e:?}"))?;
    let entry = keyring::Entry::new(KEYRING_SERVICE, CF_TOKEN_NAME)
        .map_err(|e| format!("Keyring error: {e}"))?;
    let token = entry
        .get_password()
        .map_err(|_| String::from("Cloudflare session missing; sign in first"))?;
    let worker_js = match worker_js_override {
        Some(text) if !text.trim().is_empty() => text,
        _ => {
            let res_path = app
                .path()
                .resolve("worker.mjs", tauri::path::BaseDirectory::Resource)
                .map_err(|e| format!("Bundled worker.mjs unavailable: {e}"))?;
            std::fs::read_to_string(res_path).map_err(|e| format!("Failed reading worker.mjs: {e}"))?
        }
    };
    let http = reqwest::Client::new();
    let initial_migration =
        cloudflare::cf_needs_initial_migration(&http, &token, &account_id, &clean_name)
            .await
            .map_err(|e| format!("{e:?}"))?;
    cloudflare::cf_upload_worker(&http, &token, &account_id, &clean_name, &worker_js, initial_migration)
        .await
        .map_err(|e| format!("{e:?}"))?;
    cloudflare::cf_enable_workers_dev_subdomain(&http, &token, &account_id, &clean_name)
        .await
        .map_err(|e| format!("{e:?}"))
}

#[tauri::command]
fn confirm_mirror_seal(app: AppHandle) -> Result<(), String> {
    app.emit("mirror-seal-approved", true)
        .map_err(|e| format!("failed to emit seal approval: {e}"))?;
    if let Some(win) = app.get_webview_window("mirror-seal") {
        let _ = win.close();
    }
    Ok(())
}

#[tauri::command]
async fn open_mirror_seal_dialog(app: AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("mirror-seal") {
        let _ = existing.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(&app, "mirror-seal", WebviewUrl::App("approve.html".into()))
        .title("Mirror Seal Confirmation")
        .inner_size(520.0, 420.0)
        .resizable(false)
        .build()
        .map_err(|e| format!("failed to open Mirror Seal dialog: {e}"))?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            preview_blueprint_command,
            generate_ai_bundle_command,
            start_cloudflare_pkce,
            deploy_calendriel_worker,
            open_mirror_seal_dialog,
            confirm_mirror_seal
        ])
        .run(tauri::generate_context!())
        .expect("error while running Calendriel");
}
