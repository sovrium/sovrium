# Browser Sessions & Screenshots

> Keep a browser run signed in between runs, keep screenshots of what it saw, and the limits a browser run is held to.

Use when the person asks: "don't sign in to the portal every time", "keep a screenshot of every step", "why did the run stop on the captcha", "upload the invoice PDF to their site".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: PORTAL_EMAIL }, { key: PORTAL_PASSWORD }]
automations:
  - name: portal-sync
    trigger: { type: cron, expression: 'every day at 07:00' }
    actions:
      - name: portal
        type: browser
        operator: run
        props:
          allowedHosts: [portal.example.com]
          session: portal-account # starts from the last successful run's cookies
          artifacts: { screenshots: steps } # failure (default), steps or off
          steps:
            - { do: goto, url: https://portal.example.com/account }
            - { do: fill, target: { label: Email }, value: $env.PORTAL_EMAIL, optional: true }
            - { do: fill, target: { label: Password }, value: $env.PORTAL_PASSWORD, optional: true }
            - { do: click, target: { role: button, name: Sign in }, optional: true }
            - { do: extract, target: { testId: balance }, as: balance }
```

## Constraints on sessions and screenshots

- With `session`, a run starts from the cookies the last successful run left, so sign-in steps can be `optional`. A failed run saves nothing.
- In an app serving customer organisations, each has its own session under the name, and an automation with `organizations: all` another: a site signed in to for one is not for the next. Erasing an organisation deletes its sessions.
- There, the operator's other runs share the session of the `organizations: all` automations: those staff start while in none, a schedule, a webhook checking a secret. Any other run of no organisation starts signed out and saves nothing. What a test finds: **Testing an Automation From the Shell**.
- `artifacts.screenshots` keeps a picture on `failure` (the default), after every step (`steps`), or never (`off`), in the system bucket or `artifacts.bucket`.
- A picture in the system bucket opens for whoever reads the run; one in `artifacts.bucket` follows that bucket's permissions.
- Pictures are deleted after `BROWSER_ARTIFACT_RETENTION_DAYS` (30).
- A step that writes as nobody may not attach a screenshot showing data from the app itself to a record.
- What a screenshot paints over: **Browser Secrets**.

## Constraints on limits

- A run is held to `timeouts.runMs` (`BROWSER_RUN_TIMEOUT_MS` by default).
- `upload` files weigh at most 10 MiB in all; past that, `upload_too_large`.
- An `upload` a script asks for through `context.actions`, in a loop or a branch it builds too, takes only a file its run produced, such as `{ step: renderInvoice }`. A key, `{ asset }`, `{ record }` or `{ url }` is refused before the page receives it: write that upload in the configuration, or in a named action the script calls.
- On Chrome, one browser run at a time; the next waits.
- No CAPTCHA solving and no bot-detection disguise. A challenge page fails the next step.

## Prove it live

The first `sovrium automations test portal-sync --input run.json` signs in; the second skips the three `optional` sign-in steps, and the run detail lists one screenshot per step.
