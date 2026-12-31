# Environment Variables: Ecoconception

> Make an instance more frugal: cache pages, lighten pages for reduced-data visitors, prefer a local AI model, and stop optional extras.

Use when the person asks: "make the app greener", "use less bandwidth", "only use the local AI model", "stop recording form analytics".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server. Frugality is opt-in, set by the operator, never in the app config.

## Config

```bash
ECO_MODE=strict
ECO_LOW_DATA_DEFAULT=respect-client
ECO_AI_PROVIDER_PRECEDENCE=local-only
```

## Constraints

- `ECO_MODE` (default `balanced`): `strict`, `balanced` or `lenient`.
- `ECO_PAGE_CACHE` (default `on`): an in-memory cache for request-invariant page HTML. `ECO_PAGE_CACHE_MAX_MB` (default `64`): its byte budget; oversized entries are refused.
- `ECO_INDEX_HEADER` (default `on`): emits the response eco grade, A to G.
- `ECO_LOW_DATA_DEFAULT` (default `off`): `on`, `off`, or `respect-client` to honour reduced-data hints.
- `ECO_AI_PROVIDER_PRECEDENCE` (default `local-first`): `local-first`, `cloud-first` or `local-only`. `local-only` with an unreachable local model refuses the boot of an app that uses AI. AI and speech variables are on **Env Vars: AI**.
- `ECO_DESIGN_LAYER` (default `on`): emits the design-token override layer.
- `ECO_FORM_ANALYTICS` (default `on`): `off` stops recording form analytics events.
- An unrecognised value refuses the boot and lists the accepted ones, except for `ECO_AI_PROVIDER_PRECEDENCE`, which falls back to its default.

## Prove it live

`curl -I` on a page shows an `X-Eco-Index` header with a grade from A to G while `ECO_INDEX_HEADER` is `on`, and none once it is `off`.
