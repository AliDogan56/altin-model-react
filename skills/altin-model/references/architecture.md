# Architecture map

## Runtime flow

```text
browser -> web/nginx (:8080) -> api-gateway (:8000)
                               |- market-service (:8001)
                               |- model-service (:8002)
                               `- commentary-service (:8003)
browser ----------------------> Harem Socket.IO (live ONS, USD/TRY, jewellery)
```

The gateway requires the service-name prefix and strips it before proxying:
`/market-service/*`, `/model-service/*`, `/commentary-service/*`. Ownership lives in
`backend/api-gateway/app/config.py` and `services/router_service.py`.

## Backend ownership

| Area | Entry points | Core ownership |
|---|---|---|
| Gateway | `api-gateway/app/main.py` | proxying, trace IDs, standard upstream errors, route-specific timeouts |
| Market | `market-service/app/main.py`, `controllers/market_controller.py` | daily/intraday XAU data, news/FRED, momentum and levels, source fallback |
| Model | `model-service/app/main.py`, `controllers/{prediction,learning}_controller.py` | canonical features, prediction, model metrics, training job and artifacts |
| Commentary | `commentary-service/app/main.py`, `controllers/commentary_controller.py` | scheduled LLM commentary, persisted versions/audio/SSI fragments; reads are not generation triggers |

Important public endpoints:

- Market: `GET /v1/market/xau`, `/xau/intraday`, `/xau/momentum`, `/fred`, `/news`.
- Model: `GET /v1/features/latest`, `POST /v1/predict`, `GET /v1/learning/metrics`,
  `POST /v1/training/run`, `GET /v1/learning/job`.
- Commentary: `GET /v1/commentary/latest`, `/latest/audio`, `/latest/page/{head,body,lastmod}`,
  `/job`; `POST /regenerate` is admin-protected and schedules a later cycle.

Each service has its own virtualenv, `requirements.txt`, `run.py`, app package, and tests.
Local profiles share `backend/data/gold_platform_<profile>.sqlite3` where applicable. Model
artifacts and commentary versions are runtime state, ignored by Git and Docker-volume backed.

## Frontend ownership

`frontend/src` is layered:

- `app/`: router, route registry, document metadata, app-wide lifecycle helpers.
- `pages/`: route composition. `DashboardRoute` installs providers; `DashboardPage` owns tabs.
- `features/`: UI sections and stateful hooks grouped by product feature.
- `domain/`: pure financial/chart/model calculations; no React and the main Vitest surface.
- `services/`: HTTP configuration/parsers and Harem realtime adapter.
- `content/`: typed adapters around content/data JSON.
- `data/`: content sources, generated article index, and neutral model fallback artifact.
- `components/`, `components/ui/`: shared presentation/accessibility pieces.
- `styles/`: SCSS modules; `_tokens.scss` owns color tokens, terminal files are late overrides.

`features/dashboard/DashboardContext.tsx` composes market data, model prediction, settings, and
feature focus. API response validation belongs in `services/api/*`; financial calculations
belong in `domain/*`; page composition should not duplicate either.

## Routes, content, and build

`frontend/src/app/routes.ts` and `frontend/scripts/site-routes.mjs` derive routes from the same
three source JSON files: `seo-articles.json`, `panel-features.json`, and `site-pages.json`.
`routes.test.ts` guards equality. `build-article-index.mjs` creates the lightweight tracked
`articles-index.json`; `generate-seo-pages.mjs` post-processes `dist` for prerender, metadata,
sitemap, and SSI-enabled `/yorum` content.

Production composition is in root `docker-compose.yml`; browser-facing nginx behavior is in
`frontend/nginx.conf` and `frontend/nginx-security.conf`. The host TLS config under
`deploy/nginx/` is a reference layer outside the container.
