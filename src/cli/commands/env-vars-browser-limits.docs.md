# Environment Variables: Browser Limits and Network

> How long a browser step and a browser run may take, how many run at once, how long screenshots are kept, what a browser may reach, and how to run its Chrome next to Sovrium.

Use when the person asks: "the browser step times out on a slow site", "keep the screenshots for a year", "let the automation reach our intranet", "wait longer for my confirmation".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read at start.

## Config

```yaml
services:
  sovrium:
    environment:
      BROWSER_PROVIDER: webview
      BROWSER_CDP_URL: http://browser:9222
      BROWSER_STEP_TIMEOUT_MS: 30000
    networks: [default, browse]
  browser:
    image: chromedp/headless-shell:latest # pin by digest
    networks: [browse]
    read_only: true
    tmpfs: [/tmp]
    shm_size: 512m
    mem_limit: 1g
```

## Limits

- `BROWSER_STEP_TIMEOUT_MS` (`15000`): longest one step waits for its element or its page, in ms. A step's `timeoutMs` or the action's `timeouts.stepMs` overrides it.
- `BROWSER_RUN_TIMEOUT_MS` (`300000`): longest a whole browser run may take, in ms, a wait for a confirmation excluded; past it the browser is closed.
- `BROWSER_CONCURRENCY` (`1`): browser runs in progress at once; the others wait their turn. Must be `1` with Chrome.
- `BROWSER_HOLD_MAX_MS` (`600000`): longest a run waiting for a person's confirmation keeps its browser open.
- `BROWSER_ARTIFACT_RETENTION_DAYS` (`30`): days a run's screenshots are kept, counted from the run's start.

## Constraints

- A `confirm.timeout` above `BROWSER_HOLD_MAX_MS` refuses the boot. The message says what each variable accepts.
- Timeouts take positive whole milliseconds up to `2147483647`. `BROWSER_CONCURRENCY` and `BROWSER_ARTIFACT_RETENTION_DAYS` take positive whole numbers. `BROWSER_CDP_URL` takes an `http(s)` or `ws(s)` address. `BROWSER_NO_SANDBOX` takes `1`, `true`, `0` or `false`.
- A browser step reaches only the hosts its action lists in `allowedHosts`, and never a private or loopback address unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1`. Each host name, redirects included, is resolved and checked before the browser opens it. A WebSocket is allowed only towards listed hosts.
- A Chrome Sovrium starts connects through Sovrium, to the address that was checked, or through your outbound proxy when one is set. A separate Chrome connects and resolves names by itself, so give it no route to private ranges. It needs internet access to reach the sites it drives; block its route to private ranges on the host. A renderer pointed at it (`RENDERER_CDP_URL` equal to `BROWSER_CDP_URL`) shares that access.
- Start a separate Chrome with `--webrtc-ip-handling-policy=disable_non_proxied_udp` and `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`, which a Chrome Sovrium starts always gets. Pages never get WebRTC or WebTransport on either kind of Chrome.
- Choosing the browser: **Env Vars: Browser**.

## Constraints behind a proxy

- A Chrome Sovrium starts goes through `SOVRIUM_EGRESS_PROXY`, else through `HTTP_PROXY`, `HTTPS_PROXY` and `ALL_PROXY`, except for the hosts in `NO_PROXY`. A login in the proxy's address is sent to it.
- Without `SOVRIUM_EGRESS_PROXY`, on a computer whose own settings name a proxy or a configuration script, or with a `socks5://` address in `ALL_PROXY`, Chrome connects by itself, as a separate Chrome would, and the log says so once. Set `SOVRIUM_EGRESS_PROXY` to have Sovrium carry its connections.
- A Chrome behind `BROWSER_CDP_URL` keeps the proxy it was started with.

## Prove it live

Point a browser step at a host missing from `allowedHosts`: the step fails before the browser opens it, and the run history names the host.
