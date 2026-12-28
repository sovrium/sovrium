/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, type Effect } from 'effect'
import type { DatabaseError } from '@/domain/errors'

/**
 * One run of a repeating template: its table, its template, the minute its
 * cron named and, in an app serving organisations, the one it runs for.
 */
export interface TemplateRunSlot {
  readonly tableName: string
  readonly templateName: string
  readonly scheduledAt: Date
  readonly organizationId?: string
}

/**
 * The repeat ledger of record templates. A slot is claimed by inserting its
 * row only if absent; the claim and the record the run creates are made in
 * one transaction (`RecordWriteUnit`), so a slot creates its record once
 * whoever ticks, and a run that fails leaves no claim behind.
 */
export class TemplateRunRepository extends Context.Service<
  TemplateRunRepository,
  {
    /** Claim `slot`: `true` when this call inserted its row, `false` when it was already run. */
    readonly claim: (slot: TemplateRunSlot) => Effect.Effect<boolean, DatabaseError>
    /** Record the id of the record a claimed slot created. */
    readonly attach: (
      slot: TemplateRunSlot & { readonly recordId: string }
    ) => Effect.Effect<void, DatabaseError>
  }
>()('TemplateRunRepository') {}
