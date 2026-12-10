---
title: DuoNest development and testing
tags:
  - duonest
  - testing
reviewed: 2026-12-04
source_commit: 7afd02ed1c28f1f44f38c29851aef7d402a811bc
---

# Development and testing

The root, `functions/` and `minigames/` each use npm and their own lockfile. Use a current Node 22 release supported by the locked Nuxt version. The setup was also exercised on Node 26.13.1. Use `npm ci`, `npm --prefix functions ci` and `npm --prefix minigames ci` as needed in each worktree. Firebase CLI and a Java 21 JDK are needed for the full emulator suite. Follow the [Firebase Local Emulator Suite documentation](https://firebase.google.com/docs/emulator-suite/install_and_configure).

For emulator-backed app development follow the test mode instructions in the repository README and `scripts/dev.ts`. Check the selected project is a `demo-*` project and all emulator hosts are loopback before starting. Use synthetic data with no cloud or production credentials. For a build without application startup run `npm run build`. The app ordinarily serves as a client SPA and a separate Hosting preset exists.

The local Nuxt browser build shows mobile controls and disables actions that require native plugins or device capabilities. Signed-in, paired test accounts can open `/onboarding` again after completing setup. Use synthetic profiles when replaying onboarding because its forms still save supported preferences.

## Select checks from the diff

| Change | Baseline verification | Additional evidence |
|---|---|---|
| Vue/Nuxt layout, state or composable | `npm run build` | Isolated local browser at mobile and desktop widths. Check permission, loading, empty and error states that the change can reach. |
| Firebase handler or API contract | `npm --prefix functions run build` then `node --test functions/tests/<suite>.cjs` | Check route in `firebase.json`, client bridge and local dev routing. Compare request and response for valid and unauthorized users. |
| Firestore, RTDB or Storage rules and indexes | Inspect rules, indexes and affected queries | Run the associated emulator suite from `functions/tests/`, including permitted and denied access. For migrations check idempotence, interrupted execution and compatibility from old documents. |
| Colyseus room or client contract | `npm --prefix minigames test` with local Auth and Firestore running | Confirm WebSocket admission, reconnect, settlement and the matching client behavior. |
| Native bridge, permissions or widget | Test the targeted platform with an emulator/device and synthetic account | Windows supports Android tooling if the local SDK is installed. iOS build, simulator, entitlements and widgets require macOS/Xcode. Capacitor sync can regenerate native files. Review generated changes. |
| Dependency or packaging change | `npm audit --package-lock-only` in the affected package and its normal build | Run its smoke tests. For packages used during build, include a clean install in a separate worktree when relevant. |
| Agent environment or architecture | `node tools/agent/verify.mjs config` and `node tools/agent/verify.mjs docs` | Check nested instructions, local index status and the affected MCP. |

Build Functions before running its tests. For example, run `node --test functions/tests/duoLocation.cjs functions/tests/widgetLocation.cjs` for location changes. Firestore tests may skip without an emulator. Start local emulators with a demo project and run relevant suites using `emulators:exec`, for example:

```powershell
firebase emulators:exec --project demo-duonest-agent --only auth,firestore,storage "node --test functions/tests/dailyDoodlesFirestore.cjs functions/tests/textLimitsFirestore.cjs && npm --prefix minigames test"
```

Port assignments and files come from `firebase.json`. Use the default rule files and no import of real data. The manual emulator workflow in `minigames/README.md` lists the host variables when using a separate terminal.

If existing emulators occupy those ports, keep them running and create a separate local config. For the Auth, Firestore and Storage checks above, copy `firestore.rules`, `firestore.indexes.json` and `storage.rules` to `.codex/local/`. Firebase resolves rule files relative to the selected config directory and rejects paths outside it. In `.codex/local/firebase-agent-smoke.json` keep only the Firestore and Storage rule mappings and the `emulators` section. Set `singleProjectMode: false`, bind to `127.0.0.1`, disable the UI, and select free ports such as 19099, 18080 and 19199. Add `--config .codex/local/firebase-agent-smoke.json` to the emulator command and use a separate `demo-*` project.

## Current gaps

- Functions already compiles with TypeScript. Its declared lint script points to an ESLint executable absent from its package manifest. The root has no standalone Vue template type-check command or browser E2E suite. Build and targeted Playwright checks cover different failure modes.
- A baseline Functions run reported one existing assertion mismatch in `tiktokRecipeImport.cjs` for the missing-caption message. Keep the report line when evaluating subsequent changes.
- Add a targeted test for new authorization, serialization, retry or behavioral regressions when existing coverage misses the change. Migration scripts are operational tools. Review the input, dry-run support and rollback conditions before real execution.
- The code graph helps find import cycles and critical cross-module edges. Unused and duplicate candidates require corroboration with framework auto-imports, templates, events, aliases and native registrations. There is no global dead-code or duplication gate.
- For a scoped cleanup, first use the graph and `rg` for candidate references. [Knip's Nuxt plugin](https://knip.dev/reference/plugins/nuxt) and [jscpd](https://github.com/kucherenko/jscpd) are optional candidates for a dedicated dead-code or duplication audit. Include the Functions and minigames entry points and exclude generated/native build outputs before evaluating their results. Neither tool is installed by this setup.
