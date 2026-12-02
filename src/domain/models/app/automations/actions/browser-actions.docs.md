# Browser Actions

> Drive a real browser through fixed steps, for a website or a service that has no API: sign in, fill a form, submit it, read the confirmation back. The browser is the operator's own (a Chrome on the machine, a Chrome running as a separate service, or, in the desktop app on a Mac, the system's WebKit), and it can only reach the hosts the action lists.

`browser/run` plays its `steps` in one browser session, for a site with no API. Each step is `{ do: <verb>, … }` and finds its element with a `target`.

```yaml
automations:
  - name: file-declaration
    trigger:
      type: webhook
      method: POST
    actions:
      - name: portal
        type: browser
        operator: run
        props:
          allowedHosts: [portal.example.com, login.example.com]
          session: portal-account
          idempotencyKey: 'declaration-{{trigger.data.period}}'
          steps:
            - do: goto
              url: https://portal.example.com/declarations/new
            - do: fill
              target: { label: Email }
              value: $env.PORTAL_EMAIL
              optional: true
            - do: fill
              target: { label: Password }
              value: $env.PORTAL_PASSWORD
              optional: true
            - do: click
              target: { role: button, name: Sign in }
              optional: true
            - do: select
              target: { label: Period }
              option: '{{trigger.data.period}}'
            - do: fill
              target: { label: Amount }
              value: '{{trigger.data.amount}}'
            - do: click
              target: { role: button, name: Submit declaration }
              irreversible: true
              confirm:
                message: 'Submit the declaration for {{trigger.data.period}}?'
            - do: assert
              url: /confirmation
            - do: extract
              target: { testId: reference }
              as: reference
```

The output holds the address the page ended on, what the run extracted, its screenshots and a trace of every step. When the steps cannot be written in advance, a **Browser Agent** lets a model drive within the same limits.

<!-- sovrium:options BrowserRunActionSchema -->

## Switching it on

A server runs browser steps once the operator sets `BROWSER_PROVIDER=webview`; the desktop app turns them on by itself. Until then, a browser step fails with `browser_unavailable`. **Environment Variables: Browser Automation** lists the `BROWSER_*` settings.

## Finding an element

A locator takes exactly one way of finding its element:

| Way             | Finds                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| `role` + `name` | An element by its ARIA role (`button`, `link`, `textbox`, `heading`, `status`, …) and its accessible name |
| `label`         | The form field a label names                                                                              |
| `text`          | The innermost element whose text contains it                                                              |
| `placeholder`   | A field by its placeholder text                                                                           |
| `testId`        | The element whose `data-testid` it is                                                                     |
| `selector`      | A CSS selector: the last resort, the first thing a redesign breaks                                        |

Text matches case-insensitively as part of a longer text, unless `exact: true`. Only visible elements match.

:::details When a step misses its element

- Each step waits up to its `timeoutMs`, then fails, or is skipped when `optional`. `dismiss` clicks an overlay such as a cookie banner if it shows.
- A locator matching several elements fails, saying how many, unless `nth` picks one.
- An element in a frame from another origin fails with `frame_cross_origin`.
- After each `fill`, the field is read back. A field that kept fewer characters or reformatted the value fails the step.
- Steps are checked before the browser opens: an unknown `do`, a numeric `value`, or a timeout out of range fails the run naming the setting.

:::

## When a site renames an element

`selfHeal: true` asks a model for one other locator when a step misses, retries once with it, and reports it under `healed`. The config is never rewritten: paste the suggestion yourself.

```json
{
  "healed": [
    { "step": 3, "from": { "label": "Amount (EUR)" }, "suggested": { "label": "Amount due (EUR)" } }
  ]
}
```

:::details When self-healing does not apply

- Never on an `irreversible` click, an `optional` step, `assert`, `waitFor` or `dismiss`. `heal: true` on those is refused at start.
- A suggestion matching several elements, or the wrong kind for the step, is not used.
- `heal: false` keeps one step out; `heal: true` turns it on for one step. `selfHeal: { agent: <name> }` uses that agent's model.
- With no AI provider, a miss fails as it would without `selfHeal`.

:::

## Values, secrets and one-time codes

Values are filled in when their step runs, and read the trigger, earlier steps and `{{steps.<action>.extracted.<name>}}`. A value written `$env.NAME` is typed and recorded nowhere; `{{totp $env.NAME}}` types the current six-digit code.

:::details When a secret is refused or masked

- `$env` may appear only in a `fill` step's `value`. In any other field it refuses the app at start, naming the step.
- A `goto` `url` may read a variable declared `secret: false`, such as a base address. A secret or undeclared variable there refuses the app, in an automation or in an action template, including a value an automation passes to the template in `$vars`. While any variable is secret, a `goto` reading `$env` through `lookup`, `[…]` or `#each` is refused too: name the variable, as in `{{$env.BASE_URL}}`.
- A value marked `sensitive: true` reads `***` in the trace, and such fields are painted over in screenshots.
- In `url`, the trace and an error, a secret variable's value of six characters or more shows `***`, as written or percent- or form-encoded. A value a site carries into its address stays hidden. A shorter value is not masked, so keep a credential at six characters or more.
- A key templated from trigger data lets that data choose which key `press` sends. Write the key out when it must not.

:::

## What the browser can reach

Every request the page makes goes only to hosts in `allowedHosts`, checked again after each redirect. Private-network addresses are refused unless the operator sets `SOVRIUM_ALLOW_PRIVATE_OUTBOUND`.

:::details What the browser refuses

- A written-out `goto` to an unlisted host refuses the app at start; one filled in from run data fails with `host_not_allowed`.
- WebRTC, WebTransport, new windows and service workers to other hosts are unavailable. A site needing a video call does not get one.
- A click that leads to a file download fails with `navigation_not_document`. Dialogs are answered: `alert` accepted, `confirm` answered no, `prompt` empty.
- A name whose DNS answer changes between checks is not caught. Run a separate browser service on a network with no route to private ranges.
- On the desktop app's WebKit, only the addresses a run opens are checked, and WebRTC stays available.

:::

## Submitting once

Mark the click that commits something with `irreversible: true`: it is never retried, and a failure after it reads `outcome_unknown`. `idempotencyKey` skips a run whose key already went through, answering the stored `reference` with `skipped: already-submitted`.

`confirm` on an irreversible click asks a person first, with a screenshot of the filled form. Rejected or unanswered within `confirm.timeout`, nothing is submitted.

:::details How the key is held

- The key is held once the irreversible click's element is found. A run failing before that leaves it free.
- A key whose run stopped after the click without confirming answers `outcome_unknown` and submits nothing: check the site.
- `confirm.timeout` is never longer than `BROWSER_HOLD_MAX_MS`.

:::

## Sessions, screenshots and the trace

With `session`, a run starts from the cookies the last successful run left, so sign-in steps can be `optional`. A failed run saves nothing.

`artifacts.screenshots` keeps a picture on `failure` (the default), after every step (`steps`), or never (`off`), in the system bucket or `artifacts.bucket`. Pictures are deleted after `BROWSER_ARTIFACT_RETENTION_DAYS` (30).

:::details Limits

- A run is held to `timeouts.runMs` (`BROWSER_RUN_TIMEOUT_MS` by default).
- `upload` files weigh at most 10 MiB in all; past that, `upload_too_large`.
- On Chrome, one browser run at a time; the next waits.
- No CAPTCHA solving and no bot-detection disguise. A challenge page fails the next step.
- A step that writes as nobody may not attach a screenshot showing data from the app itself to a record.

:::
