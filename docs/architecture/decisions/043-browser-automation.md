# ADR 043: Browser Automation — `Bun.WebView` Driven by Config, One Guarded Chrome per Process

**Status**: Accepted
**Date**: 2026-10-09 (amended 2026-10-10)
**Decision Makers**: Founder, `repo-toolchain-architect`
**Related**: [Monetization — Free Self-Host, Paid Hosting & Services (ADR-020)](./020-monetization-free-selfhost-paid-hosting.md), [Performance-First by Default; Ecoconception is Opt-In (ADR-023)](./023-performance-first-default-ecoconception-opt-in.md), [Sovrium Ships as a Free Desktop App (ADR-036)](./036-desktop-app-local-development-environment.md), [Speech-to-Text Through One External Endpoint (ADR-037)](./037-speech-to-text-external-openai-compatible-endpoint.md), [Config Stability on 0.x (ADR-039)](./039-config-stability-on-0x.md), [Document Rendering Engines (ADR-040)](./040-document-rendering-engines.md), [Effect conventions](../patterns/effect-conventions.md), [Pre-launch security checklist](../patterns/pre-launch-security-checklist.md), [Per-app security baseline](../patterns/per-app-security-baseline.md)

---

> **What is decided here.** The env names, the backend rules, the guard and the refusals below are
> the **contract** the implementation is built against, written on 2026-10-09.
> Every claim marked _measured_ comes from the Phase 0 spike in the
> Evidence section (a local `Bun.serve` fixture, no
> third-party site, no real credential). Every claim marked _untested_ is exactly that.
>
> **Amendment of 2026-10-10.** The Phase 1 implementation is
> `src/infrastructure/browser/` with the shared `src/infrastructure/export/webview-lifecycle.ts`. The
> amendment states D3 items 1, 7, 8 and 9 as implemented and adds the `$env` rule of D11. The
> Evidence section stays the Phase 0 record; how to read it beside the implementation is noted at
> its end.
>
> **Second amendment of 2026-10-10 — the submit gate is at the network** (founder decision,
> specified in **DEC-467 Amendment 1**, `docs/user-stories/decisions.md`). The agent half's
> "a submission parks for approval" is decided by the request method, held at the Chrome
> guard's request stage: D3 item 10 records it, D2 and D10 record that `browser/agent` and
> `browser.use` refuse to run on WebKit, and D1 extends `BROWSER_HOLD_MAX_MS` to held requests.
>
> **Third amendment of 2026-10-10 — no WebRTC on Chrome.** D3 item 11 records the lockdown that
> removes WebRTC and WebTransport from every realm before a page's first script, and spec
> `APP-AUTOMATION-ACTION-BROWSER-SAFETY-015` holds it. Item 8's switches hide the host's
> addresses.

---

## Context

Operators need to act on websites and SaaS products that have no API: fill a form on a platform,
read back a reference, keep a logged-in session between runs. Some steps are fixed and
deterministic; later ones may be driven by an AI agent. The product review (2026-10-09) settled
the shape: an engine feature, free under ADR-020 D1 because it runs on the operator's own machine;
fixed steps first (`browser/run`), then self-healing that only _suggests_, then an agent mode. Never
CAPTCHA solving, never anti-bot evasion.

A founder spike showed `new Bun.WebView()` (WebKit, nothing bundled) logging into a real SSO
admin: trusted OS-level clicks and typing, a field needing a click before it accepts text, a
cookie-consent modal after login. This ADR records the rest of the questions, answered on a fixture
that reproduces each hard case.

Five constraints bound the design before any option is compared:

1. **The binary is `bun build --compile`.** No native addon, no bundled browser. `Bun.WebView` is
   in the runtime; Chrome or WebKit is the operator's.
2. **ADR-040 already spawns Chrome** for documents, and Bun spawns **one Chrome per process**: the
   first view's `path`, `argv` and `dataStore.directory` win (`bun-types` `WebView.Backend` doc;
   _measured_, E6).
3. **ADR-020 D1** — operator-side compute is never gated. Browser automation is free.
4. **ADR-036** — the desktop app ships no sidecar. It drives what is on the user's machine.
5. **Licences** — nothing in this area may bind the binary to the AGPL.

---

## Decisions

### D1 — `BROWSER_*`: one env family, separate from `RENDERER_*`

| Variable                          | Meaning                                                                                                                      | Default                                                                 |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `BROWSER_PROVIDER`                | `webview` \| `off`                                                                                                           | `off` on servers; `webview` when the desktop shell runs the engine (Q1) |
| `BROWSER_BACKEND`                 | `auto` \| `webkit` \| `chrome`                                                                                               | `auto` (D2)                                                             |
| `BROWSER_CHROME_PATH`             | A Chrome, Chromium, Edge or `chrome-headless-shell` executable to spawn                                                      | Bun's auto-detection                                                    |
| `BROWSER_CDP_URL`                 | `http://host:port` or `ws://…` of a running Chrome (sidecar). Exclusive with the path                                        | unset                                                                   |
| `BROWSER_STEP_TIMEOUT_MS`         | Ceiling per step                                                                                                             | `15000`                                                                 |
| `BROWSER_RUN_TIMEOUT_MS`          | Ceiling per run, approval wait excluded                                                                                      | `300000`                                                                |
| `BROWSER_CONCURRENCY`             | Browser sessions in flight per process; the rest queue                                                                       | `1` — and **must** be `1` on the Chrome backend (D4)                    |
| `BROWSER_HOLD_MAX_MS`             | How long a run parked on an approval keeps its live browser, and its held requests (D3 item 10), before it is abandoned (Q2) | `600000`                                                                |
| `BROWSER_ARTIFACT_RETENTION_DAYS` | Retention of screenshots and traces                                                                                          | `30`                                                                    |
| `BROWSER_NO_SANDBOX`              | Start the spawned Chrome without its sandbox. An operator opt-in for hosts that cannot give it                               | unset (sandbox on); set in CI only, beside `RENDERER_NO_SANDBOX`        |

