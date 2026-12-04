---
name: duonest-impact
description: Analyze the impact of a DuoNest change spanning API, shared state, Firebase rules, native bridges or multiplayer. Use before changing an existing cross-layer contract.
---

# DuoNest impact analysis

1. Define the proposed contract change. Find the owning path in `docs/architecture/SYSTEM_MAP.md`.
2. Check `node tools/agent/code-index.mjs status`. Use the index for candidates when fresh. See `docs/agent/CODE_INDEX.md` for commands and coverage. Confirm critical references with `rg`.
3. Follow the actual route, direct client SDK call or native bridge. Check authentication, membership, data compatibility, asynchronous effects and consumers on both sides.
4. Return a short list of confirmed callers with file and line, unresolved runtime links, expected regression tests and the smallest defensible change. Mark any guessed dependency as such.
