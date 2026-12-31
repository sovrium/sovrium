# Ecoconception

> Environmental footprint as a platform property: performance-first by default, frugality opt-in via `ECO_*` variables, measured by the `X-Eco-Index` header.

Use when the person asks: "make my app lighter", "reduce my site's carbon footprint", "serve lighter pages on slow connections", "what is X-Eco-Index".

## Operation

No operation ships for this yet: set the variables below where the server runs.

## Set the posture

```bash
ECO_MODE=strict              # turns on the low-data default
ECO_LOW_DATA_DEFAULT=respect-client
```

These are operator settings. The app config has no `eco` block, so an app's author cannot change them for its users. Levers that cost the visitor something are off until you turn them on; the page cache, the `X-Eco-Index` header and local-first AI are on by default because they cost the visitor nothing.

## Constraints on the `ECO_*` variables

- `ECO_MODE`: `strict`, `balanced` (default) or `lenient`. `strict` turns on the low-data default when you have not set it.
- `ECO_PAGE_CACHE`: `on` (default) or `off`. In-memory cache of page HTML, request-invariant pages and `contentDir` collections alike (see **Static Page Cache**).
- `ECO_PAGE_CACHE_MAX_MB`: integer, default `64`. Byte budget for that cache; oversized entries are refused and the most recently served are kept.
- `ECO_INDEX_HEADER`: `on` (default) or `off`. Emits the `X-Eco-Index` header.
- `ECO_LOW_DATA_DEFAULT`: `on`, `off` (default) or `respect-client`.
- `ECO_AI_PROVIDER_PRECEDENCE`: `local-first` (default), `cloud-first` or `local-only`. Routing precedence for AI calls; pairs with `AI_PROVIDER`. See **AI Eco Routing**.
- `ECO_DESIGN_LAYER`: `on` (default) or `off`. Emits the design-token override layer; `off` falls back to inline defaults.
- `ECO_FORM_ANALYTICS`: `on` (default) or `off`. `off` stops recording form analytics events.

## Constraints on values

- A value outside its options stops the start. The error names the variable, quotes the value and lists what it accepts.
- An unset variable keeps its default. Case and surrounding spaces are ignored: `ECO_INDEX_HEADER=" Off "` reads as `off`.
- `ECO_MODE=off` is refused: write `lenient` instead. `ECO_MODE=on` and `auto` are refused too: remove them, since they meant `balanced`. Change them before you upgrade.
- `ECO_AI_PROVIDER_PRECEDENCE` is the exception: an unknown value, including a different case such as `Local-First`, falls back to `local-first` without an error.

## Constraints on low-data mode

`ECO_LOW_DATA_DEFAULT` serves lighter variants, such as lower-resolution images and simpler renders:

- `on` serves them to every visitor.
- `respect-client` serves them to visitors whose browser sends `Save-Data` or a reduced-data hint.
- `off` always serves the full variant.
- Low-data mode lowers fidelity but never refuses to render a chart or an editor.

## Prove it live

```bash
curl -sI https://app.example.com/ | grep -i x-eco-index
```

With `ECO_INDEX_HEADER=on`, every page response carries an `X-Eco-Index` grade from A to G, based on its transfer size. It measures bytes only. It is not a Lighthouse or EcoIndex score.

## Next

- **Compression, Images and Frugal Defaults**: what is built in with no switch.
- **Environment Variables**: the full reference.
