/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The customer organisation a page was drawn in, as what it sends names it: the
 * second part of the mark in `X-Sovrium-Drawn-For` (`session-mark.ts`), a keyed
 * digest no caller can turn back into an organisation. It is only ever compared
 * with the digest of an organisation the server already knows.
 */

import { publishedReach } from '@/infrastructure/logging/request-effect'
import { defaultMarkSecret, DRAWN_FOR_HEADER, markWithin, partsOf } from './session-mark'
import type { Context } from 'hono'

/** Tells, of an organisation, whether the page was drawn in it. */
export type DrawnIn = (organizationId: string) => boolean

/** The comparison for the page a request names (`drawnFor`); `undefined` when it names no organisation. */
const drawnInOf = (c: Context, drawnFor: string): DrawnIn | undefined => {
  const [, digest] = partsOf(drawnFor)
  if (digest === undefined) return undefined
  return (organizationId) =>
    partsOf(markWithin('any', organizationId, defaultMarkSecret(c)))[1] === digest
}

/**
 * The comparison for a page drawn in another organisation than the one whose
 * records the request reaches, or by somebody who works in none any more;
 * `undefined` for a page drawn where she works, and for a request that files in
 * no organisation (staff, the console).
 */
export const drawnInAnotherOrganization = (
  c: Context,
  drawnFor = c.req.header(DRAWN_FOR_HEADER) ?? ''
): DrawnIn | undefined => {
  const drawnIn = drawnInOf(c, drawnFor)
  const reach = publishedReach(c)
  if (drawnIn === undefined) return undefined
  if (reach?.kind === 'none') return drawnIn
  return reach?.kind === 'one' && !drawnIn(reach.organizationId) ? drawnIn : undefined
}
