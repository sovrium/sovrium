/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Constraint classes that Sovrium maps to a DISTINCT HTTP status.
 *
 * Closed on purpose: `sanitizeError` maps this union with
 * `satisfies Record<ConstraintViolationClass, ErrorCode>`, so adding a member
 * here fails to compile until the new class is given a status. That is the
 * whole point — the previous heuristic silently answered "unique constraint"
 * for anything carrying a constraint name, and silently answered nothing at
 * all on SQLite.
 */
export type ConstraintViolationClass =
  | 'unique'
  | 'check'
  | 'foreign-key'
  | 'still-referenced'
  | 'not-null'
  | 'link-capacity'
  | 'approval-lock'

/**
 * THE client-safe wording for each constraint class. One table, no second copy.
 *
 * Never derived from the driver's own message: SQLite echoes the CHECK
 * expression and the `<table>.<column>` a NOT NULL rejection names, Postgres
 * echoes the constraint name, and drizzle wraps both in `Failed query: <SQL>
 * params: <bound values>` — all of which disclose schema, and the last of which
 * also replays the caller's own submitted values (standing rule S4).
 *
 * It lives in the DOMAIN rather than beside the HTTP sanitizer because "what may
 * we tell a client about a constraint failure" is a policy about the failure,
 * not about the transport. Two layers need it: the API boundary answers with it
 * when a driver failure reaches `sanitizeError`, and the batch write path — which
 * catches the driver error deep inside a transaction, where it must convert to a
 * typed failure immediately — answers with it there. Only the HTTP STATUS for
 * each class stays in the presentation layer.
 *
 * `satisfies Record<ConstraintViolationClass, string>` is load-bearing: adding a
 * constraint class fails to compile until it has been given wording, so a new
 * class can never fall through to echoing the driver.
 */
export const CONSTRAINT_MESSAGES = {
  unique: 'Resource already exists',
  check: 'A submitted value is not allowed by this resource',
  'foreign-key': 'A submitted value references a resource that does not exist',
  'still-referenced': 'This record is still linked from other records',
  'not-null': 'A required value is missing',
  'link-capacity': 'The linked record has no room left for another link',
  'approval-lock':
    'This record or its table is awaiting approval and cannot be written to until the approval is decided',
} satisfies Record<ConstraintViolationClass, string>

/**
 * Ways the database rejects the CALLER'S OWN INPUT — a field that does not
 * exist, or a literal it cannot parse into the column's type.
 *
 * Split out of the driver bucket because collapsing them into "infrastructure"
 * would page the operator for ordinary bad input: scanners and bots posting
 * garbage into record-id path segments produce `22P02` indefinitely, and every
 * one of those would be an alertable 500. These are client errors and map to
 * 400.
 *
 * They are NOT 404. Answering "not found" for an unparseable id would restore
 * exactly the disguise this module exists to remove — the fault stops being
 * reported as OUR failure without pretending the resource is absent.
 */
export type CallerInputRejectionClass = 'undefined-column' | 'data-exception'

/**
 * Where a thrown value came from, relative to the database driver.
 *
 * - `constraint` — the driver rejected the statement against a declared rule,
 *   and we recognise WHICH rule. Caller error.
 * - `caller-input` — the driver rejected the caller's own field name or value.
 *   Caller error (400), not an operator fault.
 * - `operator` — the driver raised, and it is not the caller's fault (dropped
 *   table, connection loss, resources exhausted) OR we do not recognise the
 *   code at all. This MUST surface as 500 so monitoring alerts, and must never
 *   be disguised as a 404. The unmatched-code DEFAULT lands here deliberately:
 *   an unknown failure belongs on the safe, alertable side.
 * - `trigger-refusal` — a trigger the app declared refused the write with its
 *   own raised sentence (`message`, already cut to what the writer receives).
 *   Caller-facing (400): it is how the operator says why a write is refused.
 * - `application` — the value never came from the driver at all. It is one of
 *   Sovrium's own semantic failures (absent record, permission denial, empty
 *   payload) and the caller decides what it means.
 */
export type DriverFailure =
  | { readonly origin: 'constraint'; readonly violation: ConstraintViolationClass }
  | { readonly origin: 'caller-input'; readonly rejection: CallerInputRejectionClass }
  | { readonly origin: 'operator' }
  | { readonly origin: 'trigger-refusal'; readonly message: string }
  | { readonly origin: 'application' }
