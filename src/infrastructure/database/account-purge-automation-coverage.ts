/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ErasureCoverageEntry } from './account-purge-coverage'

/**
 * The erasure verdicts of the automation tables and a connection's credential
 * requests, spread into `ERASURE_COVERAGE` (`account-purge-coverage.ts`).
 *
 * Every one is `shed`: an automation run, a pause, an approval and its votes
 * act on a workspace automation other people depend on, and a credential
 * request on a workspace connection, so each row stays and its foreign key's
 * `ON DELETE SET NULL` clears the account.
 */
export const AUTOMATION_ERASURE_COVERAGE: Readonly<Record<string, ErasureCoverageEntry>> = {
  'system.connection_credential_requests': {
    verdict: 'shed',
    columns: ['created_by'],
    reason:
      'A one-use link an admin asked for, to let someone outside the team authorise a ' +
      'workspace connection. `ON DELETE SET NULL` clears the admin; the request keeps ' +
      'only a hash of its secret, its connection and its dates, and expires within a week.',
  },
  'system.automation_runs': {
    verdict: 'shed',
    columns: ['triggered_by_user_id'],
    reason:
      "An execution record of a workspace automation, not the user's content. " +
      "`ON DELETE SET NULL` is the schema's documented intent — NULL is the " +
      '"system-triggered" sentinel, so a shed run reads as system-triggered rather ' +
      'than as a dangling id. The column is filled only for a run started by hand; ' +
      'every other person a run names is in what its trigger handed it, and those ' +
      'values are emptied apart (`account-purge-run-people.ts`). The retry of a run ' +
      'started from no organisation also keeps who started the first one, inside its ' +
      'trigger data where no foreign key reaches: the erasure removes that id ' +
      '(`account-purge-run-starter.ts`), and the next retry reads no record.',
  },
  'system.automation_pauses': {
    verdict: 'shed',
    columns: ['paused_by_user_id'],
    reason:
      'A pause acts ON a workspace automation. Deleting the pause because its author ' +
      'left would silently RESUME an automation somebody deliberately stopped.',
  },
  'system.automation_approval_requests': {
    verdict: 'shed',
    columns: ['requested_by_id', 'approved_by_id'],
    reason:
      'An approval decision on a workspace automation run. `ON DELETE SET NULL` ' +
      "sheds both stamps; deleting the request would erase another approver's " +
      'decision and unblock a run nobody re-approved. A call the person asked an ' +
      'agent for is emptied, and closed if it still waits; her address among the ' +
      'approvers of any request becomes `deleted account` ' +
      '(`account-purge-held-calls.ts`).',
  },
  'system.automation_approval_votes': {
    verdict: 'shed',
    columns: ['user_id'],
    reason:
      "An approver's answer to a request requiring a quorum. `ON DELETE SET NULL` " +
      'clears the account: an answer it cast stays counted (the decision is not ' +
      'personal data, the account is), and one it never cast leaves the count the ' +
      'request can still reach. Deleting a cast vote would change a decision ' +
      'other approvers reached together.',
  },
}
