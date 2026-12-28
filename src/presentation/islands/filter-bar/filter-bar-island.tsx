/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lazy, useMemo, useState } from 'react'
import {
  FILTER_BAR_ADD_CLASSES,
  FILTER_BAR_ORGANIZATION_BAR_CLASSES,
  FILTER_BAR_ROW_CLASSES,
} from '@/presentation/design/filter-bar-default-classes'
import { AddFilter } from './add-filter'
import { barPopoverClasses } from './bar-popover'
import { FilterChip } from './filter-chip'
import { OnlineChoice, type OnlineChoiceLabels, type OnlineChoiceValue } from './online-choice'
import { useFilterBarState } from './use-filter-bar-state'
import type { ConditionSet } from './filter-rows'
import type { OrganizationFilter } from './organization-choice'
import type { FilterBarCondition, FilterBarField } from '@/presentation/design/filter-expression'
import type { ReactElement } from 'react'
/** The bar's own words in the page language, keyed `filterBar.*`; absent on an English page. */
type Strings = Readonly<Record<string, string>> | undefined

/**
 * `filter-bar` — one filter, many views.
 *
 * The island holds a CONDITION SET and publishes it; it never reads rows. Every
 * data-bound component that already merges a shared param bag
 * (`dataSource.bindTo` + `sharedFilter`) subscribes to it with no change of its
 * own, which is what lets one bar narrow a grid, a second grid over a DIFFERENT
 * table, and — as the view islands adopt the hook — a KPI and a chart beside
 * them.
 *
 * ─── ONE PARAM, `filter`, AND WHY IT IS NOT ONE PER CONDITION ──────────────
 *
 * The conditions are a TREE — a combinator over leaves — and a flat param bag
 * cannot say which leaves an `or` groups. So the whole expression rides as one
 * JSON string under `filter`, which is the param `parseFilterParameter` already
 * reads and the SQL WHERE builder already walks (`or` groups included).
 *
 * ─── IT PUBLISHES TWICE, ON TWO CHANNELS, FOR ONE REASON ───────────────────
 *
 * The `island:system-query` event is the live path. Beside it the bar keeps its
 * current expression in a hidden input carrying `data-publishes-bind-to` +
 * `data-publishes-param`, and the SSR placeholder renders the same element with
 * the opening conditions.
 *
 * That second channel is not redundancy, it is the fix for a race the event
 * cannot win. This island's chunk is a few KB; the data-table's is several
 * hundred. The bar therefore publishes its initial conditions BEFORE the grid's
 * listener exists, essentially always — and the failure is silent and total: a
 * page whose chip says "Status is Paid" over a grid showing everything.
 * `useSharedFilter` reads the DOM element at mount, so a subscriber that missed
 * the event still opens narrowed. The mechanism is the one that already existed
 * for a native `<select>`, generalised rather than duplicated.
 */
interface FilterBarIslandProps {
  readonly className?: string
  readonly bindTo: string
  readonly fields: readonly FilterBarField[]
  readonly conditions?: readonly FilterBarCondition[]
  readonly combinator?: 'and' | 'or'
  readonly allowAdd?: boolean
  /** Mirror the conditions in the page address (`publishes.url`). */
  readonly url?: boolean
  /** The bar's own words (`filterBar.*`), server-resolved, where they differ from English. */
  readonly uiStrings?: Readonly<Record<string, string>>
  /** The Online / Offline choice, drawn only for a reader shown presence. */
  readonly online?: OnlineChoiceLabels
  /** The choice of an organisation, drawn only for staff reading the records of every one. */
  readonly organization?: OrganizationFilter
  /** The add button's classes with the button entry, resolved by the server. */
  readonly drawnClasses?: Readonly<Record<string, string>>
  /**
   * For a signed-in reader, the key her applied set is kept under; and, when
   * the bar opens on another set than its declared one (her kept set, or the
   * page address's), the declared set Reset filters brings back.
   */
  readonly kept?: { readonly key?: string; readonly declared?: ConditionSet }
}

/**
 * The choice of an organisation, a chunk of its own that only a bar with one
 * fetches. Until it is there the whole bar waits in the island's one boundary,
 * on the blank frame the server drew at its height, as while its own chunk
 * loads: the bar comes in at once and « Add filter » is not pushed aside, and
 * the organisation the page opened on still holds.
 */
const OrganizationChoice = lazy(() => import('./organization-choice'))

const NO_FIELDS: readonly FilterBarField[] = [] // a bar of only the Online / Offline choice

