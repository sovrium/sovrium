/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A generic record sheet's footer, held at the bottom of the sheet while its
 * fields scroll: when and by whom the record last changed — "Edited 2 hours
 * ago by Hugo Renard", read from the table's updated-at and updated-by stamps,
 * and absent on a table that stamps none — then Save, beside « Discard changes »
 * once a field is edited, which closes the sheet and drops the edit. The sheet
 * closes from its header's one Close otherwise. Why a save was refused is said
 * above them, so it is in view of the Save however far the fields are scrolled.
 */

import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { withDisplayLabels } from '@/domain/models/app/pages/substitute-record-vars'
import { DrawerSaveButton } from './record-drawer-content'
import { DrawerError, type SaveRefusal } from './record-drawer-error'
import { relativeTimeText } from './record-drawer-relative-time'
import type { ReactElement } from 'react'

type RawRecord = Readonly<Record<string, unknown>>

const FOOTER_CLASS =
  'border-border bg-background sticky bottom-0 -mx-4 -mb-4 mt-auto flex flex-col gap-2 border-t px-4 py-3'
const CANCEL_CLASS =
  'border-border text-foreground hover:bg-muted text-sm rounded border px-4 py-2 font-medium'

type Stamps = { readonly at: string; readonly by?: string }

/**
 * The name of the account that last changed the record, as the records API
 * labels it: the account id of the updated-by stamp, answered with its name
 * under `_display` for a reader who may read that stamp. `undefined` when the
 * record carries no such label (no stamp, an account since deleted).
 */
function editorName(record: RawRecord, stamps: Stamps | undefined): string | undefined {
  if (stamps?.by === undefined) return undefined
  const name = withDisplayLabels(record)[stamps.by]
  return typeof name === 'string' && name !== '' && name !== record['updatedBy'] ? name : undefined
}

/** "Edited <when> by <who>", or `undefined` when the record carries no stamp to read. */
function editedText(
  record: RawRecord,
  stamps: Stamps | undefined,
  name: string | undefined,
  edited: string | undefined
): string | undefined {
  if (stamps === undefined || edited === undefined || name === undefined) return undefined
  const time = relativeTimeText(record[stamps.at])
  return time === '' ? undefined : fillPlaceholders(edited, { time, name })
}

/** When and by whom the record last changed, or nothing when it carries no stamp to read. */
function EditedLine(props: {
  readonly record: RawRecord
  readonly stamps: Stamps | undefined
  readonly edited: string | undefined
}): ReactElement | undefined {
  const { record, stamps, edited } = props
  const text = editedText(record, stamps, editorName(record, stamps), edited)
  if (text === undefined) return undefined
  return <p className="text-muted-foreground text-sm">{text}</p>
}

/** What the footer's buttons act on. */
interface FooterButtonsProps {
  readonly words: Readonly<Record<string, string>>
  readonly canEdit: boolean
  readonly loading: boolean
  /** The opened record still holds what it loaded: Save stays off. */
  readonly unchanged?: boolean | undefined
  readonly save: {
    readonly label: string
    readonly saving: string
    readonly run: () => Promise<void> | void
  }
  readonly onCancel: () => void
}

/** Save for a reader who may edit, « Discard changes » before it once a field is edited. */
function FooterButtons(props: FooterButtonsProps): ReactElement {
  const { words, canEdit, loading, unchanged, save, onCancel } = props
  return (
    <div className="ml-auto flex items-center gap-2">
      {canEdit && unchanged === false && (
        <button
          type="button"
          className={CANCEL_CLASS}
          onClick={onCancel}
        >
          {words['discardChanges'] ?? 'Discard changes'}
        </button>
      )}
      {canEdit && (
        <DrawerSaveButton
          label={save.label}
          savingLabel={save.saving}
          loading={loading}
          unchanged={unchanged}
          onSave={save.run}
          inFooter
        />
      )}
    </div>
  )
}

/**
 * The sticky footer: why the last save was refused, then the last change beside
 * the buttons. While the record holds what it loaded there is nothing to
 * discard, and the header's Close is the sheet's one way out.
 */
export function SheetFooter({
  record,
  stamps,
  refusal,
  ...buttons
}: FooterButtonsProps & {
  readonly record: RawRecord
  readonly stamps?: Stamps | undefined
  /** Why the last save was refused, when it was. */
  readonly refusal: SaveRefusal
}): ReactElement {
  return (
    <div
      data-slot="sheet-footer"
      className={FOOTER_CLASS}
    >
      <DrawerError refusal={refusal} />
      <div className="flex items-center gap-2">
        <EditedLine
          record={record}
          stamps={stamps}
          edited={buttons.words['edited']}
        />
        <FooterButtons {...buttons} />
      </div>
    </div>
  )
}
