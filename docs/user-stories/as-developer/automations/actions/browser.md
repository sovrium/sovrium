# Action Type: Browser

> **Feature Area**: Automations - Browser Actions
> **Schema**: `src/domain/models/app/automations/actions/browser/index.ts`
> **Decisions**: DEC-445 (the family: shape, safety contract, what is refused); backends, sandbox, host guard, refusal codes and scope cuts in ADR-043.

## Overview

The `browser` family drives a real browser for a website or a service that has **no API**: sign in to a supplier portal, fill and submit a form on an online platform, read a status or a confirmation number back. It is the configuration-as-code replacement for the "someone logs in every month and types the same thing" chore, and for the robotic-process-automation tools that do it from a recorder.

`browser/run` plays a **fixed list of steps**, in order, in one browser session. Nothing is decided by a model in this operator: the same config does the same thing every time, and a site that changes makes the run fail loudly at the step that no longer matches, with a screenshot. (`browser/agent` lets an agent drive towards a goal, see [browser/agent.md](browser/agent.md); an option lets a model _suggest_ a fixed locator after a miss, written to the run output only, see [browser/self-heal.md](browser/self-heal.md) — nothing ever rewrites the config.)

```yaml
automations:
  - name: submit-monthly-declaration
    trigger:
      type: webhook
      method: POST
    actions:
      - name: submitDeclaration
        type: browser
        operator: run
        props:
          allowedHosts: [portal.example.com, login.example.com]
          session: portal-admin
          idempotencyKey: 'declaration-{{trigger.data.period}}'
          steps:
            - { do: goto, url: 'https://portal.example.com/login' }
            - { do: fill, target: { label: Email }, value: $env.PORTAL_EMAIL, optional: true }
            - { do: fill, target: { label: Password }, value: $env.PORTAL_PASSWORD, optional: true }
            - {
                do: fill,
                target: { label: One-time code },
                value: '{{totp $env.PORTAL_TOTP_SECRET}}',
                optional: true,
              }
            - { do: click, target: { role: button, name: Sign in }, optional: true }
            - { do: dismiss, target: { role: button, name: Accept all } }
            - { do: goto, url: 'https://portal.example.com/declarations/new' }
            - { do: select, target: { label: Period }, option: '{{trigger.data.period}}' }
            - { do: check, target: { label: I certify this declaration is accurate } }
            - do: click
              target: { role: button, name: Submit declaration }
              irreversible: true
              confirm: { message: 'Submit the declaration for {{trigger.data.period}}?' }
            - { do: assert, url: /confirmation }
            - { do: extract, target: { testId: reference }, as: reference, pattern: 'REF-\d+' }
```

### Steps

