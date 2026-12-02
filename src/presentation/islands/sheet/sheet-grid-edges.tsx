/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the grid draws on its edges: the group gutter, one 16 px lane per
 * level, holding a toggle at the end of each group (`aria-expanded`), and a
 * writer's button on the edge between two headers around a hidden run,
 * which shows it again. Only the palette's tokens colour them.
 */

import {
  lastOf,
  type LineSpan,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-layout-copy-service'
import { hiddenRunBefore, togglesAt, type AxisView } from './sheet-grid-layout'
import { runWordsOf, type LineRun } from './sheet-layout-menus'
import type { SheetWords } from './sheet-words'
import type { CSSProperties, ReactElement } from 'react'

/** The width of one lane of the group gutter, in pixels. */
export const GUTTER_LANE = 16

const TOGGLE =
  'absolute z-10 flex size-4 items-center justify-center rounded-sm border bg-background text-[0.6rem] leading-none text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring'

const SHOW =
  'absolute z-20 size-3 rounded-full border bg-background text-[0.5rem] leading-none text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring'

/** The line a group draws along its lines, in the lane of its level. */
const laneLineOf = (axis: LineRun['axis'], level: number): CSSProperties =>
  axis === 'rows'
    ? { left: (level - 1) * GUTTER_LANE + 7, top: 0, bottom: 0, width: 1 }
    : { top: (level - 1) * GUTTER_LANE + 7, left: 0, right: 0, height: 1 }

/** Where a show button sits on its header's edge. */
const showPlaceOf = (axis: LineRun['axis']): CSSProperties =>
  axis === 'rows' ? { top: -6, left: 4 } : { left: -6, top: 4 }

/** What the edges do: collapse or expand a group, show a hidden run. */
export interface EdgeHandlers {
  readonly words: SheetWords
  readonly onToggle: (
    axis: LineRun['axis'],
    group: LineSpan & { readonly collapsed: boolean }
  ) => void
  /** A writer's, which shows a hidden run; none for a reader who may not write. */
  readonly onShowLines: ((axis: LineRun['axis'], span: LineSpan) => void) | undefined
}

/** The toggles of the groups ending at `line`, each in the lane of its level. */
export function GroupToggles({
  axis,
  view,
  line,
  handlers,
}: {
  readonly axis: LineRun['axis']
  readonly view: AxisView
  readonly line: number
  readonly handlers: EdgeHandlers
}): ReactElement {
  const place = (level: number): CSSProperties =>
    axis === 'rows'
      ? { left: (level - 1) * GUTTER_LANE, top: 8 }
      : { top: (level - 1) * GUTTER_LANE, left: 8 }
  return (
    <>
      {togglesAt(view, line).map((group) => (
        <button
          key={`${group.from}:${group.count}`}
          type="button"
          tabIndex={-1}
          aria-expanded={!group.collapsed}
          aria-label={runWordsOf(
            handlers.words,
            group.collapsed ? 'group.expand' : 'group.collapse',
            { axis, from: group.from, count: group.count }
          )}
          className={TOGGLE}
          style={place(group.level)}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={() => handlers.onToggle(axis, group)}
        >
          {group.collapsed ? '+' : '−'}
        </button>
      ))}
    </>
  )
}

/** The lines of the gutter along a line inside an expanded group, one per level. */
export function GroupLines({
  axis,
  view,
  line,
}: {
  readonly axis: LineRun['axis']
  readonly view: AxisView
  readonly line: number
}): ReactElement {
  const inside = view.groups.filter(
    (group) => !group.collapsed && group.from <= line && line <= lastOf(group)
  )
  return (
    <>
      {inside.map((group) => (
        <span
          key={`${group.from}:${group.count}`}
          aria-hidden="true"
          className="bg-border absolute"
          style={laneLineOf(axis, group.level)}
        />
      ))}
    </>
  )
}

/** A writer's button on the edge before `line`, showing the hidden run there. */
export function ShowButton({
  axis,
  view,
  line,
  handlers,
}: {
  readonly axis: LineRun['axis']
  readonly view: AxisView
  readonly line: number
  readonly handlers: EdgeHandlers
}): ReactElement | null {
  const span = hiddenRunBefore(view, line)
  const { onShowLines } = handlers
  if (span === undefined || onShowLines === undefined) return null
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={runWordsOf(handlers.words, 'header.show', { axis, ...span })}
      className={SHOW}
      style={showPlaceOf(axis)}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={() => onShowLines(axis, span)}
    />
  )
}