- **The desktop env** is the one the desktop shell creates: it sets `SOVRIUM_INSTALL_METHOD=desktop`
  on the engine it spawns (`desktop/src-tauri/src/sidecar.rs`). That marker, and nothing else, is
  what "desktop env" means in this ADR.
- **Empty means off**, with a typed refusal naming the variable — the ADR-037 / ADR-040 pattern.
- **Boot refuses a conflict with `RENDERER_*`** (`browser_config_conflict`, naming both variables),
  because there is one Chrome per process and whichever starts first silently decides for both
  (_measured_, E6): `BROWSER_CHROME_PATH` ≠ `RENDERER_CHROME_PATH` when both are set;
  `BROWSER_CDP_URL` ≠ `RENDERER_CDP_URL` when both are set; `BROWSER_NO_SANDBOX` ≠
  `RENDERER_NO_SANDBOX` while both providers are on; `BROWSER_CHROME_PATH` with `BROWSER_CDP_URL`;
  `BROWSER_CONCURRENCY` > 1 with a Chrome backend.
- `src/cli/commands/env-example-template.ts` and the env-vars manual article gain the family in the
  same change that reads it (D1 of the docs-sync rule).

### D2 — Backend selection

| Where the engine runs     | `BROWSER_BACKEND=auto` resolves to                                                   | `webkit` explicitly                        |
| ------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------ |
| Server, CI, Docker        | `chrome` (local executable or `BROWSER_CDP_URL`); none found → `browser_unavailable` | refused at boot: `browser_backend_refused` |
| Desktop env, macOS        | `chrome` when an installed Chrome / Edge is found; otherwise `webkit`                | allowed                                    |
| Desktop env, Windows (Q4) | the installed Chrome or Edge; none found → `browser_unavailable`                     | refused (WebKit is macOS-only)             |
| Desktop env, Linux        | `chrome`; none found → `browser_unavailable`                                         | refused                                    |

- **WebKit is allowed only in the desktop env** (founder default). It has no request
  interception (`cdp()` throws `WebView.cdp() requires backend: "chrome"`, _measured_) and no
  navigation-policy hook: the vendored WebKit host registers only `didFinishNavigation`,
  `didFailNavigation`, `didFailProvisionalNavigation`, a script-message handler and a context-menu
  suppressor (`vendor/bun/src/runtime/webview/ObjCRuntime.cpp`, the `BunWKNavigationDelegate`
  suppressor (`vendor/bun/src/runtime/webview/ObjCRuntime.cpp`, the `BunWKNavigationDelegate`
  registration). So on WebKit `allowedHosts` is a navigation-level rule (_measured_, E5). On the
  desktop the browser acts for the user on the user's own machine; a server refuses WebKit.
- **`auto` prefers Chrome on the desktop** because only Chrome enforces the guard on every
  request. WebKit is the zero-install fallback, and a run on it records `guard: navigation-only`
  in its trace.
- **On WebKit, only `browser/run` runs** (DEC-467 Amendment 1). With no request interception,
  WebKit can hold neither the submit gate of D3 item 10 nor the agent's promise that the host
  guard applies to every request a page makes. A `browser/agent` step and a `browser.use` call on
  WebKit therefore fail before any page opens with `browser_backend_refused`, naming the fix
  (install Chrome or Edge, or set `BROWSER_BACKEND=chrome`). `browser/run` is unchanged: its
  submissions are explicit `irreversible` clicks with `confirm`, which the navigation-only guard
  does not need to see. The refusal is **at run time, not at boot**: on a Mac without Chrome or
  Edge, `auto` resolves to WebKit, and an app with one agent step must not have every other
  automation stopped by a boot refusal. _Rejected:_ running the agent anyway with the limit
  documented, which would make the gate exist on some machines and not others with no way for a
  person to tell which.
- **No Playwright runtime dependency.** Every gap the spike found has a `Bun.WebView` / CDP answer
  or is a scope cut below; none needs Playwright. `@playwright/test` stays a dev dependency for the
  E2E suite only.

### D3 — The sandbox profile: the opposite of ADR-040 D8

A document render runs untrusted _data_ in a page that needs no script and no network. A browser
run is the reverse: **JavaScript on**, the network open **only to `allowedHosts`**.

1. **Chrome: every request is decided by Sovrium.** `Fetch.enable` with two patterns —
   `{ urlPattern: '*', requestStage: 'Request' }` and
   `{ urlPattern: '*', resourceType: 'Document', requestStage: 'Response' }`.
   - _Request stage_: a request passes only if its host is in `allowedHosts` **and**
     `outboundGuardAccepts` (`renderer-request-interception.ts` → `validateOutboundUrl`) accepts it;
     otherwise `Fetch.failRequest` with `BlockedByClient`. This alone blocks XHR, images, frames,
     beacons, redirects, cross-host `form_post`, meta refresh and script navigation (_measured_, E5).
   - _Response stage, documents_: the document is re-served with `Fetch.getResponseBody` +
     `Fetch.fulfillRequest`, its headers kept, plus one added header:
     `Content-Security-Policy: connect-src <allowed origins, http(s) and ws(s)>; worker-src 'none';
sandbox allow-scripts allow-forms allow-same-origin allow-modals`
     (`browserDocumentPolicy`, `browser-host-guard.ts`). An `allowedHosts` entry naming a
     private-network address — a private or loopback literal, `localhost` or a sub-domain of it — is
     **dropped from `connect-src`** unless the operator sets `SOVRIUM_ALLOW_PRIVATE_OUTBOUND`, the
     same rule a `goto` and every paused request meet; if every entry is dropped the directive is
     `connect-src 'none'`. A WebSocket is never paused by `Fetch`, so this directive is its only
     gate. It closes the three holes
     `Fetch` leaves open (_measured_, E5): **WebSockets** (neither `Fetch` nor
     `Network.setBlockedURLs` sees them), **service-worker requests** (they run in another target),
     and **popups** (a new target the page session does not intercept). A CSP only ever tightens a
     site's own policy. `Set-Cookie` on a fulfilled document survives (_measured_).
     `Fetch.continueResponse` with the extra header is **not** enough: Chrome kept the WebSocket
     open under it (_measured_).
   - _Response stage, 3xx_: answered with `Fetch.continueRequest` — a redirect has no body to read.
   - _Cross-origin subframes are refused_: a `Document` request whose `frameId` is not the main
     frame's and whose origin differs from the top document's is failed. On full Chrome a
     cross-site frame is an out-of-process frame whose own subresources **bypass the page
     session's `Fetch`** (_measured_: image, XHR and WebSocket from such a frame reached the
     off-list host); failing the frame closes that hole and leaves same-origin frames working.
