# Browser Self-Healing

> When a site renames a button or a field, let a model suggest the new locator, retry once with it, and report the suggestion to paste into the config.

Use when the person asks: "the site renamed the field and the automation broke", "keep working when they change their form", "tell me what changed on the page".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: pay-invoice
    trigger: { type: webhook, method: POST }
    actions:
      - name: portal
        type: browser
        operator: run
        props:
          allowedHosts: [billing.example.com]
          selfHeal: true # or { agent: <name> } to use that agent's model
          steps:
            - { do: goto, url: https://billing.example.com/pay }
            - { do: fill, target: { label: Amount (EUR) }, value: '{{trigger.data.amount}}' }
            - { do: click, target: { role: button, name: Continue }, heal: false } # keeps one step out
```

## Constraints

- `selfHeal: true` asks a model for one other locator when a step misses, retries once with it, and reports it under `healed`, steps counted from 1: `{ "step": 2, "from": { "label": "Amount (EUR)" }, "suggested": { "label": "Amount due (EUR)" } }`. The config is never rewritten: paste the suggestion yourself.
- `heal: false` keeps one step out; `heal: true` turns it on for one step.
- Never on an `irreversible` click, an `optional` step, `assert`, `waitFor` or `dismiss`. `heal: true` on those is refused at start.
- Never on a `fill` that types a secret (a `$env` value, a one-time code, or `sensitive: true`): it fails on its own locator. `heal: true` there is ignored, and `sovrium validate` says so.
- A suggestion matching several elements, or the wrong kind for the step, is not used.
- A suggestion naming a CSS selector is not used: it names the element by role, label, text, placeholder or test id, as the browser agent does.
- A suggestion holding a value typed as a secret on the page is not used, and the step's error does not quote it.
- When a step misses its element, the model is shown the page as it is, even after a credential was typed. On the page it was typed into, the credential reads `***` where it is shown as typed, not where it is shown in another form. A later page is shown as the site wrote it. To keep a page from the model, leave `selfHeal` off, or set `heal: false` on the steps after the credential.
- With no AI provider, a miss fails as it would without `selfHeal`.

## Prove it live

After the site renames the field, the run still completes and its output lists the step under `healed` with the `suggested` locator.
