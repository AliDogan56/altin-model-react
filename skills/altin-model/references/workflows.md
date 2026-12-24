# Change and validation workflows

## Find the owner

| Change | Start here | Usually validate with |
|---|---|---|
| Dashboard behavior/state | `frontend/src/features/<area>`, `features/dashboard` | focused Vitest + typecheck |
| Financial/chart calculation | `frontend/src/domain/<area>` | adjacent `*.test.ts` |
| API client/contract | `frontend/src/services/api`, matching backend controller/model | parser tests + service tests + typecheck |
| New page/route | route source JSON, `app/routes.ts`, `scripts/site-routes.mjs` | routes/content tests + production build |
| Styling/theme/layout | relevant `styles/_*.scss`, then terminal override files | typecheck/build; visually inspect relevant breakpoints when requested |
| Daily/intraday market data | `market-service/app/services` and controller | market-service focused pytest |
| Features/prediction/training | `model-service/app/services` and controller | model-service focused pytest |
| AI commentary | `commentary-service/app/services`, prompts, `llm.toml` | commentary pytest; real-provider calls only when explicitly needed |
| Proxy/timeout/error mapping | `api-gateway/app` | gateway pytest; nginx test if serving path changes |
| Container/runtime wiring | `docker-compose.yml`, Dockerfiles, nginx | config/build checks proportional to change |

## Commands

Run from repository root unless a command changes directory.

```bash
# all local services + frontend (requires prepared venvs and commentary secrets)
./start-profile.sh localhost

# frontend
cd frontend && node node_modules/vitest/vitest.mjs run
cd frontend && node node_modules/vitest/vitest.mjs run src/domain/pivots.test.ts
cd frontend && pnpm typecheck
cd frontend && pnpm build:localhost

# backend suites
backend/api-gateway/.venv/bin/python -m pytest backend/api-gateway/tests
backend/market-service/.venv/bin/python -m pytest backend/market-service/tests
backend/model-service/.venv/bin/python -m pytest backend/model-service/tests
backend/commentary-service/.venv/bin/python -m pytest backend/commentary-service/tests

# commentary configuration only; --ping performs external provider calls
backend/commentary-service/.venv/bin/python backend/commentary-service/scripts/check_llm.py

# compose syntax/resolution
docker compose config
```

The direct Vitest module command is intentional; the package wrapper has been unreliable in
the project's local Node setup. Prefer a focused test file during iteration. Python imports
depend on each service's configured pytest root, so use its own venv executable.

## Generated and packaged changes

- After editing `seo-articles.json`, run `pnpm --dir frontend articles:index` and include the
  changed `articles-index.json`.
- A frontend production build runs article indexing before Vite and SEO page generation after.
- Model training data is rebuilt by
  `backend/model-service/scripts/build_xau_dataset.py`; model export uses
  `scripts/export_frontend_fallback.py`. Review model invariants before either operation.
- Do not commit `.env.secrets`, commentary runtime `data/`, model artifacts, virtualenvs, or
  generated `dist/`.

## Scope validation

Use the smallest suite that proves the change. Add typecheck when TypeScript contracts change;
add a build when routes, content generation, imports/chunks, Sass, nginx-packaged assets, or
prerender behavior changes. Cross-service contract changes require tests on both producer and
consumer. Network calls and full LLM runs are not part of ordinary unit suites.
