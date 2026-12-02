/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { primaryPagePath } from '@/domain/kernel/matching/localized-path'
import { mountHref } from '@/domain/models/app/admin/mount-hrefs'
import { findDeclaredLanguageCode } from '@/domain/models/app/languages/language-detection'
import { resolveTranslationPattern } from '@/domain/models/app/languages/translation-resolver'
import { pagesLinkingTo } from '@/domain/models/app/pages/backlinks-index-service'
import { checkPageAccess } from '@/domain/models/app/pages/page-access-check'
import { isPagePublishedIn } from '@/domain/models/app/pages/page-languages-service'
import { findDeclaredPageAcrossLanguagePasses } from '@/domain/models/app/pages/page-path-resolvability'
import { redirectTargetInRequestLanguage } from '@/domain/models/app/pages/redirect-target-language-service'
import { evaluateEmbeddedFormRefsAccess } from '@/presentation/render/forms/form-ref-access-check'
import { resolvePageLanguage } from '@/presentation/render/page/page-lang-resolver'
import { navLabelOfPage } from '@/presentation/render/page/palette-nav-pages'
import { expandMatchedPageReferences } from '@/presentation/render/resolve/component-reference-expansion'
import { signingPageAdmitted } from '@/presentation/render/resolve/signing-context-resolver'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'

/**
 * Resolve every `backlinks` component on the page into the entries this
 * reader may see, as a render-time `backlinkEntries` field the renderer draws.
 *
 * ─── WHO SEES WHICH PAGE ──────────────────────────────────────────────────
 *
 * The linking pages come from the app's link index (`backlinks-index-service`,
 * built once per loaded config). Each is then judged with the functions the
 * page route itself asks before it draws a page: `checkPageAccess` on its
 * `access`, `evaluateEmbeddedFormRefsAccess` on the forms it embeds, its
 * publication in the language the route would serve it in, and the signing-page gate (a flow's
 * signing page is never an ordinary page). A page refused by any of them is
 * dropped HERE, before anything about it is put in the tree: no entry, no
 * count, no placeholder, so nothing about it reaches the HTML, an island's
 * props or a partial response.
 *
 * When no entry is left the component is REMOVED from the tree, so nothing
 * at all is drawn: no heading, no empty list. A reader cannot tell « nobody
 * links here » from « nobody she may see links here ».
 *
 * The link's own visibility inside the linking page is deliberately not
 * judged (see the manual): a page she may open is listed.
 */

/** One entry of a « Linked from » list: the linking page's name and its address. */
export interface BacklinkEntry {
  readonly label: string
  readonly href: string
}

/** The render-time field this pass attaches to a `backlinks` component. */
export const BACKLINK_ENTRIES_KEY = 'backlinkEntries'

/** What the pass reads about the request beside the page. */
export interface BacklinksContext {
  readonly app: App
  readonly session: SessionInfo | undefined
  /** The path the page was resolved from (a mount's base already stripped). */
  readonly path: string
  /** The language the browser asked for, when the app detects it. */
  readonly detectedLanguage: string | undefined
  /** The `/{lang}/` prefix the request carried, when it carried one. */
  readonly urlLanguage: string | undefined
  readonly basePath: string | undefined
}

/**
 * The language the route would serve `linker` in: the URL prefix, else the
 * page's own `meta.lang`, else the detected language. Its publication is
 * judged, and its name read, in that language.
 */
const servedLanguageOf = (linker: Page, at: BacklinksContext): string =>
  resolvePageLanguage(linker, at.app.languages, at.detectedLanguage, at.urlLanguage).lang

const isBacklinks = (value: unknown): boolean => isRecord(value) && value['type'] === 'backlinks'

/** Whether `value` holds a `backlinks` component anywhere — nearly every page does not. */
const holdsBacklinks = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(holdsBacklinks)
  if (!isRecord(value)) return false
  return isBacklinks(value) || Object.values(value).some(holdsBacklinks)
}

/** Whether the reader may open `linker`, asked exactly as the page route asks it. */
const readerMayOpen = (linker: Page, at: BacklinksContext): boolean => {
  const { app, session } = at
  if (!checkPageAccess(linker.access, app, session).allowed) return false
  if (!isPagePublishedIn(linker, app.languages, servedLanguageOf(linker, at))) return false
  if (!signingPageAdmitted(linker, { app })) return false
  // The route judges the forms of the page as drawn, its templates inlined.
  const drawn = expandMatchedPageReferences({ page: linker }, app.components)?.page ?? linker
  return evaluateEmbeddedFormRefsAccess(app, drawn, session) !== 'denied'
}

/** The address of `linker` in the request's language, under the mount's base. */
const addressOf = (linker: Page, at: BacklinksContext): string => {
  const code = findDeclaredLanguageCode(at.app.languages, at.urlLanguage)
  const own = primaryPagePath(linker.path, code)
  const inLanguage =
    code === undefined ? own : redirectTargetInRequestLanguage(at.app, own, `/${code}${at.path}`)
  const base = at.basePath ?? ''
  return base === '' ? inLanguage : mountHref(base, inLanguage)
}

/** The name of `linker`: its navigation label, else its title, else its name. */
const labelOf = (linker: Page, at: BacklinksContext): string => {
  const { app } = at
  const lang = servedLanguageOf(linker, at)
  const label = navLabelOfPage(app, linker, lang)
  if (label !== undefined) return label
  const title = linker.meta?.title
  if (typeof title === 'string' && title !== '') {
    return resolveTranslationPattern(title, lang, app.languages)
  }
  return linker.name ?? primaryPagePath(linker.path)
}

/** The entries the reader may see on the page `at.path` resolves to. */
const backlinkEntriesFor = (at: BacklinksContext): readonly BacklinkEntry[] => {
  const target = findDeclaredPageAcrossLanguagePasses(at.app, at.path)
  if (target === undefined) return []
  return pagesLinkingTo(at.app, target.page, target.params)
    .filter((linker) => readerMayOpen(linker, at))
    .map((linker) => ({ label: labelOf(linker, at), href: addressOf(linker, at) }))
}

/** `value` with each `backlinks` component given its entries, or removed when it has none. */
const transform = (value: unknown, entries: readonly BacklinkEntry[]): unknown => {
  if (Array.isArray(value)) {
    return value
      .filter((entry) => entries.length > 0 || !isBacklinks(entry))
      .map((entry) => transform(entry, entries))
  }
  if (!isRecord(value)) return value
  const mapped = Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, transform(child, entries)])
  )
  return isBacklinks(value) ? { ...mapped, [BACKLINK_ENTRIES_KEY]: entries } : mapped
}

/**
 * The page with every `backlinks` component resolved for this reader. A page
 * that places none is returned by reference, unread.
 */
export const resolvePageBacklinks = (page: Page, at: BacklinksContext): Page => {
  if (!holdsBacklinks(page.components) && !holdsBacklinks(page.layout)) return page
  const entries = backlinkEntriesFor(at)
  return {
    ...page,
    ...(page.components !== undefined
      ? { components: transform(page.components, entries) as Page['components'] }
      : {}),
    ...(page.layout !== undefined
      ? { layout: transform(page.layout, entries) as Page['layout'] }
      : {}),
  }
}
