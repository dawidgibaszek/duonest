# DuoNest

- For code changes, start at the affected entry point and search for an existing implementation before adding one. Use [duonest-reuse-first](.agents/skills/duonest-reuse-first/SKILL.md).
- For investigating bugs or locating a small change, limit searches and reads to relevant symbols, call sites and subsystems. Use [duonest-focused-context](.agents/skills/duonest-focused-context/SKILL.md).
- Keep app-authored UI and notification text free of emoji. Use Ionicons or existing SVG assets for visual cues and reuse the app's black, white and cream design tokens.
- Use the selected grammatical form for person-specific text. Use neutral wording when a profile or its preference is unavailable.
- Project documentation in `docs/` is configured as an Obsidian vault (`docs/.obsidian/`). When creating or editing notes, bases, or canvases in `docs/`, follow the installed Obsidian skills in `.agents/skills/` (`obsidian-markdown`, `obsidian-bases`, `json-canvas`, `obsidian-cli`).
- Use the repository copies of shared skills in `.agents/skills/`, including `frontend-skill`, `impeccable`, `ui-ux-pro-max`, `ponytail` and `obsidian-*`. Prefer these paths if a personal profile exposes a duplicate. See [External tools](docs/agent/EXTERNAL_TOOLS.md) for the design skill revisions. Use Impeccable's written workflows and the local browser MCP. Its separate download-and-run launcher and hooks are outside the prepared setup.

## Find the owner

- Start with [System map](docs/architecture/SYSTEM_MAP.md). Routes live in `pages/`, UI in `components/`, and client state and data access in `composables/` and `plugins/`. Before changing mobile behavior, inspect `capacitor.config.ts` and the relevant native platform directory.
- For an API route, trace the client call through `firebase.json` into `functions/src/index.ts`, then through the handler. Check the local route in `nuxt.config.ts` and `scripts/dev.ts`. Check [Functions instructions](functions/AGENTS.md) before touching those files.
- For direct Firebase clients inspect the corresponding rules, indexes and membership checks. For multiplayer start at [Minigames instructions](minigames/AGENTS.md).
- Read [Codex setup](docs/agent/CODEX_SETUP.md) for role selection, tools, context, handoff and recovery. Use an MCP when it can answer the question with less context. Confirm important graph and symbol results at the call site. Use `rg` in the relevant module when an index is missing or stale.
- On a new machine or worktree, run `node tools/agent/setup.mjs` from the repository root. It installs workspace-local dependencies from committed lockfiles and builds the local index. Use `--check` to inspect an existing setup.

## Work and verify

- Small changes need a targeted read and check. For medium changes identify affected contracts and callers first. For cross-layer work assign two to four independent roles when useful, agree on contracts before parallel implementation, and keep file ownership separate. The primary agent integrates and independently checks the result.
- Before changing a shared contract or sensitive path, check caller references, authorization, stored data, cache and asynchronous effects, native behavior and relevant tests. Treat dynamic routes, generated imports and mobile bridge calls as manual checks.
- Check `git status --short` before editing. Preserve existing diffs. Use separate Git worktrees for independent implementations when useful. Keep commits, pushes and deploys within explicit authorization.
- For Android releases, use [Android release](docs/agent/ANDROID_RELEASE.md) and the shared signing workflow on `main`. Verify the published APK before changing the minimum build in Remote Config.
- Keep secrets, private data and production credentials out of reads, outputs, indexes and handoffs. Use local fixtures and synthetic accounts for validation.
- Use [Development and testing](docs/agent/DEVELOPMENT.md) to choose checks. Finish when the changed behavior works through its normal entry point, relevant checks are run or accounted for, the diff is reviewed, and affected contracts or architecture notes are updated. For significant visual changes inspect real screenshots and interactions at desktop and mobile widths.
