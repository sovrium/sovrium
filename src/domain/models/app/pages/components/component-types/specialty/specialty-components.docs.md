# Specialty Components

> One-job controls: `reorderable-list` to reorder, `language-switcher` to change the page language, `number-input` to count, and `time-picker` to choose a time.

Use when the person asks: "add a language menu to the header", "a quantity box with plus and minus", "pick a time between 8 and 6 every half hour", "let me drag the steps into order".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: booking
    path: /booking
    components:
      - { type: language-switcher, triggerLabel: code, props: { className: ml-auto } } # the button reads EN
      - { type: number-input, min: 1, max: 99, step: 1, props: { name: quantity } }
      - type: time-picker
        timeFormat: 24h # or 12h, with AM/PM
        minTime: '08:00'
        maxTime: '18:00'
        minuteStep: 30 # 15 by default
      - type: reorderable-list
        onReorder: { type: toast, message: Order saved, variant: success, duration: 3000 }
        children: [{ type: text, content: Draft }, { type: text, content: Review }]
```

<!-- sovrium:options type:reorderable-list depth=3 -->

<!-- sovrium:options type:number-input -->

<!-- sovrium:options type:time-picker -->

## Constraints on `reorderable-list` and `language-switcher`

- The reader reorders the `children` by dragging a row's handle, or with Space and the arrow keys. Reference: shadcn/ui Item, Button.
- `onReorder` must be a `toast` action; its `duration`, in milliseconds, sets how long it shows.
- `language-switcher` offers the languages the app declares, never the `fallback` one. A script or stylesheet can read the fallback language from `data-fallback-language`. Reference: shadcn/ui Dropdown Menu, Button.
- `props: { variant: toggle }` draws one link to the other language, for a two-language app; it reads that language's code and label (`FR Français`). `classes: { parts: { link: 'h-8' } }` matches the header's controls.
- `triggerLabel: code` makes the menu button read the current language's code (`EN`, or `FR` on a French page) instead of its name. The menu rows keep the names.

## Constraints on `number-input` and `time-picker`

- `number-input` has minus and plus buttons. `min` and `max` bound typed and stepped values; `step` sets the increment for the buttons and the arrow keys. Use it over an `input` with `inputType: number` for counted values. Reference: shadcn/ui Field, Input Group, Button.
- `time-picker` opens a list of times from `minTime` to `maxTime`, one every `minuteStep`, picked with the arrow keys and Enter. Style it with `design.components.time-picker` parts `content` and `item`. Reference: shadcn/ui Field, Input Group.
- `status-indicator` was withdrawn: use `badge` with `variant: status`, which takes the same `label`, `color` and `pulse`.
- Files: **File Upload Control**. `comments` and the design-console types have their own articles.

## Prove it live

Open `/booking`: the times run 08:00, 08:30 … 18:00, and the language button reads `EN`.
