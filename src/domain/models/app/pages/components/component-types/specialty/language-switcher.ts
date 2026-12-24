/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { coreFields } from '../modules/core'
import { visibilityFields } from '../modules/visibility'

export const LanguageSwitcherTypeLiteral = Schema.Literal('language-switcher')

/**
 * What the menu's trigger reads for the language shown: its name (`English`)
 * or its code (`EN`). The rows of the opened menu keep the names either way,
 * and the trigger's accessible name always holds both, code first.
 */
const LanguageSwitcherTriggerLabelSchema = Schema.Literals(['name', 'code']).annotate({
  defaultNote: 'name',
  description:
    'What the menu trigger reads for the current language: its name, such as English, or its code, such as EN. The menu rows keep the names.',
})

export const languageSwitcherFields = {
  ...coreFields,
  ...visibilityFields,
  triggerLabel: Schema.optional(LanguageSwitcherTriggerLabelSchema),
} as const
