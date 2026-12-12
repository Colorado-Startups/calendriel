# Calendriel Wiki

> **Calendriel** (`Calendar` + `Galadriel`) is an open-source AI event calendar project from Colorado Startups. It reads public feeds, never registers people for events, and never hosts customer tokens.

```mermaid
flowchart LR
  B["1. blueprints/calendriel.yaml<br/>Topic + Region"] --> H["2. 6h Harvester (Strict TS)<br/>ICS + RSS + JSON-LD"]
  H -->|"HMAC-SHA256 /api/sync"| W["3. Buyer $0 Cloudflare Edge<br/>Worker + SQLite DO"]
  W --> U["Web Calendar + .ics + RSS"]
  W --> M["4. Streamable HTTP /mcp<br/>8 Allowed AI Desktops"]
```

| Surface | Status | Link |
| --- | --- | --- |
| Project Board | Active | [Board #36: Calendriel](https://github.com/orgs/Colorado-Startups/projects/36) |
| Tracked Issues | Active | [Issues (#1 to #5)](https://github.com/Colorado-Startups/calendriel/issues) |
| Commercial Store Wrapper | Private | `Colorado-Startups/calendriel-pro` (Board `#37`) |
| Flagship Customer Instance | Public | [Colorado-Startups/events](https://github.com/Colorado-Startups/events) (Board `#20`) |
