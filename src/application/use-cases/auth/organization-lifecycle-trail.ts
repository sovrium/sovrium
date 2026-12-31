/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { auditEntryFor, emitAuditEvent } from '@/application/use-cases/admin/audit-log-emit'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import { authorActor } from './record-user-acts'
import type { EmitAuditInput } from '@/application/use-cases/admin/audit-log-emit'
import type { AuditTransport } from '@/domain/models/api/admin/audit-log/entry'
import type { Actor } from '@/domain/models/api/admin/envelope/actor'

/** Who opened, closed or erased an organisation: a person, an automation, or the operator's shell. */
export type LifecycleAuthor =
  | { readonly kind: 'user'; readonly userId: string }
  | { readonly kind: 'automation'; readonly automation: string }
  | { readonly kind: 'operator' }

type LifecycleMoment = 'CREATED' | 'CLOSED' | 'ERASED'

/** The author as the audit log names her, and the way she came. An automation is named by its name. */
const authorOf = (author: LifecycleAuthor) => {
  switch (author.kind) {
    case 'user':
      return Effect.map(authorActor(author), (actor) => ({ actor, transport: 'api' as const }))
    case 'automation':
      return Effect.succeed({
        actor: { id: author.automation, type: 'automation', role: 'system' } satisfies Actor,
        transport: 'automation' as const,
      })
    case 'operator':
      return Effect.succeed({
        actor: { id: null, type: 'system', role: 'operator' } satisfies Actor,
        transport: 'cli' as const,
      })
  }
}

/**
 * The line of one moment of an organisation's life. It names the
 * organisation by its id alone: its name and its people are erased with it,
 * and the audit log is not.
 */
const lineOf = (moment: LifecycleMoment, organizationId: string, author: LifecycleAuthor) =>
  Effect.map(
    authorOf(author),
    ({ actor, transport }: { readonly actor: Actor; readonly transport: AuditTransport }) =>
      ({
        action: AUDIT_ACTIONS[`ORGANIZATION_${moment}`],
        actor,
        resourceId: organizationId,
        severity: moment === 'CREATED' ? 'info' : 'critical',
        result: 'success',
        transport,
      }) satisfies EmitAuditInput
  )

/** Write the line of an opening, once it is open. */
export const recordOpening = Effect.fn('auth.record-organization-opening')(function* (
  organizationId: string,
  author: LifecycleAuthor
) {
  yield* emitAuditEvent(yield* lineOf('CREATED', organizationId, author))
})

/**
 * The line of a closing or of an erasure, for the repository to write in the
 * transaction that closes or erases: neither may stand without it.
 */
export const lifecycleLine = Effect.fn('auth.organization-lifecycle-line')(function* (
  moment: 'CLOSED' | 'ERASED',
  organizationId: string,
  author: LifecycleAuthor
) {
  return yield* auditEntryFor(yield* lineOf(moment, organizationId, author))
})