2. **WebKit (desktop only): navigation-level guard.** The host of every `goto` is checked before
   navigating, and the top document's URL is read after every step. A step that ends off-list fails
   with `host_not_allowed`.
3. **The URL is read from the page, never from `view.url`.** On the Chrome backend `view.url`
   reports the last navigated _frame_, an iframe included (_measured_: `/frame` while the top
   document was `/form`). The host check reads `location.href` through `evaluate`.
4. **Downloads are never native.** WebKit navigates the view to the attachment and the page is
   dead afterwards (`Cannot execute JavaScript in this document`, _measured_). A click that lands on
   a non-HTML response fails with `navigation_not_document`. A later `download` step, if added,
   fetches the link from the page (`fetch(href, { credentials: 'include' })`, _measured_ on both
   backends) so it stays inside the guard.
5. **Dialogs are answered by the driver, the same on both backends**: `alert` accepted, `confirm`
   answered `false`, `prompt` answered empty, `beforeunload` accepted. WebKit does this itself (no
   panel methods on its UI delegate; `confirm` returned `false`, _measured_). On Chrome the driver
   subscribes to `Page.javascriptDialogOpening` **before the first navigation**: an unanswered
   `alert` wedges `click()` and `evaluate()` (> 5 s, _measured_). Each dialog is recorded in the
   trace.
6. **No AGPL, no evasion.** No stealth plugin, no fingerprint patch, no CAPTCHA solver, ever.
7. **Chrome's local-network permission is granted only when private outbound is allowed.** A
   headless Chrome cannot answer its Local Network Access prompt, so a page of one allowed host
   reaching another allowed host on a private address would stall. When
   `SOVRIUM_ALLOW_PRIVATE_OUTBOUND` is set, the session grants `Browser.grantPermissions` for the
   local-network permission names, **per allowed origin** (`http://` and `https://` of each
   non-wildcard entry; a name this Chrome does not know is skipped), and resets them when the
   session closes. Without that allowance nothing is granted, so Chrome's own check stays in force
   (`grantLocalNetwork`, `browser-session-open.ts`).
