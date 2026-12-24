# Page Inputs from the Address

> Read a value from the page's address with `query`, restrict a `:segment` with `params`, and pick a look-back period with `window`.

Use when the person asks: "let me switch the dashboard between 7 and 30 days", "show the last 24 hours by default", "the period should be in the link I share", "only accept these values in the URL".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: analytics
    path: /analytics
    query:
      view: { default: chart, enum: [chart, table] } # read as $query.view
    window:
      param: period # /analytics?period=30d
      default: 7d
      presets:
        - { id: 24h, granularity: hour, label: last 24 hours } # a number then h, d or w
        - { id: 7d }
        - { id: 30d }
    components:
      - { type: text, content: 'Measured over the $window.label, as a $query.view.' }
```

<!-- sovrium:options PageQueryPropSchema depth=2 -->

<!-- sovrium:options PageParamPropSchema depth=2 -->

<!-- sovrium:options PageWindowSchema depth=2 -->

## Constraints

- `/analytics?view=table` renders `table`. An unknown value renders the default; the page never answers `400`.
- `params` restricts a `:segment` to the values a read endpoint supplies; any other value answers `404`.
- Refused at startup: a `default` that is not one of its `enum` values; a name that is not lowercase kebab-case.
- `$window.start` is the ISO instant the window opens at; `$window.end` when the page was drawn; `$window.granularity` is `hour`, `day`, `week` or `month`; `$window.label` the phrase naming it; `$window.id` the active preset.
- The window resolves once per render. Filter on `$window.start` to read only that period. An unknown value falls back to the default.
- Refused at startup: a preset in months or years (no fixed length; use `30d` or `4w`), a `default` naming no preset, two presets with one id, a `param` equal to a `query` name.

## Prove it live

`/analytics?period=24h` reads "Measured over the last 24 hours"; `/analytics?period=9y` falls back to the 7-day window.
