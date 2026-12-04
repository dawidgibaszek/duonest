---
title: DuoNest Codex environment
tags:
  - duonest
  - codex
reviewed: 2026-12-04
source_commit: 7afd02ed1c28f1f44f38c29851aef7d402a811bc
---

# Codex setup

Start at [[SYSTEM_MAP]] for ownership, [[DEVELOPMENT]] for verification and [[CODE_INDEX]] for navigation. [[DESIGN]] defines the UI source of truth. See [[EXTERNAL_TOOLS]] for pinned versions, installation and the extension security review, and [[SETUP_REPORT]] for setup results. The local baseline is Windows 11 Home, Windows PowerShell 5.1, Git for Windows 2.56.1, ripgrep 15.2.0, Node 26.13.1, npm 11.20.0, Codex CLI 0.172.0 and Firebase CLI 15.37.0. Git Bash and the OpenAI VS Code extension are present. Repository runtime files specify Node 22. For API and data roles see [[DATA_FLOWS]], [[DATABASE]] and [[SECURITY]].

## Scope and trust

The active Codex profile is resolved by `CODEX_HOME`. Its settings, authentication and plugin cache are user-owned. This setup uses versioned `.codex/config.toml`, twelve role files and scoped `AGENTS.md` instructions. A project must be trusted by the local client for its config and stdio MCP servers to apply. Review changes before marking a new checkout trusted. MCP processes can execute outside the command sandbox. An instruction to stay read-only is an agent policy, with enforcement provided by the parent session permissions.

No automatic hook, global setting, credential or CI/CD change is needed. The installed CLI has stable hooks and MCP support. The local catalog exposes GPT-6.2 Sol and Astra and GPT-6.1 Terra, among others, with effort levels from low to ultra for those models. Roles pin a matching model and a bounded effort. If a client lacks a model, use a supported model selected from that client's catalog. Project-specific agent definitions do not replace sandbox or approval settings.

