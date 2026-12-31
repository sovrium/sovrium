# Environment Variables: Render Limits and Sidecar

> How long a render may take, how big a PDF or image may be, how many run at once, what a template may load, and how to run the rendering Chrome next to Sovrium.

Use when the person asks: "the annual report PDF times out", "allow PDFs over 200 pages", "my template's logo from our website does not show", "run Chrome as its own container".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read at start.

## Config

```yaml
services:
  sovrium:
    environment:
      RENDERER_PROVIDER: webview
      RENDERER_CDP_URL: http://renderer:9222
      RENDERER_TIMEOUT_MS: 60000
    networks: [default, render]
  renderer:
    image: chromedp/headless-shell:latest # pin by digest
    networks: [render]
    read_only: true
    tmpfs: [/tmp]
    shm_size: 512m
networks:
  render:
    internal: true # the browser has no route to the internet
```

## Limits

- `RENDERER_TIMEOUT_MS` (`30000`): longest one render may take, in ms; past it the page is closed and the step fails with `render_timeout`.
- `RENDERER_MAX_PAGES` (`200`): a PDF with more pages is refused with `render_limit_exceeded`, and nothing is stored.
- `RENDERER_MAX_OUTPUT_BYTES` (`52428800`): a PDF or image larger than this (50 MB) is refused the same way.
- `RENDERER_CONCURRENCY` (`2`): renders in progress at once; the others wait their turn.

## Constraints

- `pdf/merge` needs no browser but has the same page and size limits, counted over all inputs, and reads at most 100 inputs.
- Each render opens a fresh page with no JavaScript, no network and no disk. Images, stylesheets and fonts come only from the step's files or inline `data:` URLs.
- `allowRemoteAssets: true` lets Sovrium fetch `http`/`https` files for the page, with private addresses still refused unless the instance allows them.
- With Gotenberg, `allowRemoteAssets` is refused and an image needs an explicit height. Inline remote files as `data:` URLs.
- Choosing the renderer: **Env Vars: Documents**.

## Prove it live

Render a template longer than `RENDERER_MAX_PAGES`: the step fails with `render_limit_exceeded` and nothing is stored.
