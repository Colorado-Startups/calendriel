# Threat Model (`Calendriel`)

```mermaid
flowchart LR
  IN["Untrusted Public Feeds<br/>ICS / RSS / Atom / JSON-LD"] --> FILTER["Harvester & Noise Shield<br/>(Strict URL + Text Escaping)"]
  FILTER --> SYNC["6h sync.yml -> HMAC-SHA256<br/>Constant-Time Verify"]
  SYNC --> EDGE["Self-Hosted $0 Cloudflare Worker + SQLite DO<br/>('self' CSP, Zero Cookies)"]
  EDGE --> MCP["Read-Only /mcp (2026-07-28)<br/>(No Auth Token Exposure)"]
  APP["Canonical Tauri 2 Desktop<br/>(Ephemeral 127.0.0.1:0 PKCE + NSSavePanel ZIP)"] --> EDGE
```

| Asset | Boundary | Threat | Mitigation |
| --- | --- | --- | --- |
| **Feed Ingestion** | `src/lib/*-parser.ts` | XSS (`javascript:` URIs), HTML injection, regex DoS | Strict `https:`/`http:` URI check, text escaping, bounded field lengths, fail-open timeouts |
| **Sync Webhook** | `POST /api/sync` | Unauthorized event injection or replay | Constant-time HMAC-SHA256 verification against `SYNC_WEBHOOK_SECRET` preserved via `keep_bindings` |
| **Web Calendar HUD** | `worker/src/html.ts` | Script injection, tracking cookies, dark-pattern retention | Light-only `#001970` SSR HTML, strict `script-src 'self'`, zero tracking cookies, local-only optional itinerary |
| **Streamable HTTP `/mcp`** | `worker/src/mcp.ts` | Prompt injection forcing event registration or mutations | Strictly `readOnlyHint: true` tools; zero form submission or external POST actions |
| **Desktop App OAuth** | `desktop/src-tauri/` | Secret leakage, persistent port exposure, home-dotfile writes | Ephemeral `127.0.0.1:0` PKCE listener closes immediately after callback; OS keyring only; `NSSavePanel` ZIP export |
| **CI & Supply Chain** | `.github/workflows/` | Compromised actions or leaked secrets | All actions pinned by 40-hex commit SHA; `gitleaks` checksum-pinned via `tools/secret_scan.sh` |
