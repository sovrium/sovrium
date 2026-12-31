/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The refusal of a name two or more kinds of thing are shown under, naming
 * each as it is told from the others, so the call can be sent again with one.
 */

import { entitiesNamed, type AppParts } from './edit-operation-app-parts-service'
import type { EditPlan } from './edit-operation-plan-service'

/** The refusal when `said` names several kinds of thing; `undefined` when it names one or none. */
export const severalKinds = (parts: AppParts, said: string): EditPlan | undefined => {
  const names = entitiesNamed(parts, said).map(({ display }) => display)
  if (names.length < 2) return undefined
  const listed = `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`
  return {
    kind: 'answer',
    result: {
      status: 'refused',
      reason: 'ambiguous-name',
      summary: `"${said.trim()}" names ${listed}. Call again with the one meant. Nothing was changed.`,
      suggestions: names,
    },
  }
}
