# Environment Variables: Browser Automation

> A `browser/run` step drives a real browser, and Sovrium does not ship one. On a server it is off until you turn it on and point at a Chrome; the desktop app turns it on by itself.

Use when the person asks: "let the automation fill in the supplier's web form", "the browser step says browser_unavailable", "use the Chrome container for automations", "Chrome stops as soon as it starts".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read at start. Nothing starts until the first browser step runs.

## Config

```bash
BROWSER_PROVIDER=webview
BROWSER_CDP_URL=http://browser:9222
```

## Choosing the browser

- `BROWSER_PROVIDER` (`off` on a server, `webview` in the desktop app): `webview` lets automations drive a browser; `off` refuses every browser step with `browser_unavailable`.
- `BROWSER_BACKEND` (`auto`): `chrome`, `webkit` or `auto`.
- `BROWSER_CHROME_PATH` (auto-detected): a Chrome, Chromium, Edge or `chrome-headless-shell` executable that Sovrium starts on the first browser step.
- `BROWSER_CDP_URL` (unset): `http://host:port` (or `ws://…`) of a Chrome already running with remote debugging. Cannot be combined with the path above.
- `BROWSER_NO_SANDBOX` (unset: the sandbox stays on): `1` starts the Chrome that Sovrium spawns without Chrome's own sandbox, for a host where it cannot create one.

With `auto`, a server uses `BROWSER_CDP_URL`, else `BROWSER_CHROME_PATH`, else an installed Chrome, Chromium or Edge. The desktop app prefers an installed Chrome or Edge, and on a Mac without one, the system's WebKit.

## Constraints

- With no browser, a browser step fails with `browser_unavailable`, naming the variable to set.
- `webkit` is allowed only in the desktop app on a Mac; anywhere else it refuses the boot with `browser_backend_refused`. What it checks differs from Chrome: see **Browser Safety**.
- Chrome stopping as soon as it starts fails the step with `browser_launch_failed`, naming `BROWSER_NO_SANDBOX`. On Linux this is usually the sandbox failing for a user without root or user namespaces. Set `BROWSER_NO_SANDBOX=1`, or, for sites you do not trust, run Chrome as its own service with `BROWSER_CDP_URL`.

## Constraints on sharing Chrome with documents

The document renderer shares the same Chrome. The app refuses to start with `browser_config_conflict`, naming both variables, when:

- `BROWSER_CHROME_PATH` and `RENDERER_CHROME_PATH` name different executables;
- `BROWSER_CDP_URL` and `RENDERER_CDP_URL` name different browsers;
- `BROWSER_NO_SANDBOX` and `RENDERER_NO_SANDBOX` disagree while both use Chrome;
- `BROWSER_CHROME_PATH` and `BROWSER_CDP_URL` are both set;
- `BROWSER_CONCURRENCY` is above `1` with Chrome, whose sessions share one cookie jar.

Conflicts are checked only while the browser is on. Limits, private networks and a sidecar: **Env Vars: Browser Limits**.

## Prove it live

Run an automation with a `browser/run` step that opens one of its `allowedHosts`: the run history shows the step succeeded with its screenshot.
