# Security Policy

```mermaid
flowchart LR
  FEEDS["Public ICS / RSS / JSON-LD Feeds<br/>(Untrusted Data Only)"] --> PARSE["Strict Parser + Noise Shield<br/>(Zero HTML Eval)"]
  PARSE --> HMAC["HMAC-SHA256 /api/sync"]
  HMAC --> DO["Self-Hosted SQLite Durable Object<br/>(Zero Colorado Startups Hosting)"]
  DO --> MCP["Read-Only Streamable HTTP /mcp"]
```

## Reporting a Vulnerability

Please report security issues privately through GitHub Security Advisories on `Colorado-Startups/calendriel`. Never post tokens, OAuth secrets, or exploit details in public issues.

## Core Security Guarantees

| Control | Implementation |
| --- | --- |
| **Feed content is untrusted data** | HTML stripped or escaped; URLs validated to `https:`/`http:` before rendering |
| **Read-only remote `/mcp`** | Exposes read-only queries and issue-template URLs only; zero write/register tools |
| **Zero Colorado Startups hosting** | Users deploy directly into their own GitHub and Cloudflare Free accounts via PKCE & Device Flow |
| **Human Mirror Seal gate** | All remote pushes and deployments require explicit human click confirmation |
