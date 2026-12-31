/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { EvalScenario } from '../eval-scenario'

/**
 * The same scenario asked in French: id `<id>-fr`, the French request, and
 * whatever the language changes. The project is the app as a French owner who
 * built it through the desktop has it (DEC-1977 point 5): kinds of thing,
 * details and choices carry French labels and values, machine `name`s stay.
 * The expectations and the reference follow those labels and values, and a
 * reply is judged in French. The budgets are the English scenario's. A
 * scenario that gives no `project` keeps the English app: the cross-language
 * case (`remove-empty-detail-fr`).
 */
export const inFrench = (
  english: EvalScenario,
  french: Pick<EvalScenario, 'request'> &
    Partial<Pick<EvalScenario, 'project' | 'expect' | 'reference' | 'chooses' | 'answers'>>
): EvalScenario => ({ ...english, ...french, id: `${english.id}-fr` })
