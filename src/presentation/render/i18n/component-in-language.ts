/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useContext } from 'react'
import { languageEntryOf, propsInLanguage } from '@/domain/models/app/pages/component-i18n-service'
import { shownLanguageEntries } from '@/domain/models/app/pages/page-languages-service'
import { PagePublishedLanguagesContext } from '@/presentation/render/page/page-alternates'
import { componentField, rewriteComponent } from '../resolve/component-rewrite'
import type { Languages } from '@/domain/models/app/languages'
import type { Component } from '@/domain/models/app/pages/components'

/**
 * A component as drawn in the page's language, read before anything else of it.
 *
 * Its `i18n.<lang>` entry decides two things: `hidden` leaves the component and
 * everything inside it out (`undefined`), and `props` replace the component's
 * own props of the same name, whole, before any class is built, so a
 * per-language `className`, `src`, `alt` or `href` goes through every check and
 * every builder the component's own does. The `i18n` entries of a language the
 * page is not published in are dropped, so a draft's copy never travels in the
 * page's switching data.
 */
export const useComponentInLanguage = (
  component: Component,
  currentLang: string | undefined,
  languages: Languages | undefined
): Component | undefined => {
  const published = useContext(PagePublishedLanguagesContext)
  const entry = languageEntryOf(component, currentLang)
  if (entry?.hidden === true) return undefined
  const i18n = componentField(component, 'i18n')
  const shown =
    i18n === undefined || published === undefined
      ? {}
      : { i18n: shownLanguageEntries(i18n, published, languages, currentLang) }
  const own = entry?.props === undefined ? {} : { props: propsInLanguage(component.props, entry) }
  return Object.keys(shown).length + Object.keys(own).length === 0
    ? component
    : rewriteComponent(component, { ...own, ...shown })
}
