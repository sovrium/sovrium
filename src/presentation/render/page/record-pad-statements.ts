/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The statements a page draws above the signature pads of one record.
 *
 * The page itself answers: the part of it that holds the pads is resolved by the
 * pipeline every page goes through (`resolveCollectionAndFilter`), under the
 * address and data sources that lead to the record (`pad-record-bindings.ts`),
 * and the pads found in it that are drawn for that record are read off it. So a
 * condition, a data source, a field grant and a written value mean here what
 * they mean on the page, and nothing of them is said twice.
 */

import { getSupportedLanguageCodes } from '@/domain/models/app/languages/language-detection'
import {
  protectLiteralTokensDeep,
  protectLiteralTokensInApp,
  releaseLiteralTokens,
} from '@/domain/models/app/pages/literal-token-service'
import {
  statementDigest,
  statementShown,
} from '@/domain/models/app/signatures/signature-capture-service'
import {
  padChainsOf,
  padsDrawnIn,
  pageAround,
  withinReach,
  type PadChain,
} from '@/presentation/render/resolve/pad-places'
import { pageAskedFor, type AskedPage } from '@/presentation/render/resolve/pad-record-bindings'
import { routeParamsAreServed } from '@/presentation/render/resolve/route-param-allow-list-resolver'
import { resolveCollectionAndFilter } from './page-collection-resolver'
import { resolvePageLanguage } from './page-lang-resolver'
import { definedOnly } from './page-row-scope-resolver'
import type { PadsAsked } from '@/application/ports/services/signature-pads'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

/** What the page is read with: the request, less the readers its `db` already holds. */
export interface PadsReading extends Pick<PadsAsked, 'app' | 'page' | 'signed'> {
  readonly db: DataSourceDb
  readonly context: Pick<
    PadsAsked['reader'],
    | 'session'
    | 'cookies'
    | 'detectedLanguage'
    | 'requestOrigin'
    | 'fetchSystemRows'
    | 'fetchSystemRecord'
  >
}

/**
 * Whether a section read beside the pads decides that the page exists: it reads
 * its own record by a segment of the address the pads give, and is not the very
 * record they are drawn for.
 */
const decidesWith =
  ({ params, bindings }: AskedPage) =>
  (binding: Readonly<Record<string, unknown>>): boolean => {
    const { mode, table, param, filter } = binding
    if (mode !== 'single' || typeof table !== 'string') return false
    if (typeof param !== 'string' || params[param] === undefined) return false
    const own = [bindings.page.dataSource, ...bindings.of.values()]
    return !(
      filter === undefined &&
      own.some((other) => {
        const known = other as Readonly<Record<string, unknown>> | undefined
        return known?.['table'] === table && known['param'] === param
      })
    )
  }

/** The statements the pads of `chain` draw for the record, the page served in `urlLanguage`. */
const drawnBy = async (
  { app, page, signed, db, context }: PadsReading,
  chain: PadChain,
  urlLanguage: string | undefined
): Promise<readonly string[]> => {
  const { detectedLanguage, requestOrigin, fetchSystemRows, fetchSystemRecord } = context
  const { lang } = resolvePageLanguage(page, app.languages, detectedLanguage, urlLanguage)
  const asked = await pageAskedFor(page, chain, signed, { app, db, lang })
  if (asked === undefined) return []
  // An address outside those the page declares it serves is no page of hers.
  if (!(await routeParamsAreServed(page, asked.params, fetchSystemRows))) return []
  const part = pageAround(page, chain, asked.bindings, decidesWith(asked))
  const drawn = await resolveCollectionAndFilter({
    ...{ app, matchedPage: part, routeParams: asked.params, db, previewMode: false },
    ...{ session: context.session, cookies: context.cookies },
    ...definedOnly({ detectedLanguage, urlLanguage, requestOrigin }),
    ...definedOnly({ fetchSystemRows, fetchSystemRecord }),
  })
  if (drawn === undefined || 'unauthorized' in drawn) return []
  return padsDrawnIn(withinReach(part.components, drawn.page.components), signed.field)
    .filter(({ table, recordId }) => table === signed.table && recordId === signed.recordId)
    .map(({ statement }) => releaseLiteralTokens(statement))
}

/** `ask` of each of `items` in turn, until one answers the statement `read` accepts. */
const untilRead = <T>(
  items: readonly T[],
  read: (statements: readonly string[]) => boolean,
  ask: (item: T) => Promise<readonly string[]>
): Promise<readonly string[]> =>
  items.reduce<Promise<readonly string[]>>(async (pending, item) => {
    const statements = await pending
    return read(statements) ? statements : [...statements, ...(await ask(item))]
  }, Promise.resolve([]))

/**
 * The statements `page` draws for its reader above the pads of `signed.field`
 * for the record, reading no further than the one she read. The page is read in
 * the language her browser asks it in, then in each other one the app declares,
 * since a statement may write a value as its language does. A pad whose statement
 * holds no value, and is not the one she read, is not drawn at all.
 */
export const statementsDrawnFor = (asked: PadsReading): Promise<readonly string[]> => {
  const { signed } = asked
  // A `\$name` is text, held out of every pass as a page render holds it.
  const reading = {
    ...{ ...asked, app: protectLiteralTokensInApp(asked.app) },
    page: protectLiteralTokensDeep(asked.page),
  }
  const { app, page } = reading
  const mayBeRead = (statement: string) =>
    statement.includes('$') ||
    statementDigest(releaseLiteralTokens(statement)) === signed.statementDigest
  const isRead = (statements: readonly string[]) =>
    statementShown(statements, signed.statementDigest) !== undefined
  const languages = app.languages === undefined ? [] : getSupportedLanguageCodes(app)
  return untilRead(padChainsOf(page.components, signed.field, mayBeRead), isRead, (chain) =>
    untilRead([undefined, ...(languages.length > 1 ? languages : [])], isRead, (language) =>
      drawnBy(reading, chain, language)
    )
  )
}
