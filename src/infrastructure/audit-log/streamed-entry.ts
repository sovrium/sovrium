/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every audit-log entry also reaches the operator's SIEM, under its action
 * name, as its actor and outcome only, through the publisher of the runtime
 * the write runs in (`security-event-stream.ts`; a no-op when no destination
 * is set). Its metadata never leaves the instance. Called once the entry is
 * stored: the SIEM mirrors the audit log, never an entry it refused.
 */

import { Effect } from 'effect'
import { SecurityEventPublisher } from '@/infrastructure/telemetry/security-events/security-event-stream'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'

export const streamedEntry = (entry: Readonly<AuditLogEntry>): Effect.Effect<void> =>
  Effect.map(SecurityEventPublisher, (publisher) =>
    publisher.publish({
      name: entry.action,
      outcome: entry.result === 'success' ? 'success' : 'failure',
      userId: entry.actor.id ?? undefined,
      email: entry.actor.email,
      role: entry.actor.role,
      surface: entry.transport,
    })
  )
