/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  buildPendingLabelAttribute,
  PENDING_LABEL_ATTR,
} from '@/presentation/render/elements/button-pending-label'
import type { Languages } from '@/domain/models/app/languages'

/** The attribute an awaited automation button reads when its run outlasts the request. */
const STARTED_LABEL_ATTR = 'data-on-started-message'

/**
 * An alert dialog's confirm `automation` action with the words its button needs
 * in the page language, resolved here as a page button's are: the pending word
 * (the action's own `pendingLabel`, else the built-in one) and, for an awaited
 * run, the words shown when it outlasts the request. Any other action is
 * returned as it came.
 */
export function withConfirmActionWords(
  action: unknown,
  lang: { readonly currentLang?: string; readonly languages?: Languages }
): unknown {
  const record = action as Readonly<Record<string, unknown>> | undefined
  if (record?.['type'] !== 'automation') return action
  const words = buildPendingLabelAttribute(record, lang)
  const pending = words[PENDING_LABEL_ATTR]
  const started = words[STARTED_LABEL_ATTR]
  return {
    ...record,
    ...(pending === undefined ? {} : { pendingLabel: pending }),
    ...(started === undefined ? {} : { startedMessage: started }),
  }
}
