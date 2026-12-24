/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { logError } from '@/infrastructure/logging/logger'
import { IslandPreloadLinks } from './island-preload-links'

/**
 * What a page's island preloads are resolved from: the island types its config
 * is known to mount, and the bundle's resolver (island types -> chunk paths
 * relative to `/assets/islands/`).
 */
export interface IslandPreloadRequest {
  readonly types: readonly string[]
  readonly resolve: (types: readonly string[]) => Promise<readonly string[]>
}

/**
 * Islands that start only once the reader uses them, mirroring `UNTIL_USED` in
 * `@/presentation/islands/runtime/island-mount-timing`: a quiet AI chat fetches
 * nothing until its panel is touched, so its code is not declared up front.
 */
const STARTED_BY_USE: ReadonlySet<string> = new Set(['ai-chat'])

/** An opening tag that hosts an island, and the type it names. */
const ISLAND_HOST = /<[a-z][^>]*?\sdata-island="([\w-]+)"[^>]*>/g

/**
 * The island types a rendered document starts with the page, read off each
 * `data-island="<type>"` host. Two kinds of host are left out because their
 * island waits (`island-mount-timing.ts`), and a preload would fetch the code
 * the wait exists to spare: a host marked `data-island-drawn` (the server drew
 * what it shows; it starts when it comes into view) and an island started by
 * use, by its type or by a `data-island-wait="use"` mark. Never
 * `data-island-deferred` either: an island woken on demand, the ⌘K palette
 * among them, loads nothing until it is opened. Only real hosts count;
 * a form an island draws later is declared from the config instead.
 */
export const islandTypesRenderedIn = (html: string): readonly string[] => [
  ...new Set(
    [...html.matchAll(ISLAND_HOST)].flatMap((match) => {
      const type = match[1]
      if (type === undefined || STARTED_BY_USE.has(type)) return []
      return /\sdata-island-(drawn[\s=>/]|wait="use")/.test(match[0]) ? [] : [type]
    })
  ),
]

/** The `modulepreload` hrefs a document's `<head>` already declares. */
const declaredPreloads = (head: string): ReadonlySet<string> =>
  new Set(
    [...head.matchAll(/<link\b[^>]*\brel="modulepreload"[^>]*>/g)].flatMap(
      (match) => /\bhref="([^"]+)"/.exec(match[0])?.[1] ?? []
    )
  )

/**
 * The document with a `modulepreload` for every module of the island entry's
 * static closure and each rendered island's own chunk, placed at the end of its
 * `<head>`, the entry's closure first.
 *
 * NEVER THE ENTRY ITSELF. Its `<script type="module">` carries the recovery
 * the page relies on when the entry cannot be fetched: retry once, then reload
 * once (`island-entry-script.tsx`). A preload of the same URL that fails is not
 * kept by the browser, which fetches the entry again for the script, so a
 * dropped connection is spent on the preload and the recovery sees one failure
 * fewer than the reader had. The script is found at parse time anyway.
 *
 * Read off the RENDERED document, because that is the only place every island
 * a page mounts is named: a component type, a form action, a binding and a
 * template all mount islands, and the markers are what the island client keys
 * off. The form islands the config is known to mount are added to them, so a
 * form an island draws later (in a tab panel) is still declared. An href the head already carries is not
 * repeated.
 *
 * Never rejects and never breaks the head: no request, no `</head>`, or a
 * resolver failure each answer the document unchanged, with the failure logged.
 * The islands then load through their own `import` ([internal ref] D6).
 */
export async function withIslandPreloadLinks(
  html: string,
  request: IslandPreloadRequest | undefined
): Promise<string> {
  const headEnd = html.indexOf('</head>')
  if (request === undefined || headEnd < 0) return html
  try {
    const types = [...new Set([...request.types, ...islandTypesRenderedIn(html)])]
    const declared = declaredPreloads(html.slice(0, headEnd))
    const hrefs = (await request.resolve(types))
      .map((path) => `/assets/islands/${path}`)
      .filter((href) => !declared.has(href))
    if (hrefs.length === 0) return html
    const links = renderToStaticMarkup(createElement(IslandPreloadLinks, { hrefs }))
    return `${html.slice(0, headEnd)}${links}${html.slice(headEnd)}`
  } catch (error) {
    logError(
      '[RENDER] Failed to declare the island preloads; the page loads its islands without them',
      error
    )
    return html
  }
}
