/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a sign-in page learns that the magic link its reader opened was refused.
 *
 * A link that has expired, was already used or names no token sends the
 * browser back to the page it was asked on, with `error=INVALID_TOKEN` added
 * (Better Auth's one code for all three). That page then says, in a fixed
 * sentence, that the link has expired. Any other `error` value says nothing,
 * and no value is ever printed: anyone can type one into an address.
 */

/** The query key, and the one value of it a refused link carries. */
const ERROR_KEY = 'error'
const REFUSED_LINK_CODE = 'INVALID_TOKEN'

/** The parameters a page's way back is carried in, which a refused link keeps. */
export const WAY_BACK_PARAMS: readonly string[] = ['callbackURL', 'redirect', 'next']

/** Whether a request's query says a magic link was refused. */
export const isRefusedLinkQuery = (query: Readonly<Record<string, string>> | undefined): boolean =>
  query?.[ERROR_KEY] === REFUSED_LINK_CODE
