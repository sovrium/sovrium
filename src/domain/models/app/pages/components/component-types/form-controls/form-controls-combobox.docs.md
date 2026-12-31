# Type-Ahead and Native Dropdowns

> `combobox` finds one choice or several by typing, and `native-select` is the browser's own dropdown; both take the options and sources of `select`.

Use when the person asks: "let me search the tags as I type", "pick several tags as chips", "accept a tag that is not in the list", "a plain dropdown for the filter bar on phones".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: tickets
    path: /tickets
    components:
      - type: combobox
        props: { name: tags }
        multiple: true # submits one value per pick under props.name
        chips: true # each pick as a removable chip; needs multiple
        searchPlaceholder: Find a tag
        defaultValue: [billing] # a list needs multiple
        options: [{ label: Urgent, value: urgent }, { label: Billing, value: billing }]
      - type: native-select
        props: { name: priority }
        options: [{ label: Low, value: low }, { label: High, value: high }]
```

<!-- sovrium:options type:combobox -->

<!-- sovrium:options type:native-select -->

## Constraints on `combobox`

- It takes `select`'s options and sources: **Dropdowns and Their Options**.
- `allowCustomValue` accepts a typed value no option matches, for a single choice.
- `defaultValue` takes a list with `multiple: true`, as `[billing, urgent]`; a list without it is refused.
- Refused: `chips` without `multiple: true`, and `searchable` and `native`.
- Reference: shadcn/ui Combobox.

## Constraints on `native-select`

- It is the browser's own `<select>`: it takes `select`'s options and sources, ships no script, and gets the phone's own picker and autofill.
- Use it on dense screens like a filter bar; keep `select` where the control carries your design.
- Refused: an option `icon`, and `searchable`, `searchPlaceholder` and `allowCustomValue` (use `combobox`).
- Reference: shadcn/ui Native Select.

## Prove it live

Open `/tickets`, type "bil" in tags: Billing is offered; pick Urgent too, and both show as chips.
