/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { EN, type EditorCopy } from './en'
import { FR } from './fr'

export type { EditorCopy } from './en'

/** The interface languages at launch ([internal ref] point 3). */
export type EditorLocale = 'en' | 'fr'

export const EDITOR_LOCALES: readonly EditorLocale[] = ['en', 'fr']

const COPY: Readonly<Record<EditorLocale, EditorCopy>> = { en: EN, fr: FR }

/** The editor's words in one language. */
export const copyFor = (locale: EditorLocale): EditorCopy => COPY[locale]

/** The computer's language at first launch: French when it says so, English otherwise. */
export const localeOf = (languages: readonly string[]): EditorLocale =>
  languages[0]?.toLowerCase().startsWith('fr') === true ? 'fr' : 'en'