- CLI, VS Code and desktop use the project checkout as the anchor. Start a new local session after changing the setup. The Windows CLI was exercised. The extension and desktop were inventoried without assuming that each has active model access or identical profile paths.
- Codex Cloud workers need their own checkout and install steps. Local MCP servers, native SDKs, caches and handoffs require an equivalent local or remote executor. Treat availability as unverified until the target surface is tested.
- Official references are the [config reference](https://developers.openai.com/codex/config-reference), [subagents](https://developers.openai.com/codex/subagents), [skills](https://developers.openai.com/codex/skills), [MCP](https://developers.openai.com/codex/mcp), [AGENTS.md](https://developers.openai.com/codex/guides/agents-md) and [hooks](https://developers.openai.com/codex/hooks).

## First use and reinstallation

1. Install Git, Node and npm with the runtime requirements in [[DEVELOPMENT]]. Open the checkout root and review `git status --short`. For Codex-specific capabilities install a compatible Codex and use its project trust prompt after reviewing the configuration.
2. Run `node tools/agent/setup.mjs`. It installs all four worktree packages from their committed lockfiles with dependency lifecycle scripts disabled, builds the index and checks documentation and local configuration. It records successful installs under ignored `.codex/cache/setup/`. Other AI agents can use the index, Markdown notes and tests without Codex on PATH.
3. Use `--check` for read-only inspection, `--refresh-deps` to deliberately replace the local dependency installs, `--skip-browser` for a terminal-only environment, or `--with-python` to install the optional pinned Python on Windows x64. If you need generated Nuxt types, run `node node_modules/nuxt/bin/nuxt.mjs prepare` after the setup. Use the app's documented install/build commands for features that need dependency lifecycle scripts.
4. With Chrome installed, run `node tools/agent/browser-mcp/smoke.mjs`. The launcher starts a fresh sandboxed session. Its origin allowlist restricts initial test URLs, with redirects outside the allowlist's control. Use trusted anonymous fixtures or an emulator-backed app and keep privileged accounts out of the browser session.
5. To verify the model connection, check `codex login status` in the intended profile and start a fresh read-only session. Ask it to run only `codebase_explorer` against the instruction text. The local CLI probe was blocked before agent invocation by an HTTP 401. Authentication belongs to the user profile.

The bootstrap keeps dependencies and caches inside the checkout. Its npm commands support Windows and POSIX shells, with the full setup exercised on Windows. The browser smoke test is optional on machines without Chrome. See [[CODE_INDEX]] for analysis limits and [[DEVELOPMENT]] for test selection.

## Roles and workflow

| Role | Assignment |
|---|---|
| `codebase_explorer` | Read-only map of symbols, entry points and callers. |
| `software_architect` | Module boundaries and contract decisions. |
| `impact_analyst` | Independently confirm blast radius from index and source. |
| `frontend_engineer`, `ui_ux_designer` | Vue/Ionic implementation and separate visual/accessibility review. |
| `backend_engineer`, `database_engineer` | API implementation and data/rule/migration review. |
| `security_auditor` | Defensive read-only authorization and data-boundary review. |
| `qa_engineer`, `code_reviewer` | Targeted local tests and independent diff review. |
| `performance_engineer` | Measured bottleneck, controlled evidence and regression check. |
| `documentation_maintainer` | Update source-grounded notes and reviewed anchor hashes. |

Small changes go directly from entry point to edit and check. Medium changes deserve a short plan and dependency review. For larger tasks, first agree contracts, then assign two to four independent checks or implementations. Give each agent its own paths or a read-only question. The primary agent checks compatibility, resolves conflicts and verifies the combined result. Avoid nested delegation. Run read-only audits in a read-only parent session.

Use the existing focused-context and reuse-first skills for routine navigation. Use `duonest-impact`, `duonest-fullstack`, `duonest-doc-sync` and `duonest-systematic-debugging` for hazards specific to DuoNest. OpenAI `frontend-skill`, Impeccable and UI/UX Pro Max are shared from `.agents/skills/`, with pinned sources in [[EXTERNAL_TOOLS]]. Built-in Codex documentation and installation skills come from the client and are outside the daily project workflow. Another AI client can read the relevant `SKILL.md` files directly when it does not discover `.agents/skills/` automatically.

For UI/UX Pro Max's local search on Windows x64, `node tools/agent/setup-python.mjs` prints the interpreter path. Invoke that interpreter explicitly using the command in [[EXTERNAL_TOOLS]]. Read the applicable design skill and [[DESIGN]] on demand. A visual change needs inspection of the current UI, a design direction, implementation, local interaction and responsive screenshots, then a final visual pass. Compile results cover build compatibility.

## Context and continuity

Scope each task to its owning feature. Start from the system map, a route or an error string. Use index queries and `rg -n` within the owning module, widen to test and runtime references, and read line ranges around confirmed locations. Capture long command output locally only when necessary and inspect bounded matching lines. Preserve the command's exit code. Keep logs or screenshots containing personal information out of handoff notes.

Architecture notes are the durable memory. Each note records its source commit and review date. The drift check compares normalized fingerprints of eleven high-impact source anchors. A reported difference requests human review of linked notes. It cannot certify coverage of all architectural edits. Update the specific note and run `node tools/agent/verify.mjs docs --refresh <anchor>...` after reviewing the diff. Full instructions are in `duonest-doc-sync`.

For task-specific memory run `node tools/agent/verify.mjs handoff <task-slug>`. Each call creates a unique Markdown path under ignored `.codex/local/handoffs/`. Record scope, relevant paths, decisions, working-tree changes, verified tests, unresolved facts and the next step after meaningful milestones. To resume, tell the new session the exact file path. Compare its base commit with `git rev-parse HEAD`, inspect `git status --short`, and revalidate any stale claim before editing. Share a sanitized handoff through an authorized channel if switching machines.

### Worktrees

From a reviewed base, use `git worktree add ../duonest-task -b task/short-name HEAD` when independent changes can proceed in parallel. Uncommitted edits in the original worktree are absent in the new checkout. Run lockfile installs there, build its own code index, and recreate its own local handoff. Each cache belongs to its worktree. Review the diff before integration and run the combined tests afterward. When the task is integrated and the worktree is clean, run `git worktree remove ../duonest-task`. See [Git worktree documentation](https://git-scm.com/docs/git-worktree).

## Troubleshooting and rollback

- If instructions appear missing, launch at the repository root and use `codex debug prompt-input` as a local diagnostic. Inspect only the relevant instruction headings. Codex loads one file per directory up through the working directory, with a default combined 32 KiB project limit. Read the destination module's instructions before editing it from the root.
- If an MCP is missing, check trust, the intended worktree, `codex mcp list`, Node, Chrome and the pinned dependency install. Compare the client with the tested CLI before changing config.
- If the code index is stale or absent, rebuild from the same worktree. Its cache is ignored and can be removed separately.
- For rollback, review `git status --short` and the setup diff first. Remove only setup additions and revert the setup edits to `.gitignore`, `AGENTS.md`, `README.md`, `docs/Home.md` and new source pins in `skills-lock.json`. Preserve the existing npm manifest and lockfile fixes. Optional local tool installs, index artifacts and handoff files can be removed independently after saving any notes still needed. The prior global Codex settings require no restore.

## Example requests

- **Full-stack:** “Plan a shared task pin. Trace the existing page, mutation, rules and tests. Agree the payload and read model before editing.”
- **Security:** “In a read-only session review membership enforcement in this Functions change with security_auditor. Return file and line evidence and remediation.”
- **Architecture:** “Map the native location flow and compare the documented boundaries with actual imports and HTTP routes.”
- **Refactor:** “Before refactoring this composable, use duonest-impact to find direct, generated and runtime callers. Keep the API stable.”
- **Debug:** “Find why the partner's task state lags after reconnect. Reproduce locally, identify the first divergent state and choose a regression check.”
- **Impact:** “What changes if this Firestore field becomes optional? List storage, rules, client and widget evidence.”
- **UI:** “Review this Ionic screen against DESIGN, then use an isolated local browser at two widths and report actionable findings.”
- **Regression:** “Choose tests for the changed Colyseus settlement path. Run under the demo emulator and report passes, skips and failures.”
- **Resume:** “Read this exact handoff path, compare its commit and working tree with the current checkout, and continue the first unresolved step.”
