/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A card child that depends on its record beyond its text: one gated by
 * `visibility.record`, or a `button`. Loaded only by a gallery whose cards
 * carry one (`gallery-card.tsx`), so a plain gallery pays nothing for it.
 *
 * A `crud` toggle naming the gallery's `dataSource.mine` switches the reader's
 * own row of this card: it deletes her row when the card has one — by its id,
 * so no other person's row can be named — and creates it otherwise, its link
 * naming the card's record and its person naming her. The records API applies
 * the table's own create and delete permissions; a refusal shows the action's
 * `onError` toast (the engine's own words when it declares none) and changes
 * nothing on the card.
 */

import { useContext, useState, type KeyboardEvent, type MouseEvent, type ReactElement } from 'react'
import { satisfiesFieldCondition } from '@/domain/models/app/tables/condition-match-service'
import {
  computeButtonDefaultClasses,
  buttonSlotAttributes,
} from '@/presentation/design/button-default-classes'
import { renderCardChild, substitute, type CardChildClasses } from '../kanban/card-template'
import { renderToast, type ActionToast } from '../runtime/toast'
import { GalleryViewerRowsContext, type GalleryViewerRows } from './gallery-classes-context'
import type { TableRecord } from '../runtime/types'
import type { FieldCondition } from '@/domain/models/app/tables/condition-operators'

type Node = Readonly<Record<string, unknown>>

/** The `visibility.record` condition a card child declares, if any. */
const recordCondition = (child: Node): FieldCondition | undefined =>
  (child['visibility'] as { readonly record?: FieldCondition } | undefined)?.record

type Toast = ActionToast
type Outcome = { readonly toast?: Toast; readonly created?: Outcome; readonly deleted?: Outcome }

/**
 * The toast a crud action's outcome declares. A toggle's `onSuccess` may be
 * split by direction: `created` when the press made her row, `deleted` when it
 * removed it; a direction the split leaves out shows nothing.
 */
const outcomeToast = (action: Node, outcome: 'onSuccess' | 'onError', created: boolean) => {
  const slot = action[outcome] as Outcome | undefined
  const split = slot !== undefined && ('created' in slot || 'deleted' in slot)
  return split ? (created ? slot.created : slot.deleted)?.toast : slot?.toast
}

/** A numeric id sent as a number, as a relationship is written. */
const idValue = (raw: unknown): unknown =>
  typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw

/**
 * Switch the reader's row of this card: delete hers, or create it, through the
 * page's write (`runtime/apply-write.ts`), loaded on the first press, so every
 * other element reading her rows (a count of them, say) shows the change from
 * the write's own answer. Answers the row now joined (`null` once deleted), or
 * `undefined` when the API refused. `quiet`: the action says a refusal itself.
 */
async function switchRow(own: GalleryViewerRows, item: string, quiet: boolean): Promise<unknown> {
  const { beginWrite, answerOf } = await import('../runtime/apply-write')
  const records = `/api/tables/${encodeURIComponent(own.table)}/records`
  const row = own.rows[item]
  const creates = row === null || row === undefined
  const fields = { [own.link]: idValue(item), [own.user]: own.userId }
  const write = creates
    ? beginWrite({ table: own.table, kind: 'create', values: fields, quiet })
    : // Her own row leaving her shortlist is no deletion to announce or undo.
      beginWrite({ table: own.table, kind: 'delete', ids: [String(row)], announce: false, quiet })
  const headers = { 'Content-Type': 'application/json', ...write.headers }
  const response = await (
    creates
      ? fetch(records, {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({ fields }),
        })
      : fetch(`${records}/${encodeURIComponent(String(row))}`, {
          method: 'DELETE',
          credentials: 'include',
          headers,
        })
  ).catch(() => undefined)
  const answer = await answerOf(response)
  if (!(await write.settle(answer))) return undefined
  if (!creates) return null
  return (answer.body as { readonly id?: unknown } | undefined)?.id ?? null
}

/**
 * Keep a press on a card's button off the card around it: a card that navigates
 * is a link and one that opens a drawer listens for clicks and Enter/Space, so
 * without this a toggle would also follow the link or open the drawer — and the
 * drawer's key handler, cancelling Enter, would swallow the toggle itself.
 */
const keepOffCard = (event: MouseEvent | KeyboardEvent): void => {
  event.stopPropagation()
  if (event.type === 'click') event.preventDefault()
}

/** A card's button: a toggle of the reader's row when it names the join, else inert. */
function CardButton({
  child,
  record,
}: {
  readonly child: Node
  readonly record: TableRecord
}): ReactElement {
  const own = useContext(GalleryViewerRowsContext)
  const [busy, setBusy] = useState(false)
  const action = (child['action'] ?? {}) as Node
  const toggles = own !== undefined && action['operation'] === 'toggle' && action['mine'] === own.as
  const label = typeof child['content'] === 'string' ? substitute(child['content'], record) : ''
  const press = async (): Promise<void> => {
    if (!toggles || own === undefined || busy) return
    setBusy(true)
    const item = String(record['id'])
    const creates = own.rows[item] === null || own.rows[item] === undefined
    const quiet = outcomeToast(action, 'onError', creates)?.message !== undefined
    const row = await switchRow(own, item, quiet).catch(() => undefined)
    setBusy(false)
    const toast = outcomeToast(action, row === undefined ? 'onError' : 'onSuccess', creates)
    if (toast?.message) renderToast(toast.message, toast.variant, toast.duration, toast)
    if (row !== undefined) own.setRow(item, row)
  }
  const row = own?.rows[String(record['id'])]
  return (
    <button
      {...buttonSlotAttributes('sm')}
      type="button"
      aria-pressed={toggles ? row !== null && row !== undefined : undefined}
      disabled={busy}
      onClick={(event) => {
        keepOffCard(event)
        void press()
      }}
      onKeyDown={keepOffCard}
      className={computeButtonDefaultClasses({ size: 'sm' })}
    >
      {label}
    </button>
  )
}

/** One record-dependent card child: dropped when its record fails its gate. */
export default function GalleryCardControl({
  child,
  record,
  index,
  classes,
}: {
  readonly child: Node
  readonly record: TableRecord
  readonly index: number
  readonly classes: CardChildClasses
}): ReactElement | null {
  if (!satisfiesFieldCondition(recordCondition(child), record)) return null
  if (child['type'] === 'button')
    return (
      <CardButton
        child={child}
        record={record}
      />
    )
  return <>{renderCardChild(child, record, index, classes)}</>
}
