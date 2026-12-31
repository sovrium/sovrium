# Progress Component

> **Feature Area**: Pages - Feedback Components
> **Schema**: `src/domain/models/app/pages/components/` → `progress` type
> **E2E Specs**: `specs/pages/feedback/progress.spec.ts`

## US-PAGES-FEEDBACK-PROGRESS: Progress Component

**As a** developer,
**I want to** add a progress bar component to a page,
**so that** users can see the completion state of a process.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                                        | Status |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-PROGRESS-001 | type: progress renders a progress bar with value and max                                                                                                                                                                         | ✅     |
| APP-PAGES-PROGRESS-002 | showLabel: true displays the percentage text alongside the bar                                                                                                                                                                   | ✅     |
| APP-PAGES-PROGRESS-003 | size: sm renders a thinner progress bar                                                                                                                                                                                          | ✅     |
| APP-PAGES-PROGRESS-004 | The bar names its parts as shadcn/ui does: the row is `progress`, the track keeps the `progressbar` role and is `progress-track`, the fill is `progress-indicator` and the percentage `progress-value`                           | ✅     |
| APP-PAGES-PROGRESS-005 | A bar bound to records through a ratio fills to the share of the denominator's records that match the numerator, and its `labelTemplate` names both counts: 3 of 25 lessons completed reads `3 of 25 completed` over a 12 % fill | ✅     |
| APP-PAGES-PROGRESS-006 | Two readers of the same bound bar each see their own progress, because the numerator counts only the reader's own related rows                                                                                                   | ✅     |
| APP-PAGES-PROGRESS-007 | A bound bar whose denominator counts no record draws an empty bar and `0 of 0 completed`, with no division error                                                                                                                 | ✅     |
| APP-PAGES-PROGRESS-008 | A bar declaring a written `progressValue` or `progressMax` beside a `dataSource` is refused when the config loads, naming both keys                                                                                              | ✅     |

Reference: shadcn/ui Progress

The parts are named on `data-slot`, beside the role and `data-*` names the bar carries. The
`progressbar` role stays on the track, where the value it announces is drawn, rather than moving to
the outer row that also holds the percentage text.

### A bar bound to records (`-005`..`-008`)

A course page shows "3 of 25 completed" with a bar filled to match, for the reader who opens it. `progress` takes the same binding a ratio KPI takes: a `dataSource`, and a `kpiAggregate` with `function: ratio` whose `numerator` and `denominator` each count the source's records matching their own filter. With `dataSource.mine`, a side can count only the records the reader has a row for (`{ field: <as>, operator: isNotEmpty }`), so each reader sees her own progress. `labelTemplate` replaces the bare percentage, with `{numerator}`, `{denominator}` and `{percent}`. The bar reports the numerator as its value and the denominator as its maximum. A denominator of zero draws an empty bar and `0 of 0`, never an error. `progressValue` and `progressMax` write a bar by hand, and are refused beside a `dataSource`.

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

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/feedback/progress.ts` (`dataSource`, `kpiAggregate`, `labelTemplate`)
- **E2E Spec**: `specs/pages/feedback/progress.spec.ts`
