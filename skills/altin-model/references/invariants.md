# Stable invariants and traps

## Model and market data

- Training, retraining, targets, and error measurement use XAU/USD daily data only. Horizons
  are independent 7, 14, and 30 calendar-day targets; do not merge them into one output.
- `GET /v1/features/latest` is the sole frontend source for the model's 19 canonical features.
  Do not reimplement FRED/feature calculation in the browser.
- Model artifacts must match the code's exact feature and horizon lists. Training uses temporal
  validation/purging; never replace it with random splits or fit scalers on future folds.
- A low/zero validated horizon weight means "no view", not a zero-price move. The frontend must
  honor `weights`/`confident` and keep its default horizon useful.
- `frontend/src/data/model.json` is a neutral availability fallback, not an older live model.
  Its weights remain zero; it may carry history/scales but must not silently issue a stale view.
- Market fallbacks replace the whole series rather than splicing spot and futures histories.
  Preserve `source`/`fallback` metadata and data-quality guards.
- Harem provides live display prices directly to the browser. Its `kapanis` field is known to
  become stale for some jewellery products; preserve defensive quote validation.
- Pivot/support/trend/indicator calculations currently remain in the browser against Harem spot;
  only momentum comes from the market service. A prior backend move mixed spot and futures
  levels and was reverted. Do not move this boundary without validating price bases.

## API and UI behavior

- Gateway URLs always include the service name; direct service routes do not. Keep both sides
  consistent when adding an endpoint, nginx proxy path, or frontend base URL.
- Parse untrusted API responses in `frontend/src/services/api/*` before they enter state. A bad
  forecast should produce safe fallback/section failure, never a blank dashboard.
- Dashboard data hooks avoid overlapping refreshes and refresh stale data on visibility return.
  Preserve those concurrency and staleness semantics.
- `resolveHorizon` selects the nearest supported horizon and reports whether it was exact; do not
  restore `Math.max(0, indexOf(...))`, which silently chooses the first horizon.
- Theme is explicitly light by default and stored under `oaa-theme`. The inline boot script sets
  it before first paint; changing that script also requires updating the CSP hash guarded by
  `src/app/csp.test.ts`.
- Use SCSS color tokens; `_tokens.scss` defines both themes. Late `_terminal*.scss` files override
  older modules, so inspect them before concluding an earlier selector controls the UI.

## Commentary

- Read endpoints return the latest persisted commentary quickly and never run an LLM. Generation
  is scheduled by the background job; admin regenerate only sets a flag for a later cycle.
- Numbers in published prose must come from the prepared data package and pass `output_audit`.
  Prompt/schema keys are intentionally Turkish while the external API model is English.
- Commentary store updates are versioned and atomically switch `current`; a failed generation
  leaves the last good version live. Startup seeds scheduling state from that version to avoid
  an unnecessary full run after deployment.
- Commentator/news summaries are presented collectively without naming an individual in final
  prose. Numeric targets from commentators are stripped before the desk brief.
- Provider secrets stay in ignored `.env.secrets`; missing configured keys can prevent the
  commentary service from starting and therefore affect gateway health dependencies.

## SEO, generated content, and serving

- React routes and sitemap routes share JSON sources. Preserve `routes.test.ts` coverage and do
  not maintain a second handwritten route list.
- `articles-index.json` is generated from `seo-articles.json` but intentionally tracked so dev
  startup needs no pre-step. Regenerate it; do not edit it directly.
- `/yorum` has both React behavior and nginx SSI/prerender behavior. Changes may span commentary
  page fragments, frontend route/meta, sitemap SSI, and nginx proxy rules.
- Nginx `add_header` in a child location replaces inherited headers. Include the complete security
  header set in every location that defines headers. `/assets/` is immutable because names are
  hashed; HTML/API responses remain revalidated.
- Keep secrets, runtime data, virtualenvs, model binaries, and `dist` out of Git. The tracked XAU
  training CSV and content JSON are deliberate exceptions.
