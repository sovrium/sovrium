# Environment Variables: Document Rendering

> Turning an HTML template into a PDF or an image needs a real browser, and Sovrium does not ship one. You point it at a Chrome you already have (on the machine, or as a sidecar container) or at a Gotenberg server. With none of them, HTML rendering is off and every such step fails with `renderer_unavailable`, which names the variables below. Everything else keeps working: SVG images, Word documents and PDF merging need no browser.

Point Sovrium at a Chrome, or at a Gotenberg server. An installed Chrome, Chromium or Edge is found on its own. The browser starts on the first render.

```bash
RENDERER_PROVIDER=webview
RENDERER_CDP_URL=http://renderer:9222
```

## Choosing the renderer

| Variable               | Default                                    | Purpose                                                                                                                    |
| ---------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `RENDERER_PROVIDER`    | `webview` when a Chrome is found, else off | `webview` (drive Chrome directly), `gotenberg`, or `off`. `puppeteer` is reserved and not available yet                    |
| `RENDERER_CHROME_PATH` | auto-detected                              | A Chrome, Chromium, Edge or `chrome-headless-shell` executable that Sovrium starts on the first render                     |
| `RENDERER_CDP_URL`     | unset                                      | `http://host:port` (or `ws://…`) of a Chrome already running with remote debugging. Cannot be combined with the path above |
| `RENDERER_URL`         | `OFFICE_URL` when set                      | Gotenberg base URL, used when `RENDERER_PROVIDER=gotenberg`. Needs the full `gotenberg/gotenberg:8` image                  |
| `RENDERER_NO_SANDBOX`  | unset: the sandbox stays on                | `1` starts the Chrome that Sovrium spawns without Chrome's own sandbox, for a host where it cannot create one (see below)  |

A found browser always starts as a fresh, private instance, never the one you browse with. On a Mac, the desktop app renders documents only when Chrome or Edge is installed. A sidecar name such as `http://renderer:9222` works.

:::details When Chrome will not start or stalls

- **`render_failed` naming `RENDERER_NO_SANDBOX`.** On Linux, a user without root or user namespaces (most containers, a systemd unit with `RestrictNamespaces=yes`) cannot create Chrome's sandbox. Set `RENDERER_NO_SANDBOX=1`; templates still run with no scripts and no network. For untrusted templates or data, prefer a Chrome on an isolated network (`RENDERER_CDP_URL`). As root, Sovrium always starts Chrome without the sandbox. The same switch applies to the Chrome `sovrium design-system --format bundle --pages` starts.
- **A Chrome you started yourself stalls on a PDF on macOS** (Chrome 159 and later). Launch it with `--use-mock-keychain` or its own `--user-data-dir=<dir>`, for example `--remote-debugging-port=9222 --use-mock-keychain`.
- **"Chrome process closed the pipe"** at start-up is retried once, within the same timeout and slot, when at least a second is left. Sandbox failures, timeouts, oversized results and template errors are never retried; use the step's own `retry`.

:::

## Limits

| Variable                    | Default    | Purpose                                                                                                 |
| --------------------------- | ---------- | ------------------------------------------------------------------------------------------------------- |
| `RENDERER_TIMEOUT_MS`       | `30000`    | Longest one render may take, in ms; past it the page is closed and the step fails with `render_timeout` |
| `RENDERER_MAX_PAGES`        | `200`      | A PDF with more pages is refused with `render_limit_exceeded`, and nothing is stored                    |
| `RENDERER_MAX_OUTPUT_BYTES` | `52428800` | A PDF or image larger than this (50 MB) is refused the same way                                         |
| `RENDERER_CONCURRENCY`      | `2`        | Renders in progress at once; the others wait their turn                                                 |

`pdf/merge` needs no browser but has the same page and size limits, counted over all inputs, and reads at most 100 inputs.

## What a template can and cannot do

Each render opens a fresh page with no JavaScript, no network and no disk. Images, stylesheets and fonts come only from the step's files or inline `data:` URLs. `allowRemoteAssets: true` lets Sovrium fetch `http`/`https` files for the page, with private addresses still refused unless the instance allows them.

:::details With Gotenberg

`allowRemoteAssets` is refused, and an image needs an explicit height. Inline remote files as `data:` URLs.

:::

## Running Chrome next to Sovrium

```yaml
services:
  sovrium:
    environment:
      RENDERER_PROVIDER: webview
      RENDERER_CDP_URL: http://renderer:9222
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

## Converting Office files

`document/convert` turns Word, Excel or PowerPoint files into PDF. On a server, run Gotenberg's LibreOffice image; on the desktop, use an installed LibreOffice. With neither, the step fails with `office_unavailable`.

| Variable              | Default                  | Purpose                                                                                         |
| --------------------- | ------------------------ | ----------------------------------------------------------------------------------------------- |
| `OFFICE_PROVIDER`     | unset: conversion is off | `gotenberg` or `soffice`                                                                        |
| `OFFICE_URL`          | unset                    | Gotenberg base URL (`gotenberg/gotenberg:8-libreoffice`), used when `OFFICE_PROVIDER=gotenberg` |
| `OFFICE_SOFFICE_PATH` | auto-detected            | A LibreOffice `soffice` executable, used when `OFFICE_PROVIDER=soffice`                         |
| `OFFICE_TIMEOUT_MS`   | `120000`                 | Longest one conversion may take; past it the step fails with `render_timeout`                   |
| `OFFICE_CONCURRENCY`  | `2`                      | Conversions in progress at once; the others wait their turn                                     |

With `soffice` and no path set, Sovrium looks on the `PATH`, then in `/Applications/LibreOffice.app`, `/usr/bin`, `/usr/local/bin` and `/opt/homebrew/bin`. With none found, a conversion fails with `office_unavailable` naming `OFFICE_SOFFICE_PATH`.

Files reach the converter under a fixed name, with links that could fetch something removed; web and mail links stay. RTF files are refused. Run Gotenberg on a network with no outbound route for files anyone can supply. `soffice` runs on the host with its network, so keep it for files you trust.
