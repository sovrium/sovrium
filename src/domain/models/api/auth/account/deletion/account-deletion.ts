/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { email, looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'

/**
 * Account deletion and pending-erasure wire contracts: `POST /api/account/delete`
 * (GDPR Art. 17) and `GET /api/account/pending-erasure`. Split out of
 * `account.ts`, which re-exports them, so its importers are unchanged.
 */

// ============================================================================
// Account Deletion Schemas
// ============================================================================

/**
 * Account delete — confirm request shape
 *
 * `{ confirm: true }` schedules the account for erasure. The literal-`true`
 * requirement is an explicit anti-fat-finger confirmation.
 */
export const accountDeleteConfirmRequestSchema = Schema.Struct({
  confirm: Schema.Literal(true).annotate({
    description: 'Explicit confirmation that the account should be scheduled for erasure',
  }),
}).annotate({ identifier: 'AccountDeleteConfirmRequest' })

/**
 * Account delete — cancel request shape
 *
 * `{ cancel: true }` cancels a pending erasure during the grace window.
 */
export const accountDeleteCancelRequestSchema = Schema.Struct({
  cancel: Schema.Literal(true).annotate({
    description: 'Explicit request to cancel a pending account erasure',
  }),
}).annotate({ identifier: 'AccountDeleteCancelRequest' })

/**
 * Account delete request schema
 *
 * Body of `POST /api/account/delete`. A discriminated union — exactly one of a
 * confirm-shape or a cancel-shape. A body matching neither is rejected `400`.
 */
export const accountDeleteRequestSchema = Schema.Union([
  accountDeleteConfirmRequestSchema,
  accountDeleteCancelRequestSchema,
]).annotate({ identifier: 'AccountDeleteRequest' })

/**
 * Account delete — scheduled response shape
 *
 * Returned `202 Accepted` when `{ confirm: true }` schedules an erasure.
 */
export const accountDeleteScheduledResponseSchema = Schema.Struct({
  status: Schema.Literal('scheduled').annotate({ description: 'Erasure has been scheduled' }),
  scheduledErasureAt: looseIsoDateTime({
    description: 'ISO 8601 timestamp the account will be hard-deleted (now + grace period)',
  }),
  gracePeriodDays: Schema.Literal(7).annotate({
    description: 'Number of days the erasure can still be cancelled',
  }),
  cancellable: Schema.Literal(true).annotate({
    description: 'Whether the scheduled erasure can still be cancelled',
  }),
}).annotate({ identifier: 'AccountDeleteScheduledResponse' })

/**
 * Account delete — cancelled response shape
 *
 * Returned `200 OK` when `{ cancel: true }` clears a pending erasure.
 */
export const accountDeleteCancelledResponseSchema = Schema.Struct({
  status: Schema.Literal('cancelled').annotate({
    description: 'A pending erasure has been cancelled',
  }),
}).annotate({ identifier: 'AccountDeleteCancelledResponse' })

/**
 * Account delete response schema
 *
 * Response of `POST /api/account/delete` — a union of the scheduled (`202`) and
 * cancelled (`200`) response shapes.
 */
export const accountDeleteResponseSchema = Schema.Union([
  accountDeleteScheduledResponseSchema,
  accountDeleteCancelledResponseSchema,
]).annotate({ identifier: 'AccountDeleteResponse' })

// ============================================================================
// Pending-Erasure Read Schemas
// ============================================================================

/**
 * Pending-erasure — one item
 *
 * The caller's OWN scheduled erasure, surfaced by `GET
 * /api/account/pending-erasure`. There is exactly one item while an erasure is
 * scheduled (`scheduledErasureAt` is set on the `auth.user` row), and the
 * collection is empty otherwise. The shape is a rows envelope so a `table`
 * can bind to it via `dataSource.system`, read again after a write of the page
 * (the GDPR pending-erasure list the consoles-as-config conversion needs).
 *
 * `requestedAt` is DERIVED, not stored: scheduling always sets
 * `scheduledErasureAt = requestedAt + gracePeriodDays`, so the request moment is
 * recovered as `scheduledErasureAt − gracePeriodDays` (the `auth.user` table
 * carries no separate request-timestamp column).
 *
 * `email` is the caller's OWN address. The pending erasure is always the
 * requester's own account (the read is session-bound — there is no client-supplied
 * id), so surfacing it is not a PII leak; it lets the GDPR pending-erasure
 * data-table bind a `{ field: 'email' }` column that names whose account is on its
 * way out.
 */
export const accountPendingErasureItemSchema = Schema.Struct({
  id: Schema.String.annotate({
    description:
      "The caller's user id: a stable row id so a table system binding (idKey) and refetch can key off it",
  }),
  email: email({
    description:
      "The caller's OWN email address. It is session-bound (not a PII leak), so the pending-erasure table can render whose account is scheduled for erasure",
  }),
  scheduledErasureAt: looseIsoDateTime({
    description:
      'ISO 8601: when the account will be hard-deleted (end of the grace window); the date a relative-time column renders as "dans N j"',
  }),
  requestedAt: looseIsoDateTime({
    description: 'ISO 8601: when the erasure was requested (scheduledErasureAt − gracePeriodDays)',
  }),
  gracePeriodDays: Schema.Literal(7).annotate({
    description: 'Number of days the erasure can still be cancelled before it is purged',
  }),
}).annotate({ identifier: 'AccountPendingErasureItem' })

/**
 * Pending-erasure response schema
 *
 * Body of `GET /api/account/pending-erasure` — the caller's OWN pending erasure
 * as a `{ items }` rows envelope. Exactly one item while an erasure is scheduled;
 * an empty `items` array once it is cancelled (or was never scheduled). The
 * endpoint is session-bound (no client-supplied id → no enumeration surface);
 * an unauthenticated request is rejected `401` (the same `unauthorized` envelope
 * as the sibling export/delete handlers), never leaking another caller's state.
 */
export const accountPendingErasureResponseSchema = Schema.Struct({
  items: Schema.Array(accountPendingErasureItemSchema).annotate({
    description:
      "The caller's OWN pending erasure: exactly one item while scheduled, empty once cancelled or never requested",
  }),
}).annotate({ identifier: 'AccountPendingErasureResponse' })

// ============================================================================
// TypeScript Types
// ============================================================================

export type AccountDeleteConfirmRequest = typeof accountDeleteConfirmRequestSchema.Type
export type AccountDeleteCancelRequest = typeof accountDeleteCancelRequestSchema.Type
export type AccountDeleteRequest = typeof accountDeleteRequestSchema.Type
export type AccountDeleteScheduledResponse = typeof accountDeleteScheduledResponseSchema.Type
export type AccountDeleteCancelledResponse = typeof accountDeleteCancelledResponseSchema.Type
export type AccountDeleteResponse = typeof accountDeleteResponseSchema.Type
export type AccountPendingErasureItem = typeof accountPendingErasureItemSchema.Type
export type AccountPendingErasureResponse = typeof accountPendingErasureResponseSchema.Type