/** The row of a bar opening with an organisation, which dissolves into its toolbar on a phone. */
const DISSOLVING_ROW_CLASSES = `${FILTER_BAR_ROW_CLASSES} ${FILTER_BAR_ORGANIZATION_BAR_CLASSES}`

/**
 * The applied conditions, then the add control.
 *
 * The conditions wrap rather than scroll: a filter a reader cannot see is one
 * they cannot lift, and a horizontal scroller hides exactly the oldest
 * condition — the one most likely to have been forgotten.
 */
function ChipRow({
  addLabel,
  removeLabel,
  strings,
  fields,
  allowAdd,
  state,
  drawn,
  organization,
  bindTo,
}: {
  /** The choice of an organisation the row opens with, and the channel it is published on. */
  readonly organization: OrganizationFilter | undefined
  readonly bindTo: string
  /** The add control's name, and a chip's remove name with `{field}` still to fill. */
  readonly addLabel: string
  readonly removeLabel: string
  readonly strings: Strings
  readonly fields: readonly FilterBarField[]
  readonly allowAdd: boolean
  readonly state: ReturnType<typeof useFilterBarState>
  readonly drawn: Readonly<Record<string, string>> | undefined
}): ReactElement {
  return (
    <div className={organization ? DISSOLVING_ROW_CLASSES : FILTER_BAR_ROW_CLASSES}>
      {organization && (
        <OrganizationChoice
          filter={organization}
          bindTo={bindTo}
          buttonClasses={drawn?.['add'] ?? FILTER_BAR_ADD_CLASSES}
          popoverClasses={barPopoverClasses}
        />
      )}
      {state.conditions.map((condition, index) => (
        <FilterChip
          key={`${condition.field}-${condition.operator}-${condition.value}-${index}`}
          index={index}
          condition={condition}
          field={fields.find((candidate) => candidate.name === condition.field)}
          removeLabel={removeLabel}
          strings={strings}
          onRemove={state.removeApplied}
        />
      ))}
      {allowAdd && fields.length > 0 && (
        <AddFilter
          label={addLabel}
          strings={strings}
          fields={fields}
          state={state}
          drawn={drawn}
        />
      )}
    </div>
  )
}

/**
 * The key the reader's set is kept under, and the set the bar is declared
 * with: the one the server sent, else the one it opens on.
 */
function useKeptSet(
  kept: FilterBarIslandProps['kept'],
  combinator: 'and' | 'or',
  conditions: readonly FilterBarCondition[] | undefined
): { readonly keptKey: string | undefined; readonly declared: ConditionSet } {
  const sent = kept?.declared
  const declared = useMemo(
    () => sent ?? { combinator, conditions: conditions ?? [] },
    [sent, combinator, conditions]
  )
  return { keptKey: kept?.key, declared }
}

/** The classes the page gave the bar, unless it dissolves into its toolbar on a phone. */
const hostClasses = (
  className: string | undefined,
  organization: OrganizationFilter | undefined
): string | undefined => (organization ? FILTER_BAR_ORGANIZATION_BAR_CLASSES : className)

export default function FilterBarIsland({
  className,
  bindTo,
  fields = NO_FIELDS,
  conditions: initialConditions,
  combinator = 'and',
  allowAdd = true,
  url = false,
  uiStrings,
  online,
  organization,
  drawnClasses,
  kept,
}: FilterBarIslandProps): ReactElement {
  const [choice, setChoice] = useState<OnlineChoiceValue>(undefined)
  const state = useFilterBarState({
    bindTo,
    url,
    fields,
    combinator,
    initialConditions,
    online: choice,
    ...useKeptSet(kept, combinator, initialConditions),
  })

  return (
    <div
      className={hostClasses(className, organization)}
      onKeyDown={state.closeOnEscape}
    >
      <OnlineChoice
        labels={online}
        value={choice}
        onChange={setChoice}
      />
      <ChipRow
        addLabel={uiStrings?.['filterBar.addFilter'] ?? 'Add filter'}
        removeLabel={uiStrings?.['filterBar.removeFilter'] ?? 'Remove {field} filter'}
        strings={uiStrings}
        fields={fields}
        allowAdd={allowAdd}
        state={state}
        drawn={drawnClasses}
        organization={organization}
        bindTo={bindTo}
      />
      <input
        type="hidden"
        readOnly
        data-publishes-bind-to={bindTo}
        data-publishes-param="filter"
        value={state.expression}
      />
    </div>
  )
}
