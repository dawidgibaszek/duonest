---
name: duonest-doc-sync
description: Review and update DuoNest architecture notes when a deployment route, module boundary, data contract, security rule or design token changes.
---

# Synchronize architecture notes

1. Run `node tools/agent/verify.mjs docs`. Treat each reported anchor as a review candidate.
2. Review the diff and relevant runtime entry points. Update only affected Obsidian notes with verified file or symbol references and explicit uncertainties.
3. Update matching fingerprints with `node tools/agent/verify.mjs docs --refresh <anchor>...` after reviewing the associated notes. Review the fingerprint diff before integration.
4. Run the docs check again and report which notes and anchor files were reviewed.
