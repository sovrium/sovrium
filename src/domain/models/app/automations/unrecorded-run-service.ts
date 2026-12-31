/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { collectCauseChain } from '@/domain/errors/driver-failure'

/**
 * The database's own reason for refusing a write, read from the deepest error
 * of the chain that carries a message. A query wrapper (it names the statement
 * on `query`) is skipped: its message is the SQL, not why it was refused.
 */
const refusalReason = (refusal: unknown): string | undefined =>
  collectCauseChain(refusal)
    .filter((node) => typeof node.query !== 'string')
    .map((node) => (typeof node.message === 'string' ? node.message.trim() : ''))
    .filter((message) => message !== '')
    .at(-1)

/**
 * The error an operator alert carries for a run that never started because its
 * row could not be written to the run history. Pure: the alert summarises and
 * masks it like any other run error before an email prints it.
 *
 * @param refusal - What the database refused the run's row with.
 * @returns One sentence saying the run did not start, then the database's reason.
 */
export const unrecordedRunError = (refusal: unknown): string => {
  const reason = refusalReason(refusal)
  const said =
    'The run could not be recorded, so it did not start. The run history could not be written'
  return reason === undefined ? `${said}.` : `${said}: ${reason}`
}
