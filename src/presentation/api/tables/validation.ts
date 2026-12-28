/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Validation Module Exports
 */

export {
  FieldValidationError,
  formatValidationError,
  provideValidationContext,
} from '../middleware/validation'

export {
  judgeAttachmentReferencesOfRows,
  validateAttachmentCounts,
} from '@/application/use-cases/tables/field-rules'

export {
  validateMultiSelectOptions,
  validateMultiSelectSelectionLimits,
} from '@/application/use-cases/tables/multi-select-rules'

export { validateRelationshipLinkLimits } from '@/application/use-cases/tables/relationship-rules'

export { validateSingleSelectOptions } from '@/application/use-cases/tables/single-select-rules'

export {
  checkRecordUpdateValues,
  undeclaredFieldMessage,
  validateRecordCreation,
} from '@/application/use-cases/tables/record-rules'
