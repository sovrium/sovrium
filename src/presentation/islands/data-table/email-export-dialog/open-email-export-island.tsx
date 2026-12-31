/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useState } from 'react'
import {
  EmailExportDialog,
  EmailExportFooter,
  EmailExportFormat,
  EmailExportMessage,
  EmailExportTo,
  EmailExportTrigger,
} from './email-export-fields'
import {
  useEmailExportDraft,
  useEmailExportSend,
  useEmailExportWords,
  type EmailExportClasses,
} from './email-export-send'

interface OpenEmailExportIslandProps {
  /** The table whose rows are sent, as its address names it. */
  readonly table: string
  /** The view whose rows and columns are sent, when the action names one. */
  readonly view?: string
  /** The formats the sender picks from. */
  readonly formats?: readonly string[]
  /** The button's own words. */
  readonly label: string
  /** The author's button attributes: id, test id, classes, accessible name. */
  readonly buttonProps?: Record<string, unknown>
  /** The dialog's words in the page language (`emailExport.*`), where they differ from English. */
  readonly uiStrings?: Readonly<Record<string, string>>
  /** The field recipes, resolved on the server. */
  readonly classes?: EmailExportClasses
}

const NO_WORDS: Readonly<Record<string, string>> = {}
const BOTH_FORMATS: readonly string[] = ['csv', 'xlsx']
const NO_CLASSES: EmailExportClasses = { label: '', input: '', textarea: '' }

/**
 * A button that opens a dialog emailing the table, or one of its views, as a
 * file — the `openEmailExport` action. The server drew it only for a reader
 * the table's `export` permission admits, and builds the file from her own
 * export: this island only collects the addresses, the format and a message.
 */
export default function OpenEmailExportIsland({
  table,
  view,
  formats = BOTH_FORMATS,
  label,
  buttonProps,
  uiStrings = NO_WORDS,
  classes = NO_CLASSES,
}: OpenEmailExportIslandProps) {
  const t = useEmailExportWords(uiStrings)
  const [open, setOpen] = useState(false)
  const { draft, setTo, setFormat, setMessage } = useEmailExportDraft({ table, view }, formats)
  const { state, onSubmit, reset } = useEmailExportSend(draft, t)
  const close = useCallback(() => {
    setOpen(false)
    reset()
  }, [reset])
  return (
    <>
      <EmailExportTrigger
        label={label}
        buttonProps={buttonProps}
        open={open}
        onOpen={() => setOpen(true)}
      />
      {open && (
        <EmailExportDialog
          t={t}
          onClose={close}
          onSubmit={onSubmit}
        >
          <EmailExportTo
            t={t}
            classes={classes}
            value={draft.to}
            onChange={setTo}
          />
          <EmailExportFormat
            t={t}
            classes={classes}
            formats={formats}
            value={draft.format}
            onChange={setFormat}
          />
          <EmailExportMessage
            t={t}
            classes={classes}
            value={draft.message}
            onChange={setMessage}
          />
          <EmailExportFooter
            t={t}
            state={state}
            onCancel={close}
          />
        </EmailExportDialog>
      )}
    </>
  )
}
