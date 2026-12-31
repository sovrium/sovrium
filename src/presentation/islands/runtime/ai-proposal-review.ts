/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Accepting or dismissing the waiting proposal of a reviewed AI field, from a
 * grid cell or a record drawer.
 *
 * Accepting is the ORDINARY record update writing the proposal's value: the
 * server checks it as any value typed into the field and records it as the
 * reader's own change, from a proposal. Dismissing is the dismiss request.
 * Both answer as the server decides; nothing here grants anything.
 */

import { MUTATION_ID_HEADER, announceWrite, sendMutationId } from './automation-press-headers'
import { dispatch } from './event-bus'

/** The proposal a control acts on: its record and field, and its text. */
export interface ProposalTarget {
  readonly table: string
  readonly recordId: string | number
  readonly field: string
  readonly proposal: string
  /** The field's type: a JSON kind's proposal is sent as the value its text holds. */
  readonly type?: string | undefined
}

const JSON_KINDS: ReadonlySet<string> = new Set(['ai-tag', 'ai-extract', 'ai-sentiment'])

/** The value accepting writes: the proposal's text, or the JSON it spells for a JSON kind. */
const acceptedValueOf = (target: ProposalTarget): unknown => {
  if (target.type === undefined || !JSON_KINDS.has(target.type)) return target.proposal
  try {
    return JSON.parse(target.proposal) as unknown
  } catch {
    return target.proposal
  }
}

const jsonInit = (
  method: string,
  body: unknown,
  headers: Readonly<Record<string, string>>
): RequestInit => ({
  method,
  credentials: 'same-origin',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body),
})

/**
 * Accept or dismiss one proposal, named as one of the page's writes, and hand
 * its answer (what it wrote) to the page's write entry point, which reads again
 * every element of the page showing the record's table (its proposal is the
 * server's to clear, so nothing is changed before the answer). Resolves to
 * whether the server took it; the caller says the outcome. The write runtime
 * is not loaded here: the controls stay a small chunk of their own.
 */
export async function reviewProposal(
  target: ProposalTarget,
  decision: 'accept' | 'dismiss'
): Promise<boolean> {
  const base = `/api/tables/${encodeURIComponent(target.table)}`
  const headers = { [MUTATION_ID_HEADER]: sendMutationId() }
  const response = await (
    decision === 'accept'
      ? fetch(
          `${base}/records/${encodeURIComponent(String(target.recordId))}`,
          jsonInit('PATCH', { fields: { [target.field]: acceptedValueOf(target) } }, headers)
        )
      : fetch(
          `${base}/proposals/dismiss`,
          jsonInit('POST', { field: target.field, recordIds: [target.recordId] }, headers)
        )
  ).catch(() => undefined)
  const ok = response?.ok === true
  // A dismissal writes no row of the table, so its receipt names none: the
  // proposal it ended is the table's, read again in every element showing it.
  if (ok && decision === 'dismiss') {
    dispatch('sovrium:crud-success', { table: target.table, close: false })
  } else announceWrite(headers, ok && response)
  return ok
}
