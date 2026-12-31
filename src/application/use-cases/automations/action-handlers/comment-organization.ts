/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { logError } from '@/infrastructure/logging/logger'
import { commentFailure, commentTargetOf } from './comment-actor'
import { inRecordOrganization } from './record/record-organization'
import { refusedOnceErasing } from './record/step-organization'
import { recordProp } from './shared'
import type { ActionHandler } from './shared'

/**
 * `handler`, a step that writes in a record's thread, run in the organisation of
 * that record when its automation serves every one: the comment is filed there,
 * where the record's people read it, and what it starts works there too. The
 * step names no organisation, since its record says which. Every other run is
 * already in its own. Once the organisation is being erased, the step answers
 * what one naming it does.
 */
export const inThreadOrganization =
  (operator: Parameters<typeof commentTargetOf>[0], handler: ActionHandler): ActionHandler =>
  (action, app, automation, runContext) => {
    const target = commentTargetOf(operator, app, recordProp(action, 'props') ?? {})
    if ('status' in target) return handler(action, app, automation, runContext)
    const record = { tableName: target.table.name, recordId: target.recordId }
    return inRecordOrganization(app, record, runContext, (within) =>
      refusedOnceErasing(action, handler(action, app, automation, within))
    ).pipe(
      Effect.catch((cause) =>
        Effect.sync(() => {
          logError(`[automations] comment.${operator} could not read its record`, cause)
          return commentFailure(operator, 'the record could not be read')
        })
      ),
      Effect.withSpan('automations.in-thread-organization', { attributes: { operator } })
    )
  }