8. **WebRTC gathers no ICE candidate.** A page's STUN traffic and the host addresses ICE
   reveals both travel outside the request interception. Full Chrome reads
   `--webrtc-ip-handling-policy=disable_non_proxied_udp`, `chrome-headless-shell` reads
   `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`, and both are in the shared
   `chromeArgv` of `src/infrastructure/export/webview-lifecycle.ts`, beside
   `--dns-prefetch-disable` (_measured_ during implementation on each build: four candidates, two of
   them the host's public addresses, without; none with). A remote Chrome over `BROWSER_CDP_URL` is
   not started by Sovrium and cannot be given them: the browser environment variables page
   (`src/cli/commands/env-vars-browser.docs.md`) tells the operator to set both on the sidecar.
   Item 11 removes WebRTC from the page; these switches keep the host's addresses out of anything a
   page could learn. The renderer's `chromeArgv` is unchanged.
9. **A `goto` opens `http(s)` only.** `data:`, `blob:` and `about:` are refused as the top-level
   page with `host_not_allowed` (`gotoPage`, `browser-page-actions.ts`). Such a document is not a
   network response, so it is never re-served with the policy of item 1, and a window or WebSocket
   it opens is outside the view's interception; a templated `goto` filled from trigger data must
   not be able to name one. (As _subresources_ of an allowed page those schemes still pass the
   request stage: they reach no network.)
10. **The submit gate is a request method, held at the request stage** (DEC-467 Amendment 1;
    supersedes the DOM reading of DEC-467 design call C). It applies while the run's policy is
    _approve_ (`browser/agent` with `approveSubmit`, the default) or _refuse_ (`browser.use`);
    `browser/run` and `browser/agent` with `approveSubmit: false` are under neither.
    - _What is held_: at the request stage of item 1, a request to an allowed host whose method
      is not `GET` or `HEAD` is held, **on top of** the host decision — a request off the list is
      failed as before and never reaches the gate. `GET` and `HEAD` always flow, top-level
      navigations included. The CORS preflight Chrome issues by itself is exempt: it carries
      nothing of the page's.
    - _Attribution_: a send belongs to the agent gesture (`click`, `press`, `fill`, `select`,
      `check`) whose dispatch it follows, until that action settles. A send outside that window —
      on load, on a timer, after a `goto`, after the action settled — is unattributed and is
      **failed** (`Fetch.failRequest`), never parked, and listed in the trace. A request of
      resource type `Ping` (`navigator.sendBeacon`, `<a ping>`) is failed even inside a gesture:
      its answer is unreadable by the page, so refusing it never changes what the agent sees.
    - _Approve_: the gesture's sends are held unanswered and the run parks; the approval names
      each by method and address, never its body. **Approved, each held request is released
      with `Fetch.continueRequest` on its own paused id, never replayed**: it continues at most
      once, in the order the page sent it, with the page's cookies, tokens and awaiting promise
      intact. **Rejected or timed out**, each is failed with `Fetch.failRequest` and the site
      receives nothing. DEC-467's sign-in exemption (every field typed from `credentials`) lets one
      gesture's sends flow without parking.
    - _Refuse_: an attributed send is failed and the `browser.use` call ends with
      `submit_requires_approval`; an unattributed send or a beacon is failed and the call goes on.
    - _Redirects_: a `307`/`308` re-sending a released body follows the release, with the host
      guard re-applied to its target; a `303` becomes a `GET` and flows.
    - _WebSocket upgrades are refused_ under both policies. A socket's messages cannot be held
      one by one, so a socket would be a door beside the gate. `Fetch` never pauses one (item 1),
      so the refusal is held where sockets are already gated, in the document policy. Reading a
      page is unaffected; a page loses its live updates.
    - _Hold budget_: a held request lives at most `BROWSER_HOLD_MAX_MS` (D1, Q2), and the page's
      pending `fetch` or XHR waits that same time for its answer. Past it the request is failed and
      the run abandoned, as for any parked approval.
    - _Accepted costs_. A site that reads its data by `POST` — a GraphQL query, a search API — loses
      those reads to the agent under both policies; such a page needs `browser/run`, or
      `approveSubmit: false` on a `browser/agent` whose operator accepts it (a chat agent has no
      such switch). The method is the contract: a `GET` flows.
11. **WebRTC and WebTransport do not exist in a guarded page (Chrome).** Both reach the network
    outside `Fetch` — WebRTC through its own sockets, a TURN relay over TCP or TLS to any host the
    page names; WebTransport over HTTP/3 on UDP — so neither meets `allowedHosts` nor the gate of
    item 10. At session open, `enableChromeGuard` (`browser-page-state.ts`) registers
    `Page.addScriptToEvaluateOnNewDocument` with `runImmediately: true`; the script
    (`src/infrastructure/browser/browser-network-lockdown-runtime.ts`) replaces every global
    matching `^(webkit)?RTC` or `^WebTransport` with a non-writable, non-configurable `undefined`,
    in every realm, before the realm's first script.
    - _Measured_ against a TCP TURN listener the page names: **0 connections, 0 bytes** from the top
      page, the `webkitRTCPeerConnection` alias, the `contentWindow` of a synchronously created
      `about:blank` frame, a nested `about:blank` frame, a `document.open`/`write` document, a
      `srcdoc` frame, a `javascript:` frame, `data:` and `blob:` frames, and a same-origin frame.
      The control without the lockdown showed **1 connection / 112 bytes** for most of them.
    - _What else is already closed_: popups never open (D6), and workers are blocked by
      `worker-src 'none'` in the document policy of item 1, so no realm escapes the script. A
      cross-origin (out-of-process) frame is refused by the host guard (item 1) before it can run
      anything.
    - _Why a script and not a switch_: `--disable-blink-features=RTCPeerConnection,WebTransport,RTCIceTransport`
      and `--disable-features=WebRtc,WebTransport` both leave the constructors defined
      (_measured_), and a proxy or PAC file cannot tell WebRTC from page traffic.
    - Held by spec `APP-AUTOMATION-ACTION-BROWSER-SAFETY-015`
      (`specs/automations/actions/browser/safety.spec.ts`).

**Scope.** The guard decides on the host _name_ an `allowedHosts` entry lists. Unless the operator
allows private outbound calls, Sovrium grants none of Chrome's local-network permissions (item 7), and
`connect-src` drops a private literal (item 1). An operator may also run Chrome as a separate service
(`BROWSER_CDP_URL`) on a network with no route to private ranges: the recipe of D7, which the browser
environment variables page documents. The agent and `browser.use` run on Chrome only.

### D4 — One Chrome per process, shared with the renderer, one session at a time

- **The renderer and the browser share the process's Chrome.** Bun reuses the first Chrome for
  every view whatever `path`/`argv` a later view passes (_measured_: a third view with a different
  path silently reused it, and `Page.printToPDF` succeeded beside two open sessions). Hence the
  boot conflicts in D1. The launch code is shared, not copied: `backendSource`,
  `chromeSandboxOff`, `explainLaunchFailure` and `chromeArgv` live in the WebView lifecycle module
  `src/infrastructure/export/webview-lifecycle.ts`, which both adapters use;
  `resolveWebviewTarget` stays in `export/document-renderer-live.ts`.
- **One browser session at a time on Chrome.** All views share one cookie jar: a second view saw
  the first view's login (_measured_), and `Target.createBrowserContext` is refused from a view's
  session (`Not allowed`, _measured_), so a per-session context is out of reach. The driver clears
  the jar (`Network.clearBrowserCookies`) when a session starts and again when it ends, and
  `BROWSER_CONCURRENCY` is 1 on Chrome. Renderer views are unaffected: their requests are fulfilled
  by Sovrium and never reach a cookie-bearing network.
- **A sidecar outlives Sovrium.** Over `BROWSER_CDP_URL` the jar and stray targets persisted into
  the next Sovrium process (_measured_). The start-of-session clear is therefore not optional.
- **One CDP command in flight per view.** A second `cdp()` while one is pending **throws
  synchronously** (`ERR_INVALID_STATE: a cdp() is already pending`, not a rejected promise;
  _measured_, and `checkSlot` in `vendor/bun/src/runtime/webview/JSWebViewPrototype.cpp`). Every
  CDP call of a view — interception answers included — goes through one per-view queue, as the
  renderer's interception already does (`webview-renderer.ts`), and every queued command has its
  own timeout so one unanswered command cannot wedge the guard. `evaluate()` has the same
  one-at-a-time rule.
- **A failed Chrome launch is sticky within the process**: after `Chrome process closed the pipe`
  every later view reported `Failed to spawn Chrome` (_measured_, Linux without a usable sandbox).
  The driver reports `browser_launch_failed` with the `explainLaunchFailure` hint and reuses the
  renderer's launch-retry policy (`renderer-launch-retry.ts`).
- **Threading** is ADR-040 D2's: Chrome views are created on the main thread.

### D5 — Sessions

| Backend | How a session is kept                                                                                                                                                                                                                                                                                                                                                 | At rest                                                                              |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Chrome  | `Network.getAllCookies` at the end (HttpOnly included, _measured_), `Network.setCookies` at the start; the jar is cleared on both sides                                                                                                                                                                                                                               | Sealed with `token-encrypt`, in the session table, one row per name and organisation |
| WebKit  | A `dataStore: { directory }` per session name and organisation, under the data dir, mode `0700`: `browser-sessions/organizations/<organisation digest>/<name digest>` for a run of a customer organisation, `browser-sessions/<name digest>` for the operator's runs, and in an app serving no organisations. Persists HttpOnly cookies across processes (_measured_) | WebKit's own files, **not** encrypted by Sovrium                                     |

- **One session per name in each customer organisation** (`auth.organizations`, ADR-185), and one more
  for the operator's runs: an `organizations: all` automation, staff working in none, a schedule, a
  webhook checking a secret (DEC-2096). Any other run of no organisation starts signed out and saves
  nothing. Erasing an organisation deletes its rows and its
  WebKit folder. An app serving no organisations keeps one per name.
- **Cookies only.** `localStorage`, `IndexedDB` and service-worker state are not exported on
  Chrome. A site that keeps its login in `localStorage` re-logs in every run (scope cut).
- **WebKit cannot export cookies**: no CDP, and `document.cookie` hides HttpOnly ones
  (_measured_). Its persistence is the directory, protected by the OS account. Encryption of the
  stored jar is a **Chrome-backend** property; the specs that assert it run on Chrome.

### D6 — Steps on both backends

- **Locators** resolve through one injected script (role + name, label, text, placeholder, test
  id, selector), then a native click at the element's centre: trusted events (`isTrusted: true`,
  _measured_). It costs 0.4–2.9 ms per call (_measured_). WebKit exposes no accessibility tree, so
  `role` is computed by that script, not read from the browser's AX tree; Chrome's
  `Accessibility.getFullAXTree` (3–10 ms, _measured_) is available to a Chrome-only feature later.
  A locator matching other than exactly one element fails the step.
