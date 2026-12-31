/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import {
  resolveInterpreterString,
  resolveInterpreterStringOverrides,
} from '@/domain/models/app/languages/translation-resolver'
import type { DrawerFieldLocale } from '@/presentation/render/props/resolve-record-drawer-fields'

/**
 * A required entry's refusal in the page language — the form's own words
 * (`form.requiredNamed`, filled with the entry's label). Stamped only where
 * they differ from the island's English, so an English page's payload is
 * unchanged.
 */
export function withRequiredWords(entry: unknown, locale: DrawerFieldLocale): unknown {
  if (!isRecord(entry)) return entry
  const { required, name, label } = entry
  if (required !== true) return entry
  const shown = typeof label === 'string' ? label : String(name)
  const requiredMessage = fillPlaceholders(
    resolveInterpreterString('form.requiredNamed', locale.currentLang, locale.languages),
    { label: shown }
  )
  return requiredMessage === `${shown} is required` ? entry : { ...entry, requiredMessage }
}

/** A people entry's name while it names nobody (`picker.nobody`), where it differs from English. */
function withNobodyName(
  entry: Readonly<Record<string, unknown>>,
  shown: string,
  locale: DrawerFieldLocale
): unknown {
  const nobodyName = fillPlaceholders(
    resolveInterpreterString('picker.nobody', locale.currentLang, locale.languages),
    { label: shown }
  )
  return nobodyName === `${shown}, nobody` ? entry : { ...entry, nobodyName }
}

/**
 * A link entry's words in the page language: its picker's (`picker.*`, and the
 * remove button of a linked record, `fileUpload.removeNamed`), and its Clear control's — the caption
 * (`form.clear`) and the accessible name (`recordDrawer.clearRelation`, filled
 * with the entry's label). Stamped only where they differ from the island's
 * English, so an English page's payload is unchanged. A people entry carries its
 * name while it names nobody.
 */
export function withLinkWords(entry: unknown, locale: DrawerFieldLocale): unknown {
  if (!isRecord(entry)) return entry
  const { type, name, label } = entry
  const shown = typeof label === 'string' ? label : String(name)
  if (type === 'user') return withNobodyName(entry, shown, locale)
  if (type !== 'relationship') return entry
  const resolve = (key: string) =>
    resolveInterpreterString(key, locale.currentLang, locale.languages)
  const clearLabel = resolve('form.clear')
  const clearName = fillPlaceholders(resolve('recordDrawer.clearRelation'), { label: shown })
  const pickerWords = resolveInterpreterStringOverrides(
    ['picker.', 'fileUpload.removeNamed'],
    locale.currentLang,
    locale.languages
  )
  const showName = fillPlaceholders(resolve('recordDrawer.showOptions'), { label: shown })
  return {
    ...entry,
    ...(showName === `Show ${shown} options` ? {} : { showOptionsName: showName }),
    ...(clearLabel === 'Clear' ? {} : { clearLabel }),
    ...(pickerWords === undefined ? {} : { pickerWords }),
    ...(clearName === `Clear ${shown}` ? {} : { clearName }),
  }
}