Every step is `{ do: <verb>, … }`, plus three fields any step takes: `label` (a name shown in the trace and in errors instead of the step's position), `optional` (skip the step instead of failing when its element does not appear in time) and `timeoutMs`.

| `do`         | Takes                                                                 | Does                                                                                                                    |
| ------------ | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `goto`       | `url`                                                                 | Opens a page and waits for it to load                                                                                   |
| `fill`       | `target`, `value`, `sensitive?`                                       | Clicks into the field, clears it, and inserts the value (no key events: a field that only reacts to keys needs `press`) |
| `click`      | `target`, `irreversible?`, `confirm?`                                 | Clicks the element where it is drawn                                                                                    |
| `select`     | `target`, `option`                                                    | Chooses an option of a drop-down list, by its visible text or else its value                                            |
| `check`      | `target`, `checked?` (default true)                                   | Leaves a checkbox, switch or radio button in that state; one already in it is left alone                                |
| `upload`     | `target`, `files` (1–10 file references, 10 MiB in all)               | Attaches files to a file field, the same way on every browser                                                           |
| `press`      | `key`, `target?`                                                      | Presses a key or a combination (`Enter`, `Tab`, `Control+A`)                                                            |
| `waitFor`    | `target` and `state?` (`visible` / `hidden`), or `url`                | Waits for an element to show or go away, or for the address to contain some text                                        |
| `assert`     | `target` and `text?`, or `url`                                        | Fails the run unless the element is there (with that text), or the address contains that text                           |
| `extract`    | `target`, `as`, `attribute?`, `pattern?`, `all?`, `fields?`, `limit?` | Reads text (or an attribute) into the step output under `as`; with `all`, every match as a list; with `fields`, objects |
| `screenshot` | `name?`, `fullPage?`                                                  | Stores a picture of the page with the run's artifacts                                                                   |
| `dismiss`    | `target`                                                              | Clicks the element if it appears in time (a cookie-consent button) and carries on either way                            |

There is no "run JavaScript in the page" verb: a step that needs one is a site that needs an API, or a `code` action.

### Locators

A `target` names its element the way a person would see it, with **exactly one** of:

| Key               | Finds                                                                                          |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| `role` (+ `name`) | An element by its accessible role (`button`, `link`, `textbox`, `checkbox`, `row`, …) and name |
| `label`           | A form field by the text of its label — the usual way to reach a field                         |
| `text`            | An element by the visible text it contains                                                     |
| `placeholder`     | A field by its placeholder, for a field with no label                                          |
| `testId`          | An element by its `data-testid` attribute                                                      |
| `selector`        | An element by CSS selector — the last resort, the first thing a redesign of the site breaks    |

`exact: true` makes the text match exact and case-sensitive; `nth` picks one match (from 0) when several match. **A locator that matches more than one element without `nth` fails the step** rather than guessing. Elements inside a same-origin frame are found like any other; an element inside a frame from another origin is refused (`frame_cross_origin`), because such a frame cannot be held to `allowedHosts`. An element inside a component's open shadow root is found only when nothing outside components matches the locator; the count of matches and `nth` then apply to the elements inside components (RUN-029). So a locator that works on a page keeps matching the same element when the page also uses components, and a field drawn only by a component is still reached. An element inside a closed shadow root is never found.

### Values and secrets

Every value is a template, rendered **when its step is reached**, so it can read the trigger and earlier steps (`'{{steps.fetchInvoice.data.amount}}'`). The run's own template pass leaves `steps` alone.

- `$env.NAME` is typed into the page and never recorded: not in the run's stored input, not in the trace, not in an error message, and the field is masked in screenshots — its box is painted over with a solid block.
- `{{totp $env.NAME}}` types the current six-digit one-time code (RFC 6238: HMAC-SHA-1, 30-second period) computed from the base32 secret held in that environment variable — the code an authenticator app would show. It is treated like any `$env` value.
- Any other value is recorded in the trace, unless the step sets `sensitive: true`.
- A cover follows the value, not only the field it was typed into. Until the page is left (and, when one of the run's own gestures opened the next page, until that page is left too), a picture covers every field and every text of the page that holds a `$env` or `sensitive: true` value typed on it, so a field the page redraws after the fill, or the value shown again as text, stays covered. When the covers cannot be drawn, or the page changes twice while it is pictured, a `screenshot` step fails, and the run with it (an `optional` one is skipped); a picture the engine takes on its own (on a failure, after each step, for an approval) is left out and the run goes on as it would have.
- Run history holds no value typed as a secret. The step's `url` and error, and each trace entry's `url`, read `***` wherever they show a value typed on that page from `$env` or marked `sensitive: true`, found as the covers find it, however short (RUN-030). A value the page carried into the address of the page a step's own gesture opened is hidden there too. An `extract` returns what the page shows, unhidden: it is the author's own read, so do not extract an element that repeats a secret.
- After typing, a `fill` checks on the engine's side that the field kept the value; the typed text is never handed to the page for that check. When the page no longer answers as the document the value was typed into (it moved on, as a code field that sends itself on its last character does), the check is not made and the fill completes.
- `$env` is read only by a `fill` step's `value` (the one field never recorded) and, for a variable the app declares `secret: false`, by a `goto` step's `url` — a base address that changes between environments. Anywhere else, and in a `goto` address for a secret or undeclared variable, the app refuses to start. The `goto` rule is checked at start-up, not by the schema, because the schema cannot see the `env` declarations.

### Output

`{ url, extracted: { <as>: … }, reference?, skipped?, screenshots: [{ key, bucket }], trace: [{ step, label?, do, status, ms, url }] }`. `reference` is the value of the first `extract` after the irreversible click; `skipped: 'already-submitted'` marks a run whose `idempotencyKey` had already gone through: the whole browser run is skipped, no page is opened. Each dialog the page opened, and how it was answered, is a trace entry of its own.

### What the page may do

- **Hosts.** Every request the page makes is decided by Sovrium: a request to a host not in `allowedHosts` is blocked — images, scripts, `fetch` and XHR, beacons, redirects, form posts, meta refreshes, script navigations, WebSockets and service workers alike. A listed host still has to pass the guard every outbound call passes: a private-network address is refused unless the operator allows private outbound calls. A page cannot open a WebRTC connection at all, from its own script or from any frame it creates: such a connection reaches a relay server the page names directly, outside every request the browser lets Sovrium decide.
- **Frames.** A frame from the page's own origin works like the page. A frame from another origin is refused — it does not load, and a step that targets an element inside it fails with `frame_cross_origin`.
- **Pop-ups never open.** A link with `target="_blank"` is followed in the same browser; a script that opens a window gets nothing. A sign-in that only works in a pop-up (`window.opener`) is not supported.
- **Dialogs are answered for you, always the same way**: an `alert` is accepted, a `confirm` is answered **no**, a `prompt` is answered empty, a "leave this page?" is accepted. A flow that needs a `confirm` answered yes fails at its next `assert`.
- **Downloads are not followed.** A click that leads to a file rather than a page fails with `navigation_not_document`.
- **Uploads** go through the page itself, the same way on every browser, up to **10 MiB** per step; more fails with `upload_too_large` and nothing is attached.

### Sessions

A named `session` keeps the site's **cookies** — the ones scripts cannot read included — and nothing else: a site that keeps its sign-in in the page's local storage signs in again on every run. Each run starts from an empty browser and leaves one behind, so two runs never see each other's cookies unless they name the same session.

In an app serving several organisations (`auth.organizations`), the name is the app's and the session is the organisation's: each keeps its own under the same name, and the operator's own work keeps another: an automation declaring `organizations: all`, a run staff start while working in none, a schedule, a call proving the secret of its webhook. Any other run of no organisation keeps none. A test from the shell finds the session a run its trigger starts would find (DEC-2096).

Where the cookies are kept depends on the browser. With Chrome — every server — they are sealed with the app's encryption key and stored by the app. With the desktop app's built-in browser on macOS, they stay in that browser's own data directory, readable only by the user's account. In both cases no cookie value can be read from the app's database.

### Where it runs

Whether a browser is available is the **operator's** decision, through environment variables, never the config's — so one config validates and deploys the same everywhere:

| Variable                                  | Meaning                                                                                               |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `BROWSER_PROVIDER`                        | `webview` or `off`. **Off on a server unless set**; on in the desktop app                             |
| `BROWSER_BACKEND`                         | `auto`, `chrome` or `webkit`                                                                          |
| `BROWSER_CHROME_PATH` / `BROWSER_CDP_URL` | A local Chrome, Chromium or Edge, or a running headless browser — one or the other                    |
| `BROWSER_STEP_TIMEOUT_MS`                 | Default step wait (15 000)                                                                            |
| `BROWSER_RUN_TIMEOUT_MS`                  | Default whole-run limit (300 000)                                                                     |
| `BROWSER_CONCURRENCY`                     | Browser runs in flight per process; the rest queue. **1, and only 1, with Chrome**                    |
| `BROWSER_HOLD_MAX_MS`                     | Longest a browser is held open on a filled form waiting for a `confirm` answer (600 000 — 10 minutes) |
| `BROWSER_ARTIFACT_RETENTION_DAYS`         | Days screenshots are kept (30)                                                                        |
| `BROWSER_NO_SANDBOX`                      | Start Chrome without its sandbox, for a host that cannot give it one                                  |

Which browser `auto` picks:

| Where the app runs   | `auto`                                                     | `webkit`                    |
| -------------------- | ---------------------------------------------------------- | --------------------------- |
| A server, CI, Docker | Chrome (a local one, or `BROWSER_CDP_URL`)                 | refused when the app starts |
| Desktop app, macOS   | an installed Chrome or Edge; otherwise the built-in WebKit | allowed                     |
| Desktop app, Windows | the installed Chrome or Edge                               | refused                     |
| Desktop app, Linux   | Chrome                                                     | refused                     |

The built-in WebKit browser cannot check what a page loads in the background. It checks every address the run **goes to**, then the address each step **ends on**: that address is the browser's own, never what the page says of itself, and a step whose address cannot be established fails with `host_not_allowed` rather than keep the last one known. An optional step that is skipped is held to the same check. Each step also asks where the page is before it acts, or right after it read, and a click held for approval asks again when it is released. A request that passes through another host and comes back within one step, such as a form answered by a redirect, is not seen; Chrome decides every request before it leaves. This narrower guard is why it is offered only in the desktop app, where the browser acts for the user on the user's own machine, and why `auto` prefers Chrome there too.

The browser shares Chrome with HTML document rendering: one Chrome per process. So the app refuses to start when the two are pointed at different browsers (`BROWSER_CHROME_PATH` and `RENDERER_CHROME_PATH`, `BROWSER_CDP_URL` and `RENDERER_CDP_URL`), when one has the sandbox and the other not, when a path and a remote browser are both given, or when `BROWSER_CONCURRENCY` is above 1 with Chrome.

**Refusals**, each naming what to change:

| Code                      | When                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `browser_unavailable`     | the browser is off, or no browser was found                                                                   |
| `browser_backend_refused` | WebKit asked for outside the desktop app on macOS                                                             |
| `browser_config_conflict` | one of the start-up conflicts above                                                                           |
| `browser_launch_failed`   | the browser closed as it started (usually the sandbox, with the hint)                                         |
| `host_not_allowed`        | an address the run goes to, or ends on, is not in `allowedHosts`, or the one it ends on cannot be established |
| `frame_cross_origin`      | a step targets an element inside a frame from another origin                                                  |
| `navigation_not_document` | a click led to a download or another non-page response                                                        |
| `upload_too_large`        | an `upload` step above 10 MiB                                                                                 |

### What it will never do

Solve a CAPTCHA, disguise itself from a site's bot detection, rotate through proxies, or record a session into config. A site that puts a CAPTCHA in front of its form fails the run at that step; that site wants a person, or an agreement for an API. Driving a third-party site is the operator's responsibility under that site's terms.

### What the end-to-end specs cover

The specs below run on a server, with Chrome, against a test site the suite serves itself. The rules on where a step acts and ends on the macOS built-in WebKit browser (`APP-AUTOMATION-ACTION-BROWSER-SAFETY-022` to `-024`) have specs that run on a Mac only. A remote browser, Chrome with its sandbox on and the desktop app on Windows need a machine set up for them, so no spec here claims them.

---

## US-AUTOMATIONS-ACTIONS-BROWSER-001: Run

**As a** developer,
**I want to** describe, in config, the steps a person takes on a website that has no API,
**so that** an automation fills the form, clicks through, and reads the result back the same way every time.

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Status |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-BROWSER-RUN-001          | `goto`, `fill`, `select`, `check` and `click` fill and submit a form in the declared order, and the site receives exactly the values given                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-002          | Each way of finding an element (`role` with `name`, `label`, `text`, `placeholder`, `testId`, `selector`) reaches the intended element                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-003          | A locator matching several elements fails the step naming how many matched, unless `nth` picks one                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-004          | A field that appears after a delay is waited for, within the step timeout                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-005          | An element that never appears fails the step naming its label and the locator, and no later step runs                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-006          | An `optional` step whose element never appears is skipped and the run carries on                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-007          | `dismiss` closes an overlay that appears, and does nothing when it does not                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-008          | `extract` stores an element's text under its `as` name, and `pattern` keeps only the matching part                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-009          | `extract` with `all` and `fields` returns one object per matching row, at most `limit` of them, and says when more were left out                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-010          | `assert` fails the run when the expected text or address is not there, so the run never reports success for a form the site did not accept                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-011          | `upload` attaches a file produced by an earlier step, and the site receives the same bytes                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-012          | An `upload` above 10 MiB fails with `upload_too_large`, and the site receives no file                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-013          | `press` sends a key to the element it names, and `Enter` submits a search form                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-014          | A step value reads the trigger and earlier steps, rendered when the step is reached                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-015          | An element inside a frame from the page's own origin is found, filled and clicked like any other                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-016          | A link that opens in a new window is followed in the same browser, and the run carries on there                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-017          | An `alert` is accepted and a `confirm` is answered no, each recorded in the trace                                                                                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-018          | A click that leads to a download fails with `navigation_not_document`                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-019          | A config with two ways of finding one element, or `confirm` on a click not marked `irreversible`, fails validation naming the step                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-020          | A `goto` to a written-out address whose host is not in `allowedHosts` fails validation when the app starts, naming the host                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-021          | A run that exceeds its time limit closes the browser and fails the step naming the limit                                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-022          | `fill` sets a time, date, date-and-time, month or week field to the value given, and the site receives it                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-023          | A `fill` whose field does not end up holding the value given fails the step, names the step, never repeats the value, and no later step runs                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-024          | The `key` of a `press` step reads the trigger like every other value, rendered when the step is reached                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-025          | A browser run inside a `path` branch fills its values from the trigger and the environment, as at the top level                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-026          | A browser run inside a `loop` fills its values from the item it runs for, once per item                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-027          | A browser run in an action template is held to the same start-up checks as one in an automation: a `goto` leaving `allowedHosts` or reading a secret variable is refused, written in the template or passed to it by the automation that uses it                                                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-028          | A `fill` checks on the engine's side that its field kept the value, never handing the typed text to the page; a page that no longer answers as the document typed into is not checked, and the fill completes                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-029          | A locator finds an element inside a component only when nothing outside components matches it: a `selector` or an `nth` that names a field outside components keeps naming it on a page with components, and a field drawn only by a component is still filled                                                                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-030          | A failed `assert` that quotes an element showing a value typed as a secret records `***` in the run, for a code shorter than six characters and for a number shown without its spaces                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-031          | An `upload` a script asks for, straight or inside a loop or a branch it builds, attaches a file its run produced (`{ step }`) and refuses a key, `{ key, bucket }`, `{ asset }`, `{ record }` or `{ url }` before the page receives it. Only the author's code asks for such an upload; what an outsider brings is the value it passes on. An `upload` written in the configuration attaches the bucket file, the record's file, the address or the asset it names, in a loop and in a named action a script calls as well | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-REGRESSION   | A developer fills a multi-field form on a site, submits it, and reads the confirmation number back into the run                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-RUN-REGRESSION-2 | A developer books a slot with date and time fields, presses keys the trigger names, and runs the same browser steps inside a branch and a loop                                                                                                                                                                                                                                                                                                                                                                             | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/browser/run.ts`, `steps.ts`, `step-locator.ts`
- **E2E Spec**: `specs/automations/actions/browser/run.spec.ts`
- **Test site**: `specs/fixtures/browser-site.ts`

---

## US-AUTOMATIONS-ACTIONS-BROWSER-002: Session

**As a** developer,
**I want to** sign in to a site with credentials kept in the environment, including a one-time code, and keep that sign-in between runs,
**so that** an automation reaches the pages behind a login without anyone typing a password, and without signing in from scratch every time.

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                                                                                                                                                                                    | Status |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-001        | A sign-in typed from `$env` values succeeds, and the values appear nowhere in the run's stored input, its trace, its output, its errors or the server log                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-002        | `{{totp $env.NAME}}` types the current six-digit one-time code for the secret in that variable, and the site accepts it                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-003        | A sign-in that passes through an identity provider on another listed host, and posts back to the site, comes back signed in                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-004        | With `session`, a second run starts signed in: its optional sign-in steps are skipped and the site sees no new sign-in                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-005        | When the stored session has expired, the optional sign-in steps run again and the renewed session is saved                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-006        | No cookie value of the site can be read from the app's database                                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-007        | A run that fails does not overwrite the stored session                                                                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-008        | A run without `session` starts signed out, even right after a signed-in run                                                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-009        | A `$env` value read anywhere but the `value` of a `fill` step or the `url` of a `goto` step fails validation when the app starts, naming the step and the field                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-010        | A `goto` step opens an address read from a `$env` variable the app declares `secret: false`, and the run shows that address unmasked                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-011        | A `goto` step whose `url` reads a secret or undeclared `$env` variable fails validation when the app starts, naming the automation, the step and the variable                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-012        | A secret value the site carries into the page address is masked in the address and the trace, in the answer to the member who started the run and in the stored run, written as typed or percent-encoded                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-013        | In an app serving several organisations, a named session is kept for each of them: a run of one starts signed out after a run of another, and finds its own the next time. An automation serving them all keeps one of its own                                                                               | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-014        | In an app serving several organisations, a run started by a person working in no organisation starts signed out and keeps no session, and the one of the automations serving them all stays as it was                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-015        | In an app serving several organisations, a scheduled run shares the session of the automations serving them all, while a person working in no organisation still starts signed out                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-016        | In an app serving several organisations, a run started by a call proving the secret of its webhook shares the session of the automations serving them all, while one started by a call that proves nothing starts signed out and keeps none                                                                  | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-017        | In an app serving several organisations, `sovrium automations test` naming neither an organisation nor an account finds the session a run its trigger starts would find: the one of the automations serving them all for a schedule and a webhook asking for a secret, none for a webhook asking for nothing | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SESSION-REGRESSION | A developer signs in to a site with a password and a one-time code once, and the next run reaches the dashboard without signing in                                                                                                                                                                           | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/browser/run.ts` (`session`), `steps.ts` (`fill.value`, `optional`)
- **E2E Spec**: `specs/automations/actions/browser/session.spec.ts`
- **One-time codes**: the `totp` template helper (RFC 6238, HMAC-SHA-1, 30 s, 6 digits, base32 secret); unit-tested against the RFC's published vectors

---

## US-AUTOMATIONS-ACTIONS-BROWSER-003: Safety

**As a** developer,
**I want to** limit where the browser may go and make every submission happen at most once, with a person's approval when I ask for it,
**so that** an automation can file a declaration or place an order without ever doing it twice, doing it unseen, or reaching a site I did not list.

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                                                                                                                                                      | Status |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-001          | Images, `fetch` calls and beacons a page sends to a host not in `allowedHosts` never arrive, while the same page's requests to its own host do                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-002          | A redirect, a form post, a meta refresh or a script navigation towards a host not in `allowedHosts` never arrives, and the run never ends on that host                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-003          | A WebSocket or a service worker a page opens towards a host not in `allowedHosts` never reaches it                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-004          | A window a page opens after a click never opens, and the host it pointed at receives nothing                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-005          | A frame from another origin does not load, nothing it would fetch arrives, and a step targeting an element inside it fails with `frame_cross_origin`                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-006          | A templated address that resolves to a host not in `allowedHosts` fails the step with `host_not_allowed` before the browser goes there                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-007          | An address on a private network is refused unless the operator allows private outbound calls                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-008          | A failure at or after an irreversible click is never retried, by the step's retry or the automation's, and the site receives one submission                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-009          | A second run with an `idempotencyKey` that already went through skips the whole browser run, opening no page, and returns the reference stored the first time                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-010          | A run stopped after its irreversible click without confirming it leaves its key with an unknown outcome, and the next run with that key reports it and submits nothing                                                                         | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-011          | `confirm` pauses the run with a screenshot of the filled form; once approved, the same browser clicks and the site receives one submission                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-012          | A rejected `confirm` submits nothing and ends the run                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-013          | A `confirm` nobody answers within its time limit abandons the run, closes the browser and submits nothing                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-014          | A `confirm` time limit longer than the operator's hold limit fails validation when the app starts                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-015          | A page cannot open a WebRTC connection, from its own script or from a frame it creates, and no byte reaches a server the page names                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-016          | An irreversible click whose element is never found leaves its `idempotencyKey` free, and the next run with that key submits                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-017          | An address whose host name resolves to a private network is refused like a private address, before the browser opens it                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-018          | A WebSocket a page opens to an allowed host whose name resolves to a private network never reaches it, while a socket to the page's own host does                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-019          | A rejected confirm on a `minimal` trigger ends the run with its row alone                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-020          | A confirm nobody answers on a `minimal` trigger abandons the run with its row alone                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-021          | A run cancelled while it waits on a confirm stays cancelled once the confirm time limit passes, and submits nothing                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-022          | On the desktop app's built-in browser, a step that ends outside `allowedHosts`, or whose address cannot be established, fails the run with `host_not_allowed`, an optional step included, and nothing is typed there                           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-023          | On the desktop app's built-in browser, a click, a check or a dismiss is made only while the page is on a host in `allowedHosts`, even when the page is back on the list before the step ends; elsewhere the step fails with `host_not_allowed` | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-024          | On the desktop app's built-in browser, a click held for approval is checked against `allowedHosts` again when it is released: on a page that moved off the list meanwhile it is not made, and the run fails with `host_not_allowed`            | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-025          | A page that names addresses for the browser to load ahead of a visit reaches the hosts in `allowedHosts` only: any other receives no request and no connection                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-026          | A page the browser loaded ahead of a visit is held, once opened, like any other: it opens no socket to an unlisted host and starts no worker                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-027          | An address named ahead of a visit on a listed host of a private network receives nothing unless the operator allows that host                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-028          | With an outbound proxy set, the pages and the sockets of a browser run go through it, with its login                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-029          | In a run started by received mail, a script opens no page, by `browser.run` or `browser.agent`, while a browser step of the automation runs, and the same script started by a webhook opens the page                                           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-REGRESSION   | A developer submits a form once behind an approval, and a replay of the same run submits nothing                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-SAFETY-REGRESSION-2 | A developer whose first submit never found its button submits once the form is back, under the same idempotency key                                                                                                                            | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/browser/run.ts` (`allowedHosts`, `idempotencyKey`), `steps.ts` (`click.irreversible`, `click.confirm`)
- **E2E Spec**: `specs/automations/actions/browser/safety.spec.ts`
- **Where each step ends, on every platform**: `src/application/use-cases/automations/action-handlers/browser/steps.test.ts` holds the rule of `APP-AUTOMATION-ACTION-BROWSER-SAFETY-022` without a browser: "fails a step whose address cannot be established", "fails a skipped optional step that ended off the list"
- **Where each step acts and reads, on every platform**: unit cases beside `src/infrastructure/browser/` hold what no page can show on demand. A step that reads (extract, wait, assert, a picture, finding an element by its words) asks where the page is right after it read, and what it read elsewhere never becomes an output. Typing, choosing and attaching ask in the same instant as the gesture.
- **Approval**: the same pause and resume as [approval.md](approval.md); a `confirm` is answered on the same approval road

---

## US-AUTOMATIONS-ACTIONS-BROWSER-004: Artifacts

**As a** developer,
**I want to** see what the browser saw when a run fails, without the evidence leaking a password or piling up forever,
**so that** I can fix a broken step from a screenshot and a trace, and the operator keeps control of what is stored.

### Configuration

```yaml
automations:
  - name: check-supplier-status
    trigger:
      type: webhook
      method: POST
    actions:
      - name: readStatus
        type: browser
        operator: run
        props:
          allowedHosts: [supplier.example.com]
          timeouts: { stepMs: 20000, runMs: 120000 }
          artifacts: { bucket: evidence, screenshots: failure }
          steps:
            - { do: goto, url: 'https://supplier.example.com/orders/{{trigger.data.order}}' }
            - { do: extract, target: { testId: order-status }, as: status }
```

### Acceptance Criteria

| Spec ID                                             | Criterion                                                                                                                                                                                                                              | Status |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-001          | A failed run stores a screenshot of the page in the system bucket, and the step error names the file                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-002          | `screenshots: steps` stores one picture per step, `off` stores none, and a `screenshot` step always stores its own                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-003          | `artifacts.bucket` writes the screenshots to that declared bucket                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-004          | The run trace lists every step with its status, duration and address, and shows `***` for a value from `$env` or marked sensitive                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-005          | A field holding a sensitive value is painted over in screenshots, while a field holding an ordinary value shows its text                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-006          | Screenshots older than the retention period are deleted by the retention sweep, and newer ones are kept                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-REGRESSION   | A developer reads why a run failed from its trace and its failure screenshot, with no secret in either                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-007          | A run someone started by hand owns the screenshots its browser step stored, so a later step of the same run may move, replace or delete them; a later run may not                                                                      | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-REGRESSION-2 | A member photographs a page by hand and tidies the picture in the same run                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-008          | In a run nobody started, a screenshot of a page the app itself serves is not attached to a record; a screenshot of a page of another site is                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-009          | In a run nobody started, a screenshot taken after a confirmation by a step that uploaded a file stored before the run is not attached; one from a step that uploaded a file the run wrote is                                           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-010          | In a run nobody started, a screenshot taken by a browser step allowed to open the app's own address is not attached, even of a page of another site; one by a step allowed only that site is                                           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-011          | A sensitive value stays painted over in screenshots when the page redraws its field after the fill, or shows the value again as text, while an ordinary value shows its text                                                           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-012          | A sensitive value stays painted over in screenshots when the page shows it split across several elements or without its spaces; its last four digits shown alone stay visible                                                          | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-013          | A sensitive value stays painted over in screenshots when the page spreads it over several fields of one group, each holding a part, while an ordinary value shows its text                                                             | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-014          | A secret from `$env` typed inside a longer value stays painted over in screenshots when the page shows the secret alone, while an ordinary value shows its text                                                                        | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-015          | A sensitive value spread over several fields that each sit in an element of their own stays painted over in screenshots, while the next field shows its text                                                                           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-016          | A full-page screenshot of a page scrolled down to a sensitive field covers the field where the page draws it, while an ordinary value shows its text                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-017          | A sensitive value spread over several fields that each sit inside an open component of their own stays painted over in screenshots, while the next field shows its text                                                                | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-018          | A sensitive value spread over fields that belong to their form by its form attribute, sitting outside it, stays painted over in screenshots, while the other fields show their text                                                    | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-ARTIFACT-019          | A screenshot kept in the system bucket is downloaded by whoever reads its run; anyone else signed in gets the answer of a file the bucket does not hold. A screenshot kept in `artifacts.bucket` follows that bucket’s own permissions | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/browser/run.ts` (`artifacts`), `steps.ts` (`screenshot`, `fill.sensitive`)
- **E2E Spec**: `specs/automations/actions/browser/artifacts.spec.ts`

---

## US-AUTOMATIONS-ACTIONS-BROWSER-005: Availability

**As a** server operator,
**I want to** decide whether this machine runs a browser at all, which one, and how many at once,
**so that** a server never starts a browser I did not ask for, a misconfiguration is refused when the app starts rather than at the first run, and a config that uses a browser still validates everywhere.

### Acceptance Criteria

| Spec ID                                               | Criterion                                                                                                                              | Status |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-001        | With no browser variable set, the app starts and validates; a browser step fails with `browser_unavailable` naming `BROWSER_PROVIDER`  | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-002        | `BROWSER_PROVIDER=off` refuses every browser step the same way, and the site receives no request                                       | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-003        | A local browser path and a remote browser address set together refuse to start with `browser_config_conflict`, naming both variables   | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-004        | A browser path different from the document renderer's refuses to start with `browser_config_conflict`, naming both variables           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-005        | A remote browser address different from the document renderer's refuses to start with `browser_config_conflict`, naming both variables | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-006        | The browser without its sandbox while the document renderer keeps it, or the reverse, refuses to start with `browser_config_conflict`  | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-007        | `BROWSER_CONCURRENCY` above 1 with Chrome refuses to start with `browser_config_conflict`                                              | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-008        | Asking for the WebKit browser on a server refuses to start with `browser_backend_refused`, naming `BROWSER_BACKEND`                    | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-009        | A browser that closes as it starts fails the step with `browser_launch_failed` and a hint about the sandbox                            | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-010        | A second browser run waits for the first to finish, and both complete                                                                  | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-011        | An HTML document renders while a browser run is open in the same process, and both succeed                                             | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AVAILABILITY-REGRESSION | An operator turns the browser on, runs an automation that uses it, and finds a misconfiguration refused when the app starts            | ✅     |

### Implementation References

- **Schema**: none in the config — the variables are `BROWSER_*` (ADR-043), in `src/domain/models/process-env/browser.ts`
- **E2E Spec**: `specs/automations/actions/browser/availability.spec.ts`

---

## Inspiration

- **Playwright and Testing Library locators** — finding elements by role, label and text before CSS, and refusing an ambiguous match: the locator set and the "`nth` or fail" rule.
- **UiPath, Power Automate Desktop, Automation Anywhere** — the RPA tools that already do this job, behind a recorder and a licence per robot. Sovrium keeps the job and drops the recorder: the steps are config, reviewed like code.
- **n8n and Make browser nodes, Browserless and Steel** — a browser as a remote service reached over CDP: kept as an option (`BROWSER_CDP_URL`), never required.
- **Stripe and payment APIs' idempotency keys** — the at-most-once contract on the irreversible click.

## Related stories, and what is not supported

- **Self-healing that suggests**: [browser/self-heal.md](browser/self-heal.md).
- **`browser/agent`** and the `browser.use` agent tool: [browser/agent.md](browser/agent.md), the secrets the agent types in [browser/agent-secrets.md](browser/agent-secrets.md).
- **Not supported**: elements inside a frame from another origin, sign-ins that only work in a pop-up, and downloading a file from inside a page.
