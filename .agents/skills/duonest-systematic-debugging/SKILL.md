---
name: duonest-systematic-debugging
description: Diagnose a recurring, intermittent, or cross-layer DuoNest failure by finding the first boundary that produces unexpected state before choosing a fix. Use for uncertain causes across Nuxt, Firebase, native bridges, or build tools.
license: MIT
---

# Systematic debugging

1. Capture the precise symptom, expected behavior, and the smallest reproducible case. For intermittent failures, record timing, state, platform and whether the same inputs succeed elsewhere. Redact identifiers and use local fixtures.
2. Locate the first divergent input or output. For API failures, follow the composable through Auth/App Check, the hosting rewrite and the deployed Firebase handler. Compare the Nuxt fallback only where it serves the same contract. For native failures, check the plugin, browser fallback and platform permissions separately. For build failures, identify the command and resolved dependency before changing configuration.
3. Compare one failing path with a working neighboring path. Form a hypothesis that predicts a concrete observation, then test one variable at a time. If the result contradicts the prediction, drop the hypothesis and collect evidence at the preceding boundary. For asynchronous tests, wait for the state change instead of inserting a fixed delay.
4. Fix the source once the evidence identifies it. Re-run the failing case, a nearby successful case, and the narrowest applicable project check. Add a regression test when existing coverage cannot detect this failure.

Report the reproduction, the earliest divergence, the cause, and exact checks with their outcomes. Label untested platforms and unresolved hypotheses explicitly.

Adapted from [Superpowers systematic-debugging v7.0.2](https://github.com/obra/superpowers/tree/22f0b463e7a5e579904dd6211a520321035526f7/skills/systematic-debugging). This adaptation uses the repository's existing tooling and validation.
