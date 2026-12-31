/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Suspense, lazy, type ReactElement, type ReactNode } from 'react'
import { renderCardChild, type CardChildClasses } from '../kanban/card-template'
import type { TableRecord } from '../runtime/types'
import type { RecordPart } from '@/domain/models/app/tables/condition-match-service'

/**
 * A card child gated on its record (`visibility.record`) or drawn as a button:
 * rendered by a chunk fetched only by a gallery whose cards carry one, so a
 * plain gallery pays nothing for it.
 */
const GalleryCardControl = lazy(() => import('./gallery-card-control'))

/** The layout components a card child may be: drawn with the classes the server resolved. */
const LAYOUTS: ReadonlySet<unknown> = new Set(['flex', 'grid'])

/**
 * A layout child (`flex`, `grid`): one block laid out with the classes the
 * server resolved (`layoutClassName`), holding its own children, each drawn as a
 * card child of the same record.
 */
function GalleryLayoutChild({
  child,
  record,
  classes,
}: {
  readonly child: Readonly<Record<string, unknown>>
  readonly record: TableRecord
  readonly classes: CardChildClasses
}): ReactNode {
  const { children, layoutClassName } = child
  const nested = Array.isArray(children) ? (children as readonly unknown[]) : []
  return (
    <div
      data-component-type={child['type'] as string}
      className={typeof layoutClassName === 'string' ? layoutClassName : undefined}
    >
      {nested.map((entry, index) =>
        typeof entry === 'object' && entry !== null ? (
          <GalleryBodyChild
            key={`child-${String(index)}`}
            child={entry as Readonly<Record<string, unknown>>}
            record={record}
            index={index}
            classes={classes}
          />
        ) : undefined
      )}
    </div>
  )
}

/** Does this card child need its record beyond its text: a button, or one gated on its record? */
const isRecordControl = (child: RecordPart & { readonly type?: unknown }): boolean =>
  child.type === 'button' || child.visibility?.record !== undefined

/**
 * One card child: its text and record components drawn here, a control in its
 * own chunk. A part the server marked is always a control, as it is drawn only
 * where its record carries the field. `drawn` is what its caller draws for it;
 * a layout draws its own children, and neither has another gate read.
 */
export function GalleryBodyChild({
  child,
  record,
  index,
  classes,
  drawn = LAYOUTS.has(child['type']) ? (
    <GalleryLayoutChild
      child={child}
      record={record}
      classes={classes}
    />
  ) : undefined,
}: {
  readonly child: Readonly<Record<string, unknown>>
  readonly record: TableRecord
  readonly index: number
  readonly classes: CardChildClasses
  readonly drawn?: ReactElement | undefined
}): ReactNode {
  if ((child as RecordPart)._onlyWhereCarried === undefined && (drawn || !isRecordControl(child))) {
    return drawn ?? renderCardChild(child, record, index, classes)
  }
  return (
    <Suspense fallback={null}>
      <GalleryCardControl
        child={child}
        record={record}
        index={index}
        classes={classes}
        drawn={drawn}
      />
    </Suspense>
  )
}
