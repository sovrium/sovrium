/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ReactElement, ReactNode } from 'react'

/**
 * The first cell's words about its row: its visually hidden "Unread" on a row
 * its reader has not read, "Saving…" on a row whose save is unanswered.
 */
export interface CellMarks {
  readonly unread: string | undefined
  readonly saving: string | undefined
}

/** The words a cell carries of a write: "Saving…" on a pending row, a refusal under its value. */
export function CellWriteNotes({
  marks,
  refusal,
}: {
  readonly marks: CellMarks | undefined
  readonly refusal: string | undefined
}): ReactElement {
  const saving = marks?.saving
  return (
    <>
      {saving !== undefined && (
        <span
          data-pending-word=""
          className="text-muted-foreground ms-2 text-xs"
        >
          {saving}
        </span>
      )}
      {refusal !== undefined && (
        <span
          data-field-error=""
          className="text-destructive block text-xs"
        >
          {refusal}
        </span>
      )}
    </>
  )
}

/** The visually hidden word a screen reader hears first on a row its reader has not read. */
export function UnreadMark({ marks }: { readonly marks: CellMarks | undefined }): ReactNode {
  const label = marks?.unread
  return label === undefined ? undefined : <span className="sr-only">{label}</span>
}
