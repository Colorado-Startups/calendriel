# Calendriel Wiki

> **Calendriel** (`Calendar` + `Galadriel`) is an open-source AI event calendar project from Colorado Startups. It reads public feeds, never registers people for events, and never hosts third-party user tokens.

```mermaid
flowchart LR
  B["1. blueprints/calendriel.yaml<br/>Topic + Region"] --> H["2. 6h Harvester (Strict TS)<br/>ICS + RSS + JSON-LD"]
  H -->|"HMAC-SHA256 /api/sync"| W["3. Self-Hosted $0 Cloudflare Edge<br/>Worker + SQLite DO"]
  W --> U["Web Calendar + .ics + RSS"]
  W --> M["4. Streamable HTTP /mcp<br/>8 Allowed AI Desktops"]
```

| Surface | Status | Link |
| --- | --- | --- |
| Wave H (`character-kit v1.1.8`) | Done (`6d77b9d`, `/worker` + `/pack`, `1` MCP set) | [`character-kit`](https://github.com/Colorado-Startups/character-kit) |
| Project Board | Active (`Wave H` Done, `#19` open) | [Board #36: Calendriel](https://github.com/orgs/Colorado-Startups/projects/36) |
| Tracked Issues | `#19` (engine alignment Done; downstream desktop verification On Hold) | [Issues (`#19`)](https://github.com/Colorado-Startups/calendriel/issues) |
| Flagship Community Instance | Public | [Colorado-Startups/events](https://github.com/Colorado-Startups/events) (Board `#20`) |
