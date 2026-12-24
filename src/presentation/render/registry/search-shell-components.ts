/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Static SSR search-shell dispatcher for `search-input`, in both roles.
 *
 * Both render a plain server-side `<input type="search">` rather than an
 * island, and both read TOP-LEVEL schema fields — siblings of `props`, not
 * entries inside it — so they share the `component[...]` lookup contract used
 * by the other top-level-fielded components (textarea, time-picker, …). See
 * the `pickFromComponent` doc-comment in `island-form-components.tsx`.
 *
 * Split out of `interactive-components.ts` to keep that registry under its
 * size ceiling; spread back into it so the dispatch table stays single-source.
 */

import {
  resolveInterpreterString,
  resolveTranslationPattern,
} from '@/domain/models/app/languages/translation-resolver'
import { recordSearchBoxGroups } from '@/domain/models/app/pages/record-search-box-service'
import * as Renderers from '../elements'
import { resolvePageSearchWords } from '../elements/search-input-renderers'
import type { ComponentRegistry } from './component-dispatch-config'

/**
 * `scope: records`: the page search shell over records, one group per table she
 * may read, each headed by its label in the page language; the others are never named.
 */
/** The tables the resolver stamped as open to this reader, or none when it never judged the box. */
const judgedTablesOf = (component: unknown): readonly string[] => {
  const stamped = (component as { readonly _searchTables?: unknown } | undefined)?._searchTables
  return Array.isArray(stamped) ? stamped.filter((name) => typeof name === 'string') : []
}

/** The words a records box's read notices say: paused, retry, failed, rate limited. */
const RECORD_SEARCH_NOTICE_KEYS = [
  'datatable.updatingPaused',
  'datatable.retry',
  'datatable.loadFailed',
  'rateLimit.message',
  'rateLimit.retry',
] as const

const renderRecordSearch = (
  config: Parameters<NonNullable<ComponentRegistry['search-input']>>[0]
): ReturnType<NonNullable<ComponentRegistry['search-input']>> => {
  const { elementProps, component, currentLang, languages, tables } = config
  const translate = (text: string) =>
    resolveTranslationPattern(text, currentLang ?? languages?.default ?? 'en', languages)
  return Renderers.renderPageSearch({
    props: elementProps,
    placeholder:
      component?.placeholder ??
      resolveInterpreterString('search.placeholder', currentLang, languages),
    words: resolvePageSearchWords(currentLang, languages),
    // The tables the resolver judged the search answers this reader (`_searchTables`); none unjudged.
    groups: recordSearchBoxGroups(tables ?? [], judgedTablesOf(component), translate),
    // The read notices' words: the engine's own, resolved in the page language.
    strings: Object.fromEntries(
      RECORD_SEARCH_NOTICE_KEYS.map((key) => [
        key,
        resolveInterpreterString(key, currentLang, languages),
      ])
    ),
  })
}

export const searchShellComponents: ComponentRegistry = {
  // ONE entry for both search scopes: the registry is keyed by `type`, and
  // `searchInput` + `pageSearch` are now one `search-input` type whose `scope`
  // names the mechanism.
  //
  // A box that declares `publishes: { bindTo, param }` instead (no scope)
  // takes the same shell; the renderer stamps the channel on its `<input>`,
  // where the vanilla runtime (`search-input-publisher.ts`) sends each
  // debounced query on the channel.
  //
  // `scope: 'page'` is the static-public-pages search shell. `placeholder` and
  // `maxResults` are serialized into the `data-island-props` JSON so the React
  // island can pick them up after hydration.
  //
  // A box declares `scope: page` or `publishes` (one of the two, at load).
  // The fallback is the publishing box rather than a throw: a renderer is not
  // a validation seam, and drawing the lighter of the two loses least.
  'search-input': (config) => {
    const { elementProps, component, currentLang, languages } = config
    const defaultPlaceholder = resolveInterpreterString(
      'search.placeholder',
      currentLang,
      languages
    )
    if (component?.scope === 'records') {
      return renderRecordSearch(config)
    }
    if (component?.scope === 'page') {
      const placeholder = component.placeholder ?? defaultPlaceholder
      const { maxResults } = component
      // `index: 'session'` asks the server per query instead of reading the
      // static public index; anything else — including an omitted key — is
      // the public index.
      const sessionIndex = component.index === 'session'
      return Renderers.renderPageSearch({
        props: elementProps,
        placeholder,
        maxResults,
        sessionIndex,
        words: resolvePageSearchWords(currentLang, languages),
      })
    }
    const minQueryLength = component?.minQueryLength
    return Renderers.renderSearchInput({
      props: elementProps,
      minQueryLength,
      defaultPlaceholder,
      defaultLabel: resolveInterpreterString('search.label', currentLang, languages),
      placeholder: component?.placeholder,
      publishes: component?.publishes,
    })
  },
}
