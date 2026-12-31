/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import type { Form } from '@/domain/models/app/forms'
import type { Languages } from '@/domain/models/app/languages'

/**
 * « Takes about 6 minutes » (« Environ 6 minutes »), the author's estimate a
 * form declares in `display.timeToComplete` (`6m`), in the page language; none
 * when the form declares no estimate. The engine measures nothing.
 */
export const durationSentenceOf = (
  form: Readonly<Form>,
  lang: string,
  languages: Languages | undefined
): string | undefined => {
  const declared = form.display?.timeToComplete
  if (declared === undefined) return undefined
  const minutes = Number.parseInt(declared, 10)
  return minutes === 1
    ? resolveInterpreterString('form.timeToCompleteMinute', lang, languages)
    : resolveInterpreterString('form.timeToCompleteMinutes', lang, languages)
        .split('{count}')
        .join(String(minutes))
}
