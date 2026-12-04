---
name: duonest-fullstack
description: Plan or implement a feature that reaches from a DuoNest page or Capacitor client through Firebase Functions, rules or the multiplayer service.
---

# DuoNest cross-layer work

1. Use `duonest-reuse-first` and `duonest-impact` to locate owners and call sites. Read only the relevant architecture and module notes.
2. Define request and response, identity and membership, storage ownership, backward compatibility, retries and user-visible failure states before splitting work.
3. Keep the Firebase Hosting and local development routes aligned where both exist. When changing a direct Firebase path, evaluate rules and indexes together.
4. Verify through the client entry point and the relevant local tests in `docs/agent/DEVELOPMENT.md`. Report changed contracts, test evidence and residual risks.
