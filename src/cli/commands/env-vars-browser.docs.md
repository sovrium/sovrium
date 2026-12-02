# Environment Variables: Browser Automation

> A `browser/run` step drives a real browser, and Sovrium does not ship one. On a server, browser automation is off until you turn it on and point Sovrium at a Chrome, on the machine or running as a separate service. The desktop app turns it on by itself and uses an installed Chrome or Edge, or, on a Mac without one, the system's WebKit. With no browser, a browser step fails with `browser_unavailable`, naming the variable to set.

On a server, turn browser steps on and point Sovrium at a Chrome. Nothing starts until the first browser step runs.

```bash
BROWSER_PROVIDER=webview
BROWSER_CDP_URL=http://browser:9222
```

## Choosing the browser

| Variable              | Default                                         | Purpose                                                                                                                                              |
| --------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BROWSER_PROVIDER`    | `off` on a server, `webview` in the desktop app | `webview` lets automations drive a browser; `off` refuses every browser step with `browser_unavailable`                                              |
| `BROWSER_BACKEND`     | `auto`                                          | `chrome`, `webkit` or `auto`. `webkit` is allowed only in the desktop app on a Mac; anywhere else it refuses the boot with `browser_backend_refused` |
| `BROWSER_CHROME_PATH` | auto-detected                                   | A Chrome, Chromium, Edge or `chrome-headless-shell` executable that Sovrium starts on the first browser step                                         |
| `BROWSER_CDP_URL`     | unset                                           | `http://host:port` (or `ws://…`) of a Chrome already running with remote debugging. Cannot be combined with the path above                           |
| `BROWSER_NO_SANDBOX`  | unset: the sandbox stays on                     | `1` starts the Chrome that Sovrium spawns without Chrome's own sandbox, for a host where it cannot create one                                        |

With `auto`, a server uses `BROWSER_CDP_URL`, else `BROWSER_CHROME_PATH`, else an installed Chrome, Chromium or Edge. The desktop app prefers an installed Chrome or Edge. On WebKit, the addresses a run opens are checked, but not the files a page loads.

:::details When Chrome stops as soon as it starts

The step fails with `browser_launch_failed` and names `BROWSER_NO_SANDBOX`. On Linux this is usually the sandbox failing for a user without root or user namespaces. Set `BROWSER_NO_SANDBOX=1`, or, for sites you do not trust, run Chrome as its own service with `BROWSER_CDP_URL`.

:::

## One Chrome for documents and automations

The document renderer shares the same Chrome. The app refuses to start with `browser_config_conflict`, naming both variables, when they disagree:

- `BROWSER_CHROME_PATH` and `RENDERER_CHROME_PATH` name different executables;
- `BROWSER_CDP_URL` and `RENDERER_CDP_URL` name different browsers;
- `BROWSER_NO_SANDBOX` and `RENDERER_NO_SANDBOX` disagree while both use Chrome;
- `BROWSER_CHROME_PATH` and `BROWSER_CDP_URL` are both set;
- `BROWSER_CONCURRENCY` is above `1` with Chrome, whose sessions share one cookie jar.

## Limits

| Variable                          | Default  | Purpose                                                                                                                        |
| --------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `BROWSER_STEP_TIMEOUT_MS`         | `15000`  | Longest one step waits for its element or its page, in ms. A step's `timeoutMs` or the action's `timeouts.stepMs` overrides it |
| `BROWSER_RUN_TIMEOUT_MS`          | `300000` | Longest a whole browser run may take, in ms, a wait for a confirmation excluded; past it the browser is closed                 |
| `BROWSER_CONCURRENCY`             | `1`      | Browser runs in progress at once; the others wait their turn. Must be `1` with Chrome                                          |
| `BROWSER_HOLD_MAX_MS`             | `600000` | Longest a run waiting for a person's confirmation keeps its browser open; a `confirm.timeout` above it refuses the boot        |
| `BROWSER_ARTIFACT_RETENTION_DAYS` | `30`     | Days a run's screenshots are kept, counted from the run's start                                                                |

:::details Values the boot refuses

The message says what each variable accepts. Conflicts are checked only while the browser is on.

- **Timeouts**: positive whole milliseconds up to `2147483647`.
- **`BROWSER_CONCURRENCY`, `BROWSER_ARTIFACT_RETENTION_DAYS`**: positive whole numbers.
- **`BROWSER_CDP_URL`**: an `http(s)` or `ws(s)` address.
- **`BROWSER_NO_SANDBOX`**: `1`, `true`, `0` or `false`.

:::

## Private networks

A browser step reaches only the hosts its action lists in `allowedHosts`. It never reaches a private or loopback address unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1`. Each host name, redirects included, is resolved and checked before the browser opens it. A WebSocket is allowed only towards listed hosts. The browser resolves names again itself, so give a separate Chrome no route to private ranges.

## Running Chrome next to Sovrium

```yaml
services:
  sovrium:
    environment:
      BROWSER_PROVIDER: webview
      BROWSER_CDP_URL: http://browser:9222
    networks: [default, browse]
  browser:
    image: chromedp/headless-shell:latest # pin by digest
    networks: [browse]
    read_only: true
    tmpfs: [/tmp]
    shm_size: 512m
    mem_limit: 1g
```

This Chrome needs internet access to reach the sites it drives; block its route to private ranges on the host. A renderer pointed at it (`RENDERER_CDP_URL` equal to `BROWSER_CDP_URL`) shares that access. Start it with `--webrtc-ip-handling-policy=disable_non_proxied_udp` and `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`, which a Chrome Sovrium starts always gets. Pages never get WebRTC or WebTransport on either kind of Chrome.
