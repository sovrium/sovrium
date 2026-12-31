# Feedback Components

> Status and loading feedback: a determinate progress bar, circle or step rail, an indeterminate spinner, and shaped skeleton placeholders.

Use when the person asks: "show a progress bar for the course", "show which step of checkout they are on", "show how many lessons each member completed", "show a placeholder while the list loads".

## Operation

No operation ships for this yet: edit the config below.

## Config

`progress` shows how far along something is, `spinner` that it is busy, `skeleton` what is about to appear.

```yaml
pages:
  - name: checkout
    path: /checkout
    components:
      - type: progress
        progressValue: 60
        progressMax: 100
        showLabel: true # prints the percentage
      - type: progress
        progressVariant: steps
        steps: [Cart, Shipping, Payment, Review]
        progressValue: 2 # the second step, not 2%
      - { type: spinner, props: { size: sm } }
      - type: skeleton
        skeletonVariant: circular
        skeletonWidth: 48px
        skeletonHeight: 48px
        animate: false # stops the pulse
```

<!-- sovrium:options type:progress -->

<!-- sovrium:options type:skeleton -->

## Constraints on `progress`

- A bar, a circle or a named step rail. Reference: shadcn/ui Progress; the circle and the step rail are Sovrium's.
- Declare its keys beside `type`. `props.showLabel` and the other keys written inside `props` are ignored: move them beside `type`.
- `circle` draws a ring with the percentage in the centre. Under `steps`, `progressValue` is the 1-based current step. A `steps` rail needs at least two labels.
- `props.label` names the bar for a screen reader. Without it, a bar or a circle is named "Progress", in the language of the page.

## Constraints on a bar that counts records

- Bind the bar with a `dataSource` and `kpiAggregate: { function: ratio, numerator: { filter }, denominator: { filter } }`: each side counts the records matching its filter. A `mine` on the source, such as `{ table: completions, link: lesson, user: member, as: done }`, lets a filter on `done` count what this reader completed.
- `labelTemplate` fills in `{numerator}`, `{denominator}` and `{percent}`, such as `'{numerator} of {denominator} completed'`.
- Each side counts only the records the reader may read. With nothing to count, the bar is empty and reads `0 of 0`.
- Refused: `progressValue` or `progressMax` beside a `dataSource`. Remove them; the counts set the bar.
- Refused: a `kpiAggregate` other than `ratio`. A bar shows a share; use a `kpi` for a sum or an average.

## Constraints on `spinner` and `skeleton`

- `spinner` is for a short wait with no progress to report. Reference: shadcn/ui Spinner. `props.size` picks a size, and `props.className` its colour.
- When you know the shape of what is loading, use a `skeleton`: the page does not jump when the content lands. Reference: shadcn/ui Skeleton.
- `skeletonVariant` is `text`, `circular` or `rectangular`; the width and height take CSS lengths such as `200px` or `100%`.
- A reader whose system asks for reduced motion never sees a pulse or a spin.

## Prove it live

Open `/checkout`: the bar reads 60%, the step rail marks Shipping as current, and the round placeholder sits still.
