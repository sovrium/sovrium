/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { escapeHtmlText } from '@/domain/kernel/sanitize/html-escaping'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import type { pagePartialInParts } from './page-partial'
import type { HonoAppConfig } from '@/application/ports/contracts/hono-app-config'

/**
 * The edges of a page sent in parts (`page-parts-answer.ts`): what opens its
 * first part, what stands after each part while the rest loads, what stands in
 * a section's place when it never came, and what closes the last part. Each is
 * cut from, or written in the language of, the document the render drew.
 */

/** The island runtime's module, as the document names it at its end. */
const ENTRY_SCRIPT =
  /<script\b(?=[^<>]*\sdata-island-entry-script="")[^<>]*\ssrc="([^"<>]+)"[^<>]*><\/script>/

/**
 * The island runtime's module named in the document's `<head>`, to run as soon
 * as it is loaded, instead of at the document's end: the same module, the same
 * external script, moved from the last part to the first. `early` writes it
 * into a first part; `closing` is the document's end without it.
 */
const earlyRuntime = (closing: string) => {
  const entry = ENTRY_SCRIPT.exec(closing)
  if (entry === null) return { early: (first: string) => first, closing }
  const tag = `<script src="${entry[1] ?? ''}" type="module" async="" data-island-entry-script=""></script>`
  return {
    early: (first: string): string => {
      const head = first.indexOf('</head>')
      return head === -1 ? `${first}${tag}` : `${first.slice(0, head)}${tag}${first.slice(head)}`
    },
    closing: closing.replace(entry[0], ''),
  }
}

/**
 * What opens and closes an answer sent in parts: a content-only partial opens
 * its region and closes it (`partial`); a document names its runtime early.
 */
export const edgesOf = (partial: ReturnType<typeof pagePartialInParts>, closing: string) =>
  partial === undefined
    ? { partial, ...earlyRuntime(closing) }
    : { partial, closing: partial.closing(closing) }

/** The engine's words under `key`, in the document's language, as text. */
const wordsOf = (key: string, document: string, app: HonoAppConfig['app']): string =>
  escapeHtmlText(
    resolveInterpreterString(
      key,
      /<html\b[^<>]*\slang="([^"<>]*)"/.exec(document)?.[1],
      app.languages
    )
  )

/** The line standing after the last part sent so far. */
export const loadingLine = (document: string, app: HonoAppConfig['app']): string =>
  `<p data-sovrium-loading-rest="">${wordsOf('page.loadingRest', document, app)}</p>`

/**
 * What stands in the place of a section the render never handed back: its
 * failure and a Retry opening the same address again.
 */
export const missingSection = (document: string, app: HonoAppConfig['app']): string =>
  `<div role="alert"><p>${wordsOf('page.sectionReadFailed', document, app)}</p><a href="">${wordsOf('page.retry', document, app)}</a></div>`
