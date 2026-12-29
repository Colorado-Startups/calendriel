# Calendriel (`kal-EN-dree-el`)

[![Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-005DE0.svg)](LICENSE)
[![Cloudflare Free Edge](https://img.shields.io/badge/Stack-GitHub%20%2B%20Cloudflare%20%2B%20MCP-001970.svg)](blueprints/calendriel.yaml)

| Surface | [Calendriel Wiki](docs/wiki/Home.md) · [Project #36](https://github.com/orgs/Colorado-Startups/projects/36) · [Issues](https://github.com/Colorado-Startups/calendriel/issues) · [Colorado Flagship (`events`)](https://github.com/Colorado-Startups/events) |
| --- | --- |

Open-source topic-and-region event calendar builder running 100% inside **three ecosystems** (`GitHub + Cloudflare Free Edge + AI Desktop MCP`). Built for founders, community builders, and local organizers to stand up a clean, noise-filtered event website, RFC 5545 `.ics` calendar, RSS feed, and remote `/mcp` server in under 10 minutes at `$0` hosting cost.

> **Disclosure: Calendriel is an open-source AI-powered Hero Agent from Colorado Startups.** It reads public feeds, never registers people for events, never hosts third-party user credentials, and gates live publishing behind human click approval ([`Colorado-Startups/brand@v6.1.0`](https://github.com/Colorado-Startups/brand/releases/tag/v6.1.0), Decisions 147 and 151 to 154; [`61797e5`](https://github.com/Colorado-Startups/brand/commit/61797e565d68f7ef5d9a32f456411a9963139d07), Decisions 155 Portrait A and 156).

## Architecture

```mermaid
flowchart LR
  CFG["1. blueprints/calendriel.yaml<br/>Topic + Region + Noise Shield"] --> HARV["2. GitHub Actions 6h Harvest<br/>ICS + RSS + JSON-LD (Strict TS)"]
  HARV -->|"HMAC-SHA256 /api/sync"| EDGE["3. Self-Hosted $0 Cloudflare Edge<br/>Worker + SQLite Durable Object"]
  EDGE --> WEB["Brand Navy Web Calendar + .ics + RSS"]
  EDGE --> MCP["4. Streamable HTTP /mcp<br/>8 Allowed AI Desktop Apps"]
  OSS["5. Free Linux Desktop App"] --> CFG
```

## Capabilities

| Layer | Status | Details |
| --- | --- | --- |
| Declarative Blueprint | Ready | [`blueprints/calendriel.yaml`](blueprints/calendriel.yaml) defines topic signals, geo rules, sub-regions, and Noise Shield blocklist |
| Hygiene & Type Gate | Ready | Strict TypeScript (`^7.0.2`, shared [`@colorado-startups/character-kit`](https://github.com/Colorado-Startups/character-kit) runtime/type contract only) + [`tools/checks.ts`](tools/checks.ts) + Bastion MIT `gitleaks` |
| Multi-Format Harvester | Ready | RFC 5545 ICS, RSS/Atom, `schema.org/Event` JSON-LD, deduplication, 6h HMAC push |
| Edge Worker + SQLite DO | Ready | `$0` Cloudflare Worker + `CalendrielMirror` DO + Loop B Constellation Fog Map + `/mcp` |
| Dual AI Desktop Pack | Ready | Official MCP Registry OIDC, Claude Directory metadata, `.claude-plugin/`, local stdio setup MCP |
| Canonical Desktop & Linux | Ready | Tauri 2 Rust core, Mirror of Events 5-Quest HUD, free Linux `.AppImage` + `.deb` + Flatpak YAML |

## Connect to Claude Code

Add the hosted read-only Colorado Startups event server over Streamable HTTP:

```bash
claude mcp add --transport http calendriel https://coloradostartups.org/mcp/calendriel
```

Or install the shared dependency and run the local offline stdio servers from a checkout:

```bash
npm ci --ignore-scripts
node mcp/stdio-server.ts
node mcp/setup-server.ts
```

Verify the connection in Claude Code with `/mcp` or by asking for upcoming events in a Colorado region.

## Verify Locally

```bash
node tools/checks.ts --self-test
node tools/checks.ts
npm ci --ignore-scripts
npx tsc --noEmit
```
