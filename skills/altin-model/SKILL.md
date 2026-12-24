---
name: altin-model
description: "Understand and safely change the Altın Model React repository: its React dashboard, FastAPI gateway and services, XAU/USD model lifecycle, commentary pipeline, SEO generation, tests, and deployment boundaries. Use for implementation, debugging, review, or architecture work in this repository."
---

# Altın Model

Use this skill as the compact project map. Inspect live code before relying on a dated value;
the references record stable structure and invariants, not exhaustive history.

## Route the task

- Read [references/architecture.md](references/architecture.md) when locating ownership,
  tracing a request, or changing an API/data flow.
- Read [references/workflows.md](references/workflows.md) when implementing or validating a
  change. Use its smallest relevant test set first.
- Read [references/invariants.md](references/invariants.md) before changing model inputs,
  market prices, commentary generation, routes/SEO, generated data, themes, or nginx.

Read only the references needed by the request. For historical rationale, find the relevant
heading in root `CLAUDE.md` with `rg -n '^#{1,3} .*term' CLAUDE.md`, then read a narrow range.
Do not load that file wholesale by default.

## Working rules

1. Start from the owning module in the architecture map, then confirm callers with `rg`.
2. Preserve public contracts at service parsers/controllers; frontend parsers intentionally
   reject malformed payloads and fall back safely.
3. Treat tracked JSON/CSV artifacts as either sources or generated mirrors according to the
   invariants reference. Do not hand-edit a generated mirror.
4. Run focused tests for the touched layer, then the broader type/build suite only when the
   change crosses contracts, routing, styling, generation, or packaging.
5. Keep this index compact. Update it only for stable ownership, commands, or invariants;
   put incident history and dated measurements in `CLAUDE.md` if they still merit retention.

Never assume that README test counts, live model metrics, provider quotas, or upstream market
availability remain current. Measure or inspect the current source when those facts matter.
