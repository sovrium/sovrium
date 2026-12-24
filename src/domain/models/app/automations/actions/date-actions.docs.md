# Date Actions

> Timezone- and locale-aware date work inside an automation: eight operators over a closed token set, and the omissions that keep it eight.

Use when the person asks: "write the due date as 'lundi 3 mars 2026 à 14:00'", "read the date the supplier sends as 03/04/2026", "skip the orders whose date cannot be read".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: supplier-date
    trigger: { type: webhook, method: POST }
    actions:
      - name: readDueDate
        type: date
        operator: parse
        props:
          { input: '{{trigger.data.body.dueDate}}', pattern: dd/MM/yyyy, timezone: Europe/Paris }
      - name: routeInvalid
        type: filter
        operator: continue
        props:
          condition:
            { conditions: [{ field: '{{readDueDate.valid}}', operator: equals, value: true }] }
          onFalse: stop # skip would only skip this step
      - name: dueLabel
        type: date
        operator: format
        props:
          {
            input: '{{readDueDate.instant}}',
            pattern: "EEEE d MMMM yyyy 'at' HH:mm",
            timezone: Europe/Paris,
            locale: fr-FR,
          }
```

<!-- sovrium:options DateActionSchema -->

## Constraints on the operators

- `format` (`input`, `pattern`; `timezone`, `locale`) gives `{ formatted }`. `parse` (`input`, `pattern`; `timezone`) gives `{ instant, valid }`. `now` (`pattern`, `timezone`, `locale`, all optional: write `props: {}` for none) gives `{ instant }`, and `formatted` with a pattern.
- `add`, `subtract`, `diff`, `startOf` and `endOf`: **Date Arithmetic**.
- `instant` is always an ISO 8601 string. `timezone` is an IANA name, defaulting to `SOVRIUM_TIMEZONE` (UTC when unset); prefer a named zone to a fixed offset where daylight saving applies. `locale` (default `en-US`) only changes month and weekday names.
- `parse`: a string that does not match the pattern succeeds with `valid: false` and a null `instant`, so you can route it. Only a malformed pattern fails the step.

## Constraints on pattern tokens

- Readable by `parse` too: `yyyy` (year, four digits), `MM` (month, two digits), `dd` (day of month, two digits), `HH` (hour, 24-hour), `mm` (minute), `ss` (second), and the legacy aliases `YYYY` and `DD`.
- Written only: `d` (day of month, no leading zero), `MMMM` and `MMM` (month name, full and short, localised), `EEEE` and `EEE` (weekday name, full and short, localised), and the legacy alias `D`.
- Quote a literal letter: `"yyyy-MM-dd'T'HH:mm:ss"`. Any other letter outside quotes fails the step.
- `parse` cannot read the name tokens or `d`: read a day with `dd`. `parse` takes no `locale`.
- From `context.actions.date.*`, an invalid timezone or token fails the same way.

## Prove it live

`sovrium automations test supplier-date --input run.json` with `{ "trigger": { "body": { "dueDate": "03/04/2026" } } }` outputs `formatted: vendredi 3 avril 2026 at 00:00`; with `"dueDate": "2026-04-03"` the run ends `skipped` at `routeInvalid`.
