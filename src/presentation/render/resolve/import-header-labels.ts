/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words an import recognises the values of a choice by: each option's
 * label, in every language the app declares.
 */

import {
  IMPORT_OPTION_LABELS_KEY,
  optionLabelsInEveryLanguage,
  type OptionLabelCandidates,
} from '@/domain/models/app/auth/console-table-view-service'
import { resolveTranslationPattern } from '@/domain/models/app/languages/translation-resolver'
import { keyOf } from './component-rewrite'
import type { Languages } from '@/domain/models/app/languages'

/**
 * Each offered field's metadata joined by its options' labels in every
 * language the app declares, by option value (`optionLabels`) — read from the
 * table's own options, and from those a table the console carries holds
 * ({@link IMPORT_OPTION_LABELS_KEY}) — so a CSV value spelling an option by its
 * label in any of those languages finds that option.
 */
export function withOptionLabels(
  fieldMeta: Readonly<Record<string, unknown>>,
  table: Readonly<{ readonly fields: ReadonlyArray<unknown> }>,
  offered: readonly string[],
  languages: Languages | undefined
): Readonly<Record<string, unknown>> {
  const codes = languages?.supported.map((language) => language.code) ?? []
  const translators = codes.map(
    (code) => (text: string) => resolveTranslationPattern(text, code, languages)
  )
  const own = optionLabelsInEveryLanguage(
    table.fields,
    translators.length > 0 ? translators : [(text: string) => text]
  )
  const carried = keyOf(table, IMPORT_OPTION_LABELS_KEY) as OptionLabelCandidates | undefined
  return Object.fromEntries(
    Object.entries(fieldMeta).map(([name, meta]) => {
      const byValue = [own[name], carried?.[name]].flatMap((labels) => Object.entries(labels ?? {}))
      if (!offered.includes(name) || byValue.length === 0) return [name, meta]
      const optionLabels = byValue.reduce<Readonly<Record<string, readonly string[]>>>(
        (merged, [value, labels]) => ({
          ...merged,
          [value]: [...new Set([...(merged[value] ?? []), ...labels])],
        }),
        {}
      )
      return [name, { ...(meta as object), optionLabels }]
    })
  )
}
