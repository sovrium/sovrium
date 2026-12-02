/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computeCalendarCreateBackdropClasses } from '@/presentation/design/calendar-default-classes'
import { answerOf } from '../runtime/apply-write-words'
import type { ReactElement } from 'react'

interface CalendarCreateModalProps {
  readonly open: boolean
  readonly tableName: string
  readonly clickedDate: string | undefined
  readonly dateField: string | undefined
  readonly onClose: () => void
  readonly onSubmitted?: () => void
  /** The calendar's own query: the created event shows there, on its day, while unanswered. */
  readonly openerKey?: readonly unknown[] | undefined
}

/**
 * Convert a `<form>` element's payload into a plain JSON object.
 * Skips File entries — only string values are forwarded, matching the
 * minimal create-event modal's hidden-input + text-input contract.
 */
function formToJsonPayload(form: HTMLFormElement): Record<string, string> {
  const formData = new FormData(form)
  const entries = Array.from(formData.entries())
  const stringEntries = entries.filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string'
  )
  return Object.fromEntries(stringEntries)
}

interface CalendarCreateFormProps {
  readonly tableName: string
  readonly clickedDate: string | undefined
  readonly dateField: string | undefined
  readonly onClose: () => void
  readonly onSubmitted: (() => void) | undefined
  readonly openerKey: readonly unknown[] | undefined
}

/**
 * Create the record through the page's write (`runtime/apply-write.ts`): it
 * shows on the day clicked at once, marked as saving, every other list reads
 * it after the answer, and a refusal says why. Resolves whether it was saved,
 * so the modal closes or stays open with what was typed.
 */
async function postRecord(
  tableName: string,
  payload: Record<string, string>,
  openerKey: readonly unknown[] | undefined
): Promise<boolean> {
  // The write entry point loads on the first write, never at mount.
  const { beginWrite } = await import('../runtime/apply-write')
  const write = beginWrite({
    table: tableName,
    kind: 'create',
    values: payload,
    ...(openerKey !== undefined && { opener: openerKey }),
  })
  const response = await fetch(`/api/tables/${tableName}/records`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...write.headers },
    body: JSON.stringify(payload),
  }).catch(() => undefined)
  return write.settle(await answerOf(response))
}

/** Inner form — split from the wrapper to satisfy max-lines-per-function. */
function CalendarCreateForm({
  tableName,
  clickedDate,
  dateField,
  onClose,
  onSubmitted,
  openerKey,
}: CalendarCreateFormProps): ReactElement {
  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault()
    const payload = formToJsonPayload(e.currentTarget)
    if (await postRecord(tableName, payload, openerKey)) {
      onSubmitted?.()
      onClose()
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-4"
    >
      <label className="text-foreground block text-sm font-medium">
        <span>Title</span>
        <input
          type="text"
          name="title"
          required
          className="border-border bg-card text-foreground focus:border-ring focus:ring-ring mt-1 block w-full rounded-md border px-3 py-2 text-sm shadow-sm focus:ring-1 focus:outline-none"
        />
      </label>
      {dateField && clickedDate && (
        <input
          type="hidden"
          name={dateField}
          value={clickedDate}
        />
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="border-border text-foreground hover:bg-muted rounded border px-3 py-2 text-sm font-medium"
        >
          Cancel
        </button>
        <button
          type="submit"
          className="bg-primary text-primary-foreground hover:bg-primary-hover rounded px-3 py-2 text-sm font-medium"
        >
          Create
        </button>
      </div>
    </form>
  )
}

/**
 * Lightweight create-event modal opened by `calendarInteraction.onDateClick`.
 *
 * The schema config is a CRUD `create` action targeting a table — we render
 * a minimal `<form>` (matching the spec assertion: the modal exposes either
 * `getByRole('dialog')` or `[data-modal="create-event"]`). The form posts
 * JSON to the records endpoint via `fetch` so we don't full-page reload,
 * and closes the modal on success.
 *
 * Why minimal: the test contract only requires that *some* dialog appears
 * with the clicked date pre-filled — the schema does not (yet) declare
 * which fields the modal should render. A future spec can extend this
 * with field-level configuration.
 */
export function CalendarCreateModal({
  open,
  tableName,
  clickedDate,
  dateField,
  onClose,
  onSubmitted,
  openerKey,
}: CalendarCreateModalProps): ReactElement | undefined {
  if (!open) return undefined
  return (
    <>
      <div
        className={computeCalendarCreateBackdropClasses()}
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="calendar-create-modal-title"
        data-modal="create-event"
        className="fixed inset-0 z-50 flex items-center justify-center p-4"
      >
        <div className="bg-card w-full max-w-md rounded-lg p-6 shadow-xl">
          <h2
            id="calendar-create-modal-title"
            className="text-foreground mb-4 text-xl font-semibold"
          >
            Create {tableName}
          </h2>
          <CalendarCreateForm
            tableName={tableName}
            clickedDate={clickedDate}
            dateField={dateField}
            onClose={onClose}
            onSubmitted={onSubmitted}
            openerKey={openerKey}
          />
        </div>
      </div>
    </>
  )
}
