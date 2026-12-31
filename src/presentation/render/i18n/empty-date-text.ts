/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { pageDatePattern } from '@/domain/kernel/format/page-date-text'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import type { Languages } from '@/domain/models/app/languages'

/**
 * What an empty date box shows: how to write a day on the page (`DD/MM/YYYY`,
 * `JJ/MM/AAAA` in French). The page's locale gives the order, as it does for
 * the day the box then holds; the letters are the page language's
 * (`datePicker.dayLetters`).
 */
export const emptyDateText = (
  pageLang: string | undefined,
  languages: Languages | undefined
): string => {
  const lang = pageLang ?? languages?.default
  const letters = resolveInterpreterString('datePicker.dayLetters', lang, languages)
  return pageDatePattern(lang ?? 'en-US', letters)
}
