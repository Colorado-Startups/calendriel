# Contributing to Calendriel

Thank you for contributing to `Colorado-Startups/calendriel`. Every contribution follows Apache-2.0 and our [Code of Conduct](CODE_OF_CONDUCT.md).

```mermaid
flowchart LR
  I["Open Issue / Board #36"] --> B["Create Feature Branch"]
  B --> T["Verify: checks.ts + tsc + tests"]
  T --> C["git commit -s (DCO)"]
  C --> P["Draft PR (disclose AI assistance)"]
  P --> M["CI Green + Independent Review -> Squash Merge"]
```

| Gate | Command |
| --- | --- |
| Hygiene self-test & tree check | `node tools/checks.ts --self-test && node tools/checks.ts` |
| Strict TypeScript check | `npx tsc --noEmit` |
| Unit tests | `node --test` |
