---
name: calendriel
description: Query community events or draft a topic and region calendar blueprint using Calendriel read-only MCP tools across supported AI desktop clients.
---

# Calendriel

> Calendriel is an open-source AI-powered Hero Agent from Colorado Startups. It reads public feeds, never registers humans for events, and never submits organizer forms.

## Remote Edge Server (`2026-07-28`)

Connect any of the eight supported AI desktop clients (`Claude`, `OpenCode`, `Devin`, `Zed`, `Goose`, `Copilot`, `Gemini`, `Antigravity`) to your Worker URL:

- Endpoint: `https://<your-worker>.workers.dev/mcp` (or `https://coloradostartups.org/mcp/calendriel` for Colorado Startups)
- Server card: `https://<your-worker>.workers.dev/mcp/server-card` (or `https://coloradostartups.org/mcp/calendriel/server-card`)
- Tools: `search_events`, `this_week`, `events_by_region`, `calendar_subscribe_links`, `event_details`, `suggest_source_issue`

## Local Open-Source Stdio Servers

- Offline read-only calendar server: `node mcp/stdio-server.ts`
- Local blueprint setup preview server: `node mcp/setup-server.ts` (`propose_blueprint`, `discover_local_feeds`, `preview_calendar_build`, `get_quest_status`)

All tools declare `readOnlyHint: true`, `destructiveHint: false`, and `openWorldHint: false`.