- **Same-origin frames** are searched by the locator (the script walks `contentDocument` and adds
  the frame offset) and accept trusted clicks and typing (_measured_ on both backends).
- **`fill`** = click the field, then `type()`. `type()` inserts text: `beforeinput` and `input` are
  trusted, **no `keydown` fires** (_measured_ on both). A field that only reacts to key events
  needs `press` steps.
- **`select`** on a native `<select>` sets the value and dispatches `input` + `change` (no native
  select API exists); custom dropdowns are `click` steps.
- **`upload` works on both backends, by one route**: the bytes are handed to the page and set
  through `DataTransfer` (`input.files = dt.files`, then `input` + `change`). The form submission
  carries the file (_measured_: 2 MiB, both backends). The `change` event is untrusted.
  `DOM.setFileInputFiles` is **not** used: against a remote sidecar it resolves, and the page gets a
  **zero-byte file** with the right name (_measured_). The bytes travel inside an `evaluate`
  string, so an upload larger than a fixed cap (10 MiB, a constant, not a variable) is refused
  with `upload_too_large`.
- **Popups** never open: the CSP `sandbox` blocks them on Chrome, WebKit has no window-creation
  delegate (`window.open` returned `null`, _measured_). A `target=_blank` link is followed in the
  same view by rewriting it to `_self` (_measured_ on both).

### D7 — The sidecar recipe

On a server the strong form is a Chrome sidecar with **internet egress and no route to private
ranges**: the guard judges the host name, and this network rule judges the address.

```yaml
services:
  sovrium:
    image: ghcr.io/sovrium/sovrium:latest
    environment:
      BROWSER_PROVIDER: webview
      BROWSER_CDP_URL: http://browser:9222 # resolved to an IP by the adapter (ADR-040 D2)
    networks: [default, browse]

  browser:
    image: chromedp/headless-shell:latest # pin by digest
    networks: [browse]
    read_only: true
    tmpfs: [/tmp]
    shm_size: 512m
    mem_limit: 1g

networks:
  browse:
    driver: bridge
    ipam:
      config: [{ subnet: 172.31.250.0/24 }]
```

And on the host, before anything else in `DOCKER-USER`, drop what that subnet sends to private,
link-local and metadata ranges (Sovrium's own address on `browse` is the one exception, for CDP
replies):

```sh
for net in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10 127.0.0.0/8; do
  iptables -I DOCKER-USER -s 172.31.250.0/24 -d "$net" -j DROP
done
iptables -I DOCKER-USER -s 172.31.250.0/24 -d "$SOVRIUM_BROWSE_IP" -j ACCEPT
```

- The renderer of ADR-040 Appendix A must **not** share this sidecar: it sits on an `internal`
  network with no egress at all. An operator running both points `RENDERER_CDP_URL` and
  `BROWSER_CDP_URL` at one Chrome only if it accepts the browser's egress for the renderer; D1
  refuses two _different_ URLs, so two sidecars mean two Sovrium processes or one of them off.
- Connecting to `chromedp/headless-shell` **by IP** on a Docker network works (_measured_);
  by DNS name it does not (ADR-040 D2, the `Host` check). The compose file as a whole and the
  `iptables` rules are _untested_.

### D8 — Licences

- **Allowed as a separate, unmodified process**: Chrome, Chromium, Edge, `chrome-headless-shell`
  (BSD-3-Clause plus bundled licences), the system WebKit.framework.
- **No new npm dependency.** `Bun.WebView` and raw CDP cover every MVP step. **No Playwright** in
  the runtime: the spike found no gap it would close.
- **Banned**: anything AGPL, in-process or as a documented sidecar; any stealth or CAPTCHA
  package.

### D9 — Founder decisions (2026-10-09)

- **Q1 Server default**: `BROWSER_PROVIDER=off` on servers unless the operator sets it; the desktop
  env enables `webview` by itself.
