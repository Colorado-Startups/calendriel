# AGENTS.md: rules for AI coding agents

```mermaid
flowchart LR
  Issue["Issue or Board #36 Card"] --> Branch["Branch off main"]
  Branch --> Verify["checks.ts + tsc --noEmit + tests"]
  Verify --> Sign["git commit -s (DCO)"]
  Sign --> PR["Draft PR -> CI -> Review at Head SHA"]
  PR --> Merge["Squash Merge"]
```

| # | Rule | Enforced by |
| --- | --- | --- |
| 1 | Never push directly to `main`, never force-push | Repository rules & review |
| 2 | Zero em dashes and zero en dashes in any file | `node tools/checks.ts` |
| 3 | Zero real email addresses, zero contact data, zero secrets | `tools/checks.ts` + `tools/secret_scan.sh` |
| 4 | Shared `@colorado-startups/character-kit` dependency only (no third-party runtime packages); strict TypeScript (`erasableSyntaxOnly: true`) | `package.json` + `tsconfig.json` |
| 5 | Disclose **Calendriel** as an open-source AI agent project from Colorado Startups | Review |
| 6 | Never register humans for events or submit organizer forms | Hard limit |
| 7 | Keep store pricing, Apple/Microsoft signing, and commercial terms out of this public repo | Review |
| 8 | Sign off every commit (`git commit -s`) | `.github/dco.yml` |
