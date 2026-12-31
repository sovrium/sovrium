/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useMemo, useState, type FormEvent } from 'react'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'

/** One dialog word: the server-resolved text, else the English literal, placeholders filled. */
export type EmailExportTranslate = (
  key: string,
  english: string,
  values?: Readonly<Record<string, string | number>>
) => string

/** The dialog's translate function over the words the host sent. */
export const useEmailExportWords = (
  words: Readonly<Record<string, string>>
): EmailExportTranslate =>
  useCallback(
    (key, english, values) => {
      const template = words[key] ?? english
      return values === undefined ? template : fillPlaceholders(template, values)
    },
    [words]
  )

/**
 * The design recipes the dialog's fields are drawn with, resolved on the
 * server and sent in the island's props: importing them here would pull the
 * whole form and input recipe modules into every island sharing them.
 */
export interface EmailExportClasses {
  readonly label: string
  readonly input: string
  readonly textarea: string
}

/** The words a refused send is told in, by status. */
const REFUSALS: Readonly<Record<number, readonly [string, string]>> = {
  400: ['emailExport.invalid', 'Check the addresses: one to ten, separated by commas'],
  413: ['emailExport.tooLarge', 'This list is too large to email. Narrow it or download it.'],
  429: ['emailExport.tooMany', 'You have emailed too many addresses this hour. Try again later.'],
}

const FAILED: readonly [string, string] = ['emailExport.failed', 'The file could not be sent.']

/** The addresses typed into the To box, split on commas, semicolons and spaces. */
export const addressesOf = (typed: string): readonly string[] =>
  typed
    .split(/[,;\s]+/)
    .map((address) => address.trim())
    .filter((address) => address !== '')

/** Where a send stands: not sent, on its way, or answered (in words). */
export type SendState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'done'; readonly text: string; readonly ok: boolean }

/** What the dialog sends: the table, its view, and what the sender typed. */
export interface EmailExportDraft {
  readonly table: string
  readonly view: string | undefined
  readonly to: string
  readonly format: string
  readonly message: string
}

/** Post one send and answer its outcome in the dialog's words. */
const postSend = async (draft: EmailExportDraft, t: EmailExportTranslate): Promise<SendState> => {
  const response = await fetch(`/api/tables/${encodeURIComponent(draft.table)}/export/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({
      to: addressesOf(draft.to),
      format: draft.format,
      ...(draft.view === undefined ? {} : { view: draft.view }),
      ...(draft.message.trim() === '' ? {} : { message: draft.message }),
    }),
  }).catch(() => undefined)
  if (response?.ok === true) {
    const { recipients } = (await response.json()) as { readonly recipients: number }
    return {
      kind: 'done',
      ok: true,
      text: t('emailExport.sent', 'Sent to {count} addresses', { count: recipients }),
    }
  }
  const [key, english] = REFUSALS[response?.status ?? 0] ?? FAILED
  return { kind: 'done', ok: false, text: t(key, english) }
}

/** The send's state and the form's submit handler. */
export const useEmailExportSend = (draft: EmailExportDraft, t: EmailExportTranslate) => {
  const [state, setState] = useState<SendState>({ kind: 'idle' })
  const onSubmit = useCallback(
    (event: FormEvent) => {
      event.preventDefault()
      setState({ kind: 'sending' })
      void postSend(draft, t).then(setState)
    },
    [draft, t]
  )
  const reset = useCallback(() => setState({ kind: 'idle' }), [])
  return { state, onSubmit, reset }
}

/** What the sender types: the addresses, the format and the message, as one draft. */
export const useEmailExportDraft = (
  target: { readonly table: string; readonly view: string | undefined },
  formats: readonly string[]
) => {
  const [to, setTo] = useState('')
  const [format, setFormat] = useState(formats[0] ?? 'csv')
  const [message, setMessage] = useState('')
  const { table, view } = target
  const draft = useMemo<EmailExportDraft>(
    () => ({ table, view, to, format, message }),
    [table, view, to, format, message]
  )
  return { draft, setTo, setFormat, setMessage }
}
