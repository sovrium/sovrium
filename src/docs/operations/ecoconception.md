# Ecoconception

> Environmental footprint as a platform property: performance-first by default, frugality opt-in via `ECO_*` variables, measured by the `X-Eco-Index` header.

Sovrium is fast and light by default. To trade some fidelity for a smaller footprint, set `ECO_*` environment variables on the instance:

```bash
ECO_MODE=strict              # turns on the low-data default
ECO_LOW_DATA_DEFAULT=respect-client
```

These are operator settings. The app config has no `eco` block, so an app's author cannot change them for its users.

## The `ECO_*` variables

Levers that cost the visitor something are off until you turn them on. Choices that are both smaller and faster, such as modern image formats and lazy-loaded scripts, are built in with no switch.

| Variable                     | Default       | Options                                    | Purpose                                                                                          |
| ---------------------------- | ------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `ECO_MODE`                   | `balanced`    | `strict`, `balanced`, `lenient`            | Master eco posture. `strict` turns on the low-data default when you have not set it.             |
| `ECO_PAGE_CACHE`             | `on`          | `on`, `off`                                | In-memory cache of page HTML: request-invariant pages and `contentDir` collections alike.        |
| `ECO_PAGE_CACHE_MAX_MB`      | `64`          | integer (MB)                               | Byte budget for that cache; oversized entries are refused and the most recently served are kept. |
| `ECO_INDEX_HEADER`           | `on`          | `on`, `off`                                | Emit the `X-Eco-Index` response header graded from transfer size.                                |
| `ECO_LOW_DATA_DEFAULT`       | `off`         | `on`, `off`, `respect-client`              | End-user low-data posture: down-shift assets when on, or on the client hint.                     |
| `ECO_AI_PROVIDER_PRECEDENCE` | `local-first` | `local-first`, `cloud-first`, `local-only` | Routing precedence for AI calls; pairs with `AI_PROVIDER`.                                       |
| `ECO_DESIGN_LAYER`           | `on`          | `on`, `off`                                | Emit the design-token override layer. `off` falls back to inline defaults.                       |
| `ECO_FORM_ANALYTICS`         | `on`          | `on`, `off`                                | Set `off` to stop recording form analytics events.                                               |

The page cache, the `X-Eco-Index` header and local-first AI are on by default because they cost the visitor nothing. See **AI Eco Routing** for the AI precedence.

:::details When a value stops the start

- A value outside its options column stops the start. The error names the variable, quotes the value and lists what it accepts.
- An unset variable keeps its default. Case and surrounding spaces are ignored: `ECO_INDEX_HEADER=" Off "` reads as `off`.
- `ECO_MODE=off` is refused: write `lenient` instead. `ECO_MODE=on` and `auto` are refused too: remove them, since they meant `balanced`. Change them before you upgrade.
- `ECO_AI_PROVIDER_PRECEDENCE` is the exception: an unknown value, including a different case such as `Local-First`, falls back to `local-first` without an error.

:::

## Low-data mode

`ECO_LOW_DATA_DEFAULT` serves lighter variants, such as lower-resolution images and simpler renders:

- `on` serves them to every visitor.
- `respect-client` serves them to visitors whose browser sends `Save-Data` or a reduced-data hint.
- `off` always serves the full variant.

Low-data mode lowers fidelity but never refuses to render a chart or an editor.

## Images

Server-side image transforms encode to WebP, about a quarter to a third smaller than JPEG at the same quality, with transparency kept. There is no instance setting. An automation that needs another format passes it on the action. AVIF is not offered as a transform output, because the Linux runtime has no AV1 encoder.

## Compressed answers

Sovrium gzips pages, data, scripts and stylesheets over 1 KB for any browser that accepts it. Event streams, small answers, fonts and images go as they are. There is nothing to configure.

:::details Compression behind a reverse proxy

- A proxy that compresses too (Caddy's `encode`, nginx's `gzip`) leaves an already-encoded answer alone. A proxy that removes `Accept-Encoding` gets plain answers and compresses them itself.
- Cached pages still revalidate: `If-None-Match` answers `304`, with the same `Vary` header as the full answer.
- A background or framed request started by another site gets an uncompressed answer. A visitor who follows a link from elsewhere still gets the compressed page.

:::

## Measurement: `X-Eco-Index`

With `ECO_INDEX_HEADER=on`, every page response carries an `X-Eco-Index` grade from A to G, based on its transfer size. It measures bytes only. It is not a Lighthouse or EcoIndex score.

## What frugal by default already means

Before any `ECO_*` variable, Sovrium:

- ships one binary with no separate runtime;
- runs on SQLite and local storage, with no managed database required;
- renders on the server and sends only the scripts a page uses, loading heavy editors on demand;
- loads the form runtime once per page, however many forms it draws;
- compiles CSS per theme and caches it, with no large static stylesheet;
- can answer AI calls from a local model.

## Related reading

- **Database Infrastructure**: `ECO_PAGE_CACHE` and the static render cache.
- **Theme**: the programmatic CSS compiler and `ECO_DESIGN_LAYER`.
- **Image Formats**: how delivery negotiates a format per request.
- **GDPR & Privacy**: data minimisation as a privacy-and-frugality twin.
- **Analytics**: bounded retention and cookie-free tracking.
- **Environment Variables**: the full reference.
