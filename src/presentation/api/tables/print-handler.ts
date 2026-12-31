/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET /api/tables/:table/print` — the print document a page's `openPrint`
 * button opens in a new tab: the reader's own export of the table, or of one
 * of its views, laid out for paper under a page set-up she changes before
 * printing. The browser's print dialog previews, prints and saves it as PDF.
 *
 * The route rides the table chain beside the export download: a signed-out
 * caller is answered as the download answers her, and a table whose list
 * admits the reader no row answers as a table that does not exist. The rows
 * are EXACTLY her export (`readExportRows` with the view: the table's read and
 * `export` grants, the view's own grant, its filters and sort read as hers,
 * her row rule, field permissions, masks, and the page passwords she
 * unlocked), at most {@link PRINT_MAX_ROWS}. Every refusal (an unknown view,
 * a view written as a query, a table or view she may not read, a reader the
 * `export` grant leaves out) answers the same 404, before any row is read.
 *
 * The set-up is read from the query string against closed lists
 * (`decodePrintQuery`), so nothing the address carries is written into the
 * document but a value of those lists. The answer is never cached, never
 * indexed, sends no referrer, and its policy admits only its own nonced style
 * and script: no image, no font, no request anywhere.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  decodePrintQuery,
  isPrintAddressAdmitted,
  PRINT_MAX_ROWS,
  type PrintSetup,
} from '@/domain/models/api/tables/print'
import {
  resolveInterpreterString,
  resolveTranslationPattern,
} from '@/domain/models/app/languages/translation-resolver'
import {
  isDeclaredPrintTitle,
  resolvePrintView,
} from '@/domain/models/app/pages/page-print-service'
import { unlockedReadPasswordsOf } from '@/presentation/api/middleware/read-password-unlocks'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { answerFailures, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import {
  PRINT_WORD_KEYS,
  printDocument,
  type PrintWords,
} from '@/presentation/render/page/print-document'
import { readExportRows } from './export-read'
import { printLanguageOf, printRowsOf, type PrintLanguage } from './print-rows'
import type { App, Table } from '@/domain/models/app'
import type { Context } from 'hono'

/** A fresh nonce for the document's one style and one script. */
const freshNonce = (): string =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString('base64')

/** The answer's policy: its own nonced style and script, a form posting to itself, nothing else. */
const printPolicy = (nonce: string): string =>
  [
    "default-src 'none'",
    `style-src 'nonce-${nonce}'`,
    `script-src 'nonce-${nonce}'`,
    "img-src 'none'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ')

/** The document's words, in its language, each renamable under `sovrium.<key>`. */
const printWordsOf = (app: App, lang: string): PrintWords =>
  Object.fromEntries(
    PRINT_WORD_KEYS.map((key) => [key, resolveInterpreterString(key, lang, app.languages)])
  ) as PrintWords

/**
 * The set-up as the document draws it: its `title` kept only when an
 * `openPrint` action of the app declares that title for the table, so an
 * undeclared one is written nowhere, the set-up form's hidden input included.
 */
const withDeclaredTitle = (app: App, table: Table, setup: PrintSetup): PrintSetup => {
  if (setup.title === undefined || isDeclaredPrintTitle(app, table.name, setup.title)) return setup
  const { title: _undeclared, ...rest } = setup
  return rest
}

/**
 * The title printed: the declared one the set-up keeps, else the view's name,
 * else the table's; a `$t:` key resolved in the document's language.
 */
const printTitleOf = (
  app: App,
  target: { readonly table: Table; readonly view: NonNullable<Table['views']>[number] | undefined },
  setup: PrintSetup,
  language: PrintLanguage
): string => {
  const title = setup.title ?? target.view?.name ?? target.table.name
  return resolveTranslationPattern(title, language.lang, app.languages)
}

/** The table and view a print names, or `undefined` when either names nothing it may print. */
const printTarget = (app: App, tableName: string, setup: PrintSetup) => {
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  if (table === undefined) return undefined
  if (setup.view === undefined) return { table, view: undefined }
  // The one resolver the button's gate and address read too: by id, then by name.
  const view = resolvePrintView(table, setup.view)
  return view === undefined ? undefined : { table, view }
}

/** The print document, as an HTML answer carrying its policy. */
const documentAnswer = (html: string, nonce: string): Response =>
  new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': printPolicy(nonce),
    },
  })

/** Whether the address is one a print button or the set-up form writes (`isPrintAddressAdmitted`). */
const addressAdmitted = (c: Context): boolean => {
  const { searchParams } = new URL(c.req.url)
  return isPrintAddressAdmitted([...searchParams.keys()], searchParams.getAll('view'))
}

/** Gate, read and draw one print document, as one program. */
const printResponse = Effect.fn('tables.print-document')(function* (c: Context, app: App) {
  const { session, tableName, userRole, userGroups } = getTableContext(c)
  // An address no button writes answers as an unknown view, before any row is read.
  if (!addressAdmitted(c)) return notFound(c)
  // The last value of a key wins: a set-up checkbox sends `false`, then `true` when ticked.
  const setup = decodePrintQuery((key) => c.req.queries(key)?.at(-1))
  const target = printTarget(app, tableName, setup)
  if (target === undefined) return notFound(c)
  const { table, view } = target
  const reader = {
    session,
    userRole,
    userGroups,
    unlockedReadPasswords: unlockedReadPasswordsOf(c, app),
  }
  const read = yield* readExportRows({ c, app, table, view, reader, maxRows: PRINT_MAX_ROWS })
  if (read instanceof Response) return read.status === 404 ? notFound(c) : read
  const language = printLanguageOf(app, setup.lang)
  const shown = withDeclaredTitle(app, table, setup)
  const title = printTitleOf(app, target, shown, language)
  const nonce = freshNonce()
  const words = printWordsOf(app, language.lang)
  const cutWords = words['print.cellCut']
  const rows = printRowsOf(app, read, language, { title, cutWords, env: yield* ProcessEnv })
  return documentAnswer(printDocument(rows, shown, words, nonce), nonce)
})

export function handlePrintDocument(c: Context, app: App) {
  return runHandlerEffect(c, answerFailures(c, printResponse(c, app)))
}
