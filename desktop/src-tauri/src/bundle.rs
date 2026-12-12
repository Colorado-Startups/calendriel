//! Generates client setup JSON snippets for the 8 supported AI desktop clients (read-only /mcp).

use serde::Serialize;
use serde_json::json;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ClientSnippet {
    pub id: String,
    pub name: String,
    pub filename: String,
    pub content: String,
}

pub fn validate_mcp_url(raw: &str) -> Result<String, String> {
    let parsed = url::Url::parse(raw.trim()).map_err(|e| format!("invalid /mcp URL: {e}"))?;
    if parsed.scheme() != "https" {
        return Err(String::from("Remote /mcp URL must use https://"));
    }
    Ok(parsed.into())
}

pub fn build_client_bundle(mcp_url: &str, slug: &str) -> Result<Vec<ClientSnippet>, String> {
    let url = validate_mcp_url(mcp_url)?;
    let key = if slug.trim().is_empty() { "calendriel" } else { slug.trim() };

    let claude = json!({ "mcpServers": { key: { "type": "http", "url": url } } });
    let opencode = json!({ "$schema": "https://opencode.ai/config.json", "mcp": { "servers": { key: { "type": "remote", "url": url, "oauth": false } } } });
    let devin = json!({ "mcpServers": { key: { "url": url, "transport": "http" } } });
    let zed = json!({ "context_servers": { key: { "url": url } } });
    let goose = format!(
        "extensions:\n  {key}:\n    name: {key}\n    type: streamable_http\n    uri: {url}\n    enabled: true\n"
    );
    let copilot = json!({ "mcpServers": { key: { "type": "http", "url": url, "tools": ["*"] } } });
    let gemini = json!({ "mcpServers": { key: { "httpUrl": url } } });
    let antigravity = json!({ "mcpServers": { key: { "serverUrl": url } } });

    Ok(vec![
        ClientSnippet {
            id: String::from("claude"),
            name: String::from("Claude"),
            filename: String::from("claude-mcp.json"),
            content: serde_json::to_string_pretty(&claude).unwrap(),
        },
        ClientSnippet {
            id: String::from("opencode"),
            name: String::from("OpenCode"),
            filename: String::from("opencode.json"),
            content: serde_json::to_string_pretty(&opencode).unwrap(),
        },
        ClientSnippet {
            id: String::from("devin"),
            name: String::from("Devin"),
            filename: String::from("devin-mcp.json"),
            content: serde_json::to_string_pretty(&devin).unwrap(),
        },
        ClientSnippet {
            id: String::from("zed"),
            name: String::from("Zed"),
            filename: String::from("zed-settings.json"),
            content: serde_json::to_string_pretty(&zed).unwrap(),
        },
        ClientSnippet {
            id: String::from("goose"),
            name: String::from("Goose"),
            filename: String::from("goose-config.yaml"),
            content: goose,
        },
        ClientSnippet {
            id: String::from("copilot"),
            name: String::from("Copilot"),
            filename: String::from("copilot-mcp.json"),
            content: serde_json::to_string_pretty(&copilot).unwrap(),
        },
        ClientSnippet {
            id: String::from("gemini"),
            name: String::from("Gemini"),
            filename: String::from("gemini-settings.json"),
            content: serde_json::to_string_pretty(&gemini).unwrap(),
        },
        ClientSnippet {
            id: String::from("antigravity"),
            name: String::from("Antigravity"),
            filename: String::from("antigravity-mcp.json"),
            content: serde_json::to_string_pretty(&antigravity).unwrap(),
        },
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundle_covers_all_eight_allowed_ai_clients_and_requires_https() {
        assert!(validate_mcp_url("http://insecure.example.org/mcp").is_err());
        let bundle = build_client_bundle("https://cal.example.org/mcp", "calendriel").expect("bundle ok");
        assert_eq!(bundle.len(), 8);
        let names: Vec<&str> = bundle.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(
            names,
            vec!["Claude", "OpenCode", "Devin", "Zed", "Goose", "Copilot", "Gemini", "Antigravity"]
        );
    }
}
