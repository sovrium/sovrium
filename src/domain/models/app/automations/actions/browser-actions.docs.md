# Browser Actions

> Drive a real browser through fixed steps on a site with no API: sign in, fill a form, submit it, read the confirmation back, held to the hosts the action lists.

Use when the person asks: "file the VAT declaration on the tax portal every month", "the supplier has no API, fill their order form", "read the reference number the site shows after submitting".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: file-declaration
    trigger: { type: webhook, method: POST }
    actions:
      - name: portal
        type: browser
        operator: run
        props:
          allowedHosts: [portal.example.com, login.example.com]
          steps:
            - { do: goto, url: https://portal.example.com/declarations/new }
            - { do: select, target: { label: Period }, option: '{{trigger.data.period}}' }
            - { do: fill, target: { label: Amount }, value: '{{trigger.data.amount}}' }
            - do: click
              target: { role: button, name: Submit declaration }
              irreversible: true
              confirm: { message: 'Submit the declaration for {{trigger.data.period}}?' }
            - { do: assert, url: /confirmation }
            - { do: extract, target: { testId: reference }, as: reference }
```

<!-- sovrium:options BrowserRunActionSchema -->

## Constraints on switching it on

- The browser is the operator's own: a Chrome on the machine, a Chrome running as a separate service, or, in the desktop app on a Mac, the system's WebKit. A server runs browser steps once the operator sets `BROWSER_PROVIDER=webview`; the desktop app turns them on by itself. Until then, a browser step fails with `browser_unavailable`. **Environment Variables: Browser Automation** lists the `BROWSER_*` settings.
- `browser/run` plays its `steps` in one browser session. Each step is `{ do: <verb>, … }` and finds its element with a `target`.
- The output holds the address the page ended on, what the run extracted, its screenshots and a trace of every step. When the steps cannot be written in advance, a **Browser Agent** lets a model drive within the same limits.
- Hosts, `irreversible`, `idempotencyKey` and `confirm`: **Browser Safety**; secrets: **Browser Secrets**; `session` and screenshots: **Browser Sessions & Screenshots**.

## Constraints on finding an element

- A locator takes exactly one way: `role` + `name` (an ARIA role such as `button`, `link`, `textbox`, `heading`, `status`, and its accessible name), `label` (the form field a label names), `text` (the innermost element whose text contains it), `placeholder`, `testId` (its `data-testid`), or `selector`, a CSS selector: the last resort, the first thing a redesign breaks.
- Text matches case-insensitively as part of a longer text, unless `exact: true`. Only visible elements match.
- Each step waits up to its `timeoutMs`, then fails, or is skipped when `optional`. `dismiss` clicks an overlay such as a cookie banner if it shows.
- A locator matching several elements fails, saying how many, unless `nth` picks one.
- An element in a frame from another origin fails with `frame_cross_origin`.
- A locator searches the open shadow roots of components only when nothing outside matches; `nth` and the count apply there. If it also matches outside, name the element inside by its label or `testId`. A closed shadow root is never searched.
- After each `fill`, the field is read back. A field that kept fewer characters or reformatted the value fails the step. A page that moved on while the value was typed (a code field that sends itself on its last character) is not read back: the step completes, and the next step checks the new page.
- Steps are checked before the browser opens: an unknown `do`, a numeric `value`, or a timeout out of range fails the run naming the setting.

## Prove it live

`sovrium automations test file-declaration --input run.json` pauses at the confirm with a screenshot of the filled form; once approved, the run output holds `reference` and the trace lists every step.
