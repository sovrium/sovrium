/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The page of a request without the tokens that name a field through a link
 * (`$record.garage.city`), before any pass fills it: each prints nothing, on
 * the server and in the templates an island fills, and the page does not name
 * the field (`linked-field-token-service.ts`).
 *
 * A token whose link is itself closed to the reader is left as written: the
 * passes that take a part about a closed field out of the page read the link's
 * name in it, and take the whole part out.
 */

import {
  linkedFieldTokensIn,
  withoutLinkedFieldTokens,
  type LinkedFieldToken,
} from '@/domain/models/app/pages/linked-field-token-service'
import { closedToReader, type PartsReader } from './parts-for-reader'
import type { RouteParams } from '@/domain/kernel/matching/route-matcher'
import type { Page } from '@/domain/models/app/pages'

/** Whether the link `token` goes through is closed to the reader on every record. */
const goesThroughClosedLink = async (
  { binding, link }: LinkedFieldToken,
  reader: PartsReader
): Promise<boolean> => {
  const { closed, opened } = await closedToReader(binding, reader)
  return closed.has(link) && !opened.has(link)
}

/** `page` as every later pass reads it; the page itself, with nothing read, when it holds no such token. */
export async function withoutLinkedFields(
  page: Page,
  params: RouteParams | undefined,
  reader: PartsReader
): Promise<Page> {
  const tokens = linkedFieldTokensIn(page, { tables: reader.app.tables, params: params ?? {} })
  if (tokens.length === 0) return page
  const kept = await Promise.all(tokens.map((token) => goesThroughClosedLink(token, reader)))
  return withoutLinkedFieldTokens(
    page,
    tokens.filter((_, index) => kept[index] !== true)
  )
}