- **Q2 Approval**: the live browser is held on the filled form for at most `BROWSER_HOLD_MAX_MS`
  (10 min); past that the run is abandoned. The same session submits after approval.
- **Q3 List extraction**: `extract.all` ships in the MVP.
- **Q4 Windows desktop**: ships in Phase 1, on the installed Chrome or Edge.
- **Defaults taken without asking**: WebKit only in the desktop env; artifacts kept 30 days; agent
  mode (Phase 3) on the roadmap; never CAPTCHA solving or anti-bot evasion; self-healing only
  suggests, nothing rewrites config.

### D10 — Typed refusals and scope cuts

Every "no" of the spike is one of these.

| Code / cut                             | When                                                                                                                                        |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `browser_unavailable`                  | provider `off`, or no backend found; names the variable                                                                                     |
| `browser_backend_refused`              | `BROWSER_BACKEND=webkit` outside the desktop env or off macOS (boot); a `browser/agent` step or `browser.use` call on WebKit (run time, D2) |
| `browser_config_conflict`              | a boot conflict of D1                                                                                                                       |
| `browser_launch_failed`                | Chrome closed its pipe at start; carries the sandbox hint                                                                                   |
| `host_not_allowed`                     | a `goto` or the post-step top URL is off `allowedHosts`, private, or not `http(s)`                                                          |
| `frame_cross_origin`                   | a locator target sits in a cross-origin frame (refused on Chrome, unreadable on WebKit)                                                     |
| `navigation_not_document`              | a click led to a download or another non-HTML response                                                                                      |
| `upload_too_large`                     | an upload above the fixed cap                                                                                                               |
| Scope cut: cross-origin iframes        | not supported in Phase 1; revisit with Chrome's site isolation off (Evidence E5)                                                            |
| Scope cut: `confirm()` answered `true` | not supported (WebKit cannot); a flow needing it fails at its next `assert`                                                                 |
| Scope cut: OAuth popups                | not supported; `window.opener` flows fail                                                                                                   |
| Scope cut: non-cookie session state    | not persisted (D5)                                                                                                                          |
| Scope cut: concurrent Chrome sessions  | one at a time per process (D4)                                                                                                              |

### D11 — Where a browser step may read `$env` (founder ruling, 2026-10-09)

A `browser/run` step may read `$env` in exactly two fields, because every other field is echoed
where a reader sees it — the trace, an error message, an approver's confirmation — and masking by
value cannot catch a value a template helper transformed:

- **`fill.value`**, as `$env.NAME` or `{{totp $env.NAME}}`: typed without being recorded.
- **`goto.url`**, only for a variable the app declares `secret: false` (a base address that changes
  between environments), and never a one-time code. The schema lets the reference through
  (`envReadsWhereRecorded`, `steps.ts`); whether the variable is declared, and declared
  `secret: false`, is checked **at boot** against `app.env` (`browser-run-validation.ts`), because
  the address is shown in the trace and the run output.

A `$env` read anywhere else refuses the config. The AI half — `selfHeal` that only suggests
(Phase 2), the `browser/agent` operator and the `browser.use` agent tool (Phase 3) — is specified
in **DEC-467** (`docs/user-stories/decisions.md`); `browser/agent` reads secrets only through its
`credentials` map, never in `goal` or `startUrl`. Its submission gate is the network one of D3
item 10 (DEC-467 Amendment 1).

---

## Consequences

- **ADR-020**: every browser action is free; the browser is the operator's compute.
- **ADR-023**: an operator who never sets `BROWSER_*` pays nothing — nothing is spawned until a
  `browser/*` action runs, and no dependency is added. Chrome is shared with the renderer.
- **ADR-036**: the desktop app needs no new entitlement. A WebKit run from a hardened-runtime binary
  signed with `desktop/src-tauri/entitlements.plist` works (_measured_, ad-hoc signature). The
  notarized `.app` itself is _untested_.
- **ADR-040**: the renderer's launch helpers are shared — the WebView lifecycle is one module,
  `src/infrastructure/export/webview-lifecycle.ts`, that both adapters use. The WebRTC switches of
  D3 item 8 therefore reach the renderer's Chrome too.
- **Layout**: `browser` is an infrastructure area in `MEASURED_INFRA_AREAS` (`eslint/layout.ts`),
  moved there from `ADDED_INFRA_AREAS` by the change that created `src/infrastructure/browser/`.
- **CI**: `BROWSER_NO_SANDBOX: '1'` beside `RENDERER_NO_SANDBOX` in the E2E workflows, forwarded
  by `buildServerEnv`'s parent-env allowlist (`specs/fixtures/server.ts`).
- **Erasure (S5)**: run artifacts carry no uploader; the retention sweep
  (`BROWSER_ARTIFACT_RETENTION_DAYS`) is their control unless a run can be tied to a user.

## Alternatives rejected

1. **Playwright as the driver.** A Node-first runtime dependency with its own browser downloads, for
   gaps the spike did not find.
2. **WebKit on servers.** No interception and no navigation hook: it cannot be guarded.
3. **`Fetch` alone as the guard.** It misses WebSockets, service workers, popups and
   out-of-process frames (_measured_).
4. **`Network.setBlockedURLs` for WebSockets.** It did not stop one (_measured_).
5. **`--block-new-web-contents` for popups.** No effect on the headless Chrome Bun spawns
   (_measured_).
6. **A per-session browser context.** `Target.createBrowserContext` is refused from a view.
7. **`DOM.setFileInputFiles` for uploads.** Silently uploads an empty file through a remote sidecar.

---

## Evidence — Phase 0 spike of 2026-10-09

A `Bun.serve` fixture with three
listeners: **A** (`127.0.0.1`, the site), **B** (`localhost`, a cross-_site_ origin) and **C**
(`127.0.0.1`, an off-list host that counts every hit). A serves an SSO login with
`autocomplete=off` fields, an OIDC-style `form_post` callback that sets an HttpOnly cookie, a
dashboard behind a consent modal, a form (select, checkbox, file input, a field that appears after
800 ms), same-origin and cross-site iframes, alert/confirm, popups, a download, and probe pages that
try every route to C (image, XHR, beacon, iframe, WebSocket, service worker, redirect, `form_post`,
meta refresh, script navigation, popup). Allowed hosts were A and B.

