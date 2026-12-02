# Feedback Components

> Status and loading feedback: a determinate progress bar, circle or step rail, an indeterminate spinner, and shaped skeleton placeholders.

Three types tell the reader something is happening: `progress` shows how far along it is, `spinner` that it is busy, `skeleton` what is about to appear.

```yaml
components:
  - type: progress
    progressValue: 60
    progressMax: 100
    showLabel: true # prints the percentage
  - type: skeleton
    skeletonVariant: rectangular
```

## `progress`

A bar, a circle or a named step rail. Reference: shadcn/ui Progress; the circle and the step rail are Sovrium's. Declare its keys beside `type`, not in `props`.

```yaml
- type: progress
  progressVariant: steps
  steps: [Cart, Shipping, Payment, Review]
  progressValue: 2 # the second step, not 2%
```

`circle` draws a ring with the percentage in the centre. Under `steps`, `progressValue` is the 1-based current step. `props.label` names the bar for a screen reader.

:::details When a progress key has no effect

- `props.showLabel` and the other keys written inside `props` are ignored. Move them beside `type`.
- A `steps` rail needs at least two labels.

:::

### A bar that counts records

Bind the bar to a table, and a `ratio` counts the records matching each side's filter. Here each reader sees the share of a course's lessons she has completed (`mine` is in the data binding guide):

```yaml
- type: progress
  showLabel: true
  dataSource:
    table: lessons
    filter:
      - { field: course, operator: eq, value: $record.id }
    mine: { table: completions, link: lesson, user: member, as: done }
  kpiAggregate:
    function: ratio
    numerator: { filter: [{ field: done, operator: isNotEmpty }] }
    denominator: { filter: [{ field: id, operator: isNotEmpty }] }
  labelTemplate: '{numerator} of {denominator} completed'
```

`labelTemplate` fills in `{numerator}`, `{denominator}` and `{percent}`. Each side counts only the records the reader may read. With nothing to count, the bar is empty and reads `0 of 0`.

:::details When a bound bar is refused

- `progressValue` or `progressMax` beside a `dataSource` is refused. Remove them; the counts set the bar.
- A `kpiAggregate` other than `ratio` is refused. A bar shows a share; use a `kpi` for a sum or an average.

:::

<!-- sovrium:options type:progress -->

## `spinner`

A spinner for a short wait with no progress to report. Reference: shadcn/ui Spinner. `props.size` picks a size, and `props.className` its colour. When you know the shape of what is loading, use a `skeleton`: the page does not jump when the content lands.

```yaml
- type: spinner
  props: { size: sm }
```

## `skeleton`

A shaped placeholder shown while content loads. Reference: shadcn/ui Skeleton. `skeletonVariant` is `text`, `circular` or `rectangular`, and the width and height take CSS lengths such as `200px` or `100%`.

```yaml
- type: skeleton
  skeletonVariant: circular
  skeletonWidth: 48px
  skeletonHeight: 48px
  animate: false # stops the pulse
```

A reader whose system asks for reduced motion never sees a pulse or a spin.

<!-- sovrium:options type:skeleton -->
