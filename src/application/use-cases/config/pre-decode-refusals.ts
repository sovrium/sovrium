/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { reportPrototypePollutingKeys } from '@/domain/kernel/config-parsing/prototype-key-guard'
import { validateBrowserActions } from '@/domain/models/app/automations/actions/browser/browser-action-validation'
import { reportRetiredActionOperators } from '@/domain/models/app/automations/retired-operator-validation'
import { expansionBoundRefusals } from '@/domain/models/app/automations/step-expansion-bound-service'
import { validateFormChoiceExtras } from '@/domain/models/app/forms/form-choice-extras-validation'
import { refuseAnswerCopyRecipients } from '@/domain/models/app/forms/form-endings-validation'
import { validateFormRowsAndLimits } from '@/domain/models/app/forms/form-repeat-validation'

/**
 * The refusals a config meets before the AppSchema decode, each naming what
 * the author wrote rather than a position (`decode-app-config.ts`).
 *
 * A run expands at most 10,000 steps (`step-expansion-bound-service`): a
 * config past it is refused alone, before any other rule walks its templates.
 */
export const preDecodeRefusals = (parsed: unknown): readonly string[] => {
  const oversized = expansionBoundRefusals(parsed)
  if (oversized.length > 0) return oversized
  return [
    ...reportPrototypePollutingKeys(parsed),
    ...reportRetiredActionOperators(parsed),
    ...refuseAnswerCopyRecipients(parsed),
    // An Other choice or rating marks on a question that cannot draw them.
    ...validateFormChoiceExtras(parsed),
    ...validateFormRowsAndLimits(parsed),
    ...validateBrowserActions(parsed),
  ]
}