Bun 1.4.2. Backends: **WebKit** (macOS 26.6.2, darwin-arm64); **Chrome for Testing 153** and
**`chrome-headless-shell` 153** (Playwright build 1243); **Google Chrome 154** (installed);
**Chromium / headless_shell build 1223** in `mcr.microsoft.com/playwright:v1.60.0-noble`
(linux-arm64); **`chromedp/headless-shell`** (Chrome 155) as a sidecar.

Commands: `bun spike.ts webkit`; `CHROME=<path> bun spike.ts chrome`;
`CDP_URL=ws://127.0.0.1:<port>/devtools/browser/<id> bun spike.ts connect` against a
`chrome-headless-shell --remote-debugging-port=0`; the same file compiled with
`bun build --compile --minify` and run as `./spike-bin webkit|chrome`; the linux-arm64 build run
with `docker exec`. Supplementary probes (`extra.ts`, `extra2.ts`, `oopif.ts`, `dlg.ts`, `dt.ts`,
`sidecar.ts`) isolate one question each.

### E1 — Results by backend

| #   | Test                                                            | WebKit (darwin-arm64)                            | Chrome spawn (darwin-arm64)                                                 | Chrome connect (local shell)       | linux-arm64 (shell, root, `--no-sandbox`) |
| --- | --------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------- | ---------------------------------- | ----------------------------------------- |
| 1   | SSO login: `autocomplete=off`, `form_post`, HttpOnly cookie     | **pass**                                         | **pass**                                                                    | **pass**                           | **pass**                                  |
| 2   | Consent modal: click behind it blocked; dismiss; trusted click  | **pass** (`isTrusted=true`)                      | **pass**                                                                    | **pass**                           | **pass**                                  |
| 3   | Export cookies incl. HttpOnly                                   | **no** — no API; `document.cookie`=`pref=1`      | **pass** — `Network.getAllCookies`, 2 cookies, 1–6 ms                       | **pass**                           | **pass**                                  |
| 4   | Clear jar, re-import, session restored                          | n/a                                              | **pass** — `Anonymous` → `Welcome alice`                                    | **pass**                           | **pass**                                  |
| 5   | Persistent `dataStore` directory across two processes           | **pass** (HttpOnly survived)                     | n/a (per-Chrome, not per-view)                                              | n/a                                | n/a                                       |
| 6   | Select + checkbox + delayed field + submit                      | **pass** → `REF-1`                               | **pass** → `REF-1`                                                          | **pass**                           | **pass**                                  |
| 7   | Upload, native click on `<input type=file>`                     | **no** — nothing opens, `files.length=0`         | not needed                                                                  | —                                  | —                                         |
| 8   | Upload via `DOM.setFileInputFiles` (local path)                 | n/a                                              | **pass** — server got `spike-upload.txt:12`, trusted `change`               | **pass**                           | **pass**                                  |
| 9   | Upload via `DataTransfer` (2 MiB)                               | **pass** — 191 ms, server got 2 097 152 B        | **pass** — 87 ms, 2 097 152 B                                               | —                                  | —                                         |
| 10  | Same-origin iframe: locate inside, trusted click + type         | **pass**                                         | **pass**                                                                    | **pass**                           | **pass**                                  |
| 11  | Cross-site iframe: blind coordinate click + type + Enter        | **pass**                                         | **pass**                                                                    | **pass**                           | **pass**                                  |
| 12  | Cross-site iframe: script into it (`Page.createIsolatedWorld`)  | n/a (no CDP)                                     | **no** on full Chrome (frame absent: out of process); **pass** on the shell | **pass** (shell)                   | **pass** (shell); **no** on full Chromium |
| 13  | Two views: cookie jars isolated                                 | **pass** (second view `Anonymous`)               | **no** — second view `Welcome alice`                                        | **no**                             | **no**                                    |
| 14  | `Target.createBrowserContext` from a view                       | n/a                                              | **no** — `Not allowed`                                                      | **no**                             | **no**                                    |
| 15  | `printToPDF` beside two sessions; 3rd view's other path ignored | n/a                                              | **pass** — `%PDF-`, first Chrome reused                                     | **pass**                           | **pass**                                  |
| 16  | `alert` / `confirm`                                             | auto: `alert` returns, `confirm=false`           | with a handler: both answered; **without one: wedged** (E4)                 | as spawn                           | as spawn                                  |
| 17  | `window.open` + `target=_blank`                                 | `window.open` → `null`, no request; link ignored | new targets open, `/popup` hit twice, outside the driven view               | as spawn, orphan targets persisted | as spawn                                  |
| 18  | `_self` rewrite keeps the flow in the driven view               | **pass**                                         | **pass**                                                                    | **pass**                           | **pass**                                  |
| 19  | Native download                                                 | **no** — view lands on `/download`, page dead    | **pass** with `Browser.setDownloadBehavior`                                 | **pass**                           | **pass**                                  |
| 20  | Download via in-page `fetch` → base64                           | **pass**                                         | **pass**                                                                    | **pass**                           | **pass**                                  |
| 21  | Locator script, per call / AX tree                              | 1.1–1.5 ms / no AX API                           | 0.4–2.9 ms / `getFullAXTree` 51 nodes in 8–9 ms                             | 0.4 ms / 3 ms                      | 2.0 ms / 10 ms                            |
| 22  | `type()` events                                                 | `beforeinput`, `input` trusted; no `keydown`     | same                                                                        | same                               | same                                      |
| 23  | `view.url` after a page with iframes                            | correct (`/form`)                                | **wrong** — `/frame` (last frame) while `location.href` is `/form`          | wrong                              | wrong                                     |

