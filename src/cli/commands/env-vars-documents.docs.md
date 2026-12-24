# Environment Variables: Document Rendering

> Turning an HTML template into a PDF or an image needs a real browser, and Sovrium does not ship one: point it at a Chrome you have (on the machine or as a sidecar) or at a Gotenberg server.

Use when the person asks: "make the invoices as PDF", "the PDF step says renderer_unavailable", "use the Chrome container for PDFs", "Chrome will not start in Docker".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read at start. The browser itself starts on the first render.

## Config

```bash
RENDERER_PROVIDER=webview
RENDERER_CDP_URL=http://renderer:9222
```

## Variables

- `RENDERER_PROVIDER` (`webview` when a Chrome is found, else off): `webview` (drive Chrome directly), `gotenberg`, or `off`. `puppeteer` is reserved and not available yet.
- `RENDERER_CHROME_PATH` (auto-detected): a Chrome, Chromium, Edge or `chrome-headless-shell` executable that Sovrium starts on the first render.
- `RENDERER_CDP_URL` (unset): `http://host:port` (or `ws://…`) of a Chrome already running with remote debugging. Cannot be combined with the path above. A sidecar name such as `http://renderer:9222` works.
- `RENDERER_URL` (`OFFICE_URL` when set): Gotenberg base URL, used when `RENDERER_PROVIDER=gotenberg`. Needs the full `gotenberg/gotenberg:8` image.
- `RENDERER_NO_SANDBOX` (unset: the sandbox stays on): `1` starts the Chrome that Sovrium spawns without Chrome's own sandbox, for a host where it cannot create one.

## Constraints

- With no renderer, HTML rendering is off and every such step fails with `renderer_unavailable`, which names the variables above. SVG images, Word documents and PDF merging need no browser and keep working.
- An installed Chrome, Chromium or Edge is found on its own, and always starts as a fresh, private instance, never the one you browse with.
- On a Mac, the desktop app renders documents only when Chrome or Edge is installed.
- `render_failed` naming `RENDERER_NO_SANDBOX`: on Linux, a user without root or user namespaces (most containers, a systemd unit with `RestrictNamespaces=yes`) cannot create Chrome's sandbox. Set `RENDERER_NO_SANDBOX=1`; templates still run with no scripts and no network. For untrusted templates or data, prefer a Chrome on an isolated network (`RENDERER_CDP_URL`).
- As root, Sovrium always starts Chrome without the sandbox. The same switch applies to the Chrome `sovrium design-system --format bundle --pages` starts.
- A Chrome you started yourself stalls on a PDF on macOS (Chrome 159 and later): launch it with `--use-mock-keychain` or its own `--user-data-dir=<dir>`, for example `--remote-debugging-port=9222 --use-mock-keychain`.
- "Chrome process closed the pipe" at start-up is retried once, within the same timeout and slot, when at least a second is left. Sandbox failures, timeouts, oversized results and template errors are never retried; use the step's own `retry`.
- Limits, what a template may load and a sidecar: **Env Vars: Render Limits**. Word, Excel and PowerPoint to PDF: **Env Vars: Office Conversion**.

## Prove it live

Run an automation whose step renders an HTML template to PDF: the run history shows the step succeeded and the PDF is stored where the step put it.