### E2 — Cold start and memory (first navigation; RSS of the Bun process tree, two views open)

| Backend                                      | First view  | Second view | RSS, two views                                              |
| -------------------------------------------- | ----------- | ----------- | ----------------------------------------------------------- |
| WebKit, darwin-arm64                         | 0.76–1.36 s | 0.18–0.33 s | 97 MiB own tree, plus ~0.1 GiB in shared WebKit XPC (noisy) |
| `chrome-headless-shell` 1243, darwin-arm64   | 0.55 s      | 0.07 s      | 364 MiB (7 processes)                                       |
| Chrome for Testing 1243, darwin-arm64        | 3.7–6.1 s   | 0.6–1.4 s   | 1.39 GiB (12 processes)                                     |
| Google Chrome 154 (installed), darwin-arm64  | 0.85 s      | 0.73 s      | 1.36 GiB (12 processes)                                     |
| headless_shell 1223, linux-arm64 (container) | 1.56 s      | 0.10 s      | 444 MiB (9 processes)                                       |
| Chromium 1223, linux-arm64 (container)       | 2.60 s      | 0.38 s      | 839 MiB (11 processes)                                      |
| Connect to a running shell                   | 0.07 s      | 0.06 s      | 26 MiB on Sovrium's side                                    |

`chrome-headless-shell` is the recommended server build, as for the renderer.

### E3 — The compiled binary

| Build (`bun build --compile --minify`)                                                     | Size    | Result                                                            |
| ------------------------------------------------------------------------------------------ | ------- | ----------------------------------------------------------------- |
| darwin-arm64                                                                               | 62.2 MB | WebKit and Chrome (shell): same results as E1                     |
| darwin-arm64, re-signed hardened runtime + `desktop/src-tauri/entitlements.plist` (ad hoc) | 61.9 MB | WebKit: login, `dataStore` persistence, form, upload all **pass** |
| linux-arm64                                                                                | 81.3 MB | Chrome spawn in the Playwright container: same results as E1      |
| linux-x64                                                                                  | 81.3 MB | builds; **NOT RUN**                                               |
| windows-x64                                                                                | 86.1 MB | builds; **NOT RUN**                                               |

### E4 — Failure modes observed

- **Unanswered dialog (Chrome)**: `click('#alertb')` and the next `evaluate('1+1')` both still
  pending after 5 s; a late `Page.handleJavaScriptDialog` resolves, but the pending `evaluate` keeps
  its slot (`an evaluate() is already pending`).
- **Concurrent `cdp()`**: `Invalid state: a cdp() is already pending`, thrown synchronously inside
  a `Fetch.requestPaused` listener, which left the request paused.
- **Linux sandbox**: as the unprivileged `pwuser` in the container, Chrome logged
  `FATAL … No usable sandbox!`, the view failed with `Chrome process closed the pipe`, and every
  later view in the process with `Failed to spawn Chrome`.
- **Remote sidecar upload**: `DOM.setFileInputFiles` with a path that exists only on Sovrium's
  side resolved; the page saw `only-on-sovrium-side.txt:0` — a zero-byte file. `DataTransfer` in the
  same page gave `dt.txt:5`.

### E5 — The host allowlist, request by request

Off-list hits on C, per probe page:

| Probe                                                            | WebKit        | Chrome, `Fetch` request stage only   | + document CSP (`continueResponse`) | + document CSP (`fulfillRequest`) incl. `sandbox`                |
| ---------------------------------------------------------------- | ------------- | ------------------------------------ | ----------------------------------- | ---------------------------------------------------------------- |
| image, XHR, beacon, iframe                                       | 4 hits        | 0                                    | 0                                   | 0                                                                |
| WebSocket                                                        | 1             | **1**                                | **1** (socket opened)               | 0 (`securitypolicyviolation: connect-src`)                       |
| `Network.setBlockedURLs` on the WS host                          | —             | **1**                                | —                                   | —                                                                |
| service worker (install `fetch`)                                 | 1             | **1**                                | **1**                               | 0 (registration refused by CSP)                                  |
| 302 redirect, `form_post`, meta refresh, script navigation       | 4             | 0                                    | 0                                   | 0                                                                |
| popup with a user gesture                                        | 0 (no window) | **1**                                | **1**                               | 0                                                                |
| popup without a gesture                                          | 0             | 0 on full Chrome, **1** on the shell | —                                   | 0                                                                |
| frame on an **allowed** cross-site host fetching C (full Chrome) | —             | **3** (image, XHR, WS)               | —                                   | 0 — the frame itself is failed by the cross-origin subframe rule |

With site isolation off (`--disable-site-isolation-trials --disable-features=IsolateOrigins,site-per-process`)
the cross-site frame's image and XHR became visible to `Fetch` and only its WebSocket leaked: that
is the route if cross-origin frames are ever supported. `--block-new-web-contents` changed nothing.
Without the subframe rule, a fulfilled parent's cross-site frame never loaded at all (its request
was paused twice and the second pause never reached the queue's answer): a wedge the rule also
removes. The login flow passed under the full guard, and the WebSocket, service-worker and popup
rows gave the same zeros on linux-arm64 Chromium 1223.

### The platforms measured

Phase 0 measured on macOS and linux-arm64. A platform is supported by an end-to-end run made on it,
never by a build of its binary.

### Superseded by the implementation (note of 2026-10-10)

The tables above are the Phase 0 record and are not rewritten. Two readings of them changed:

- **E5, the allowed hosts.** The fixture's allowed hosts A (`127.0.0.1`) and B (`localhost`) are
  both private-network addresses. Under the guard as built (D3 items 1 and 9) they are refused,
  and dropped from `connect-src`, unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND` is set; the E5 zeros
  reproduce against the shipped guard only with that flag on.
- **WebRTC** was not probed in Phase 0. Its measurement (four ICE candidates without the switches,
  none with them, on full Chrome and on the headless shell) was taken during implementation and is
  recorded in D3 item 8 and in the comment on `chromeArgv`.
