/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveRedirectAgainst } from '@/domain/kernel/url/redirect-resolution'

/** An address written in full: `http://` or `https://`, then its host. */
const WRITTEN_SITE = /^(https?:\/\/[^/?#]*)/i

/**
 * The site an absolute address was written for, read before any answer is
 * filled in: its scheme, host and port. `undefined` for a path on this site,
 * and for an absolute address whose host or port quotes an answer, whose site
 * no one wrote.
 */
export const writtenSiteOf = (written: string): string | undefined => {
  const site = WRITTEN_SITE.exec(written)?.[1]
  if (site === undefined || site.includes('$')) return undefined
  try {
    return new URL(site).origin
  } catch {
    return undefined
  }
}

/** Whether an absolute address quotes an answer before the first slash after its host. */
export const quotesAnswerInHost = (written: string): boolean => {
  const site = WRITTEN_SITE.exec(written)?.[1]
  return site !== undefined && site.includes('$')
}

/**
 * Where a form's success sends its visitor, once the answers are filled into
 * the address its author wrote (`filled`):
 *
 * - an absolute address keeps the site its author wrote (scheme, host and
 *   port), credentials refused;
 * - a path on this site, or one relative to the form's `page`, stays on this
 *   site through the canonical same-site rule (`resolveRedirectAgainst`, whose
 *   result passes `toSafeRedirectPath`);
 * - anything else goes to this site's home page.
 *
 * The form's inline runtime carries a twin of this rule
 * (`FORM_RUNTIME_SUCCESS_ADDRESS_SCRIPT`), held equal to it by a parity test.
 */
export const successRedirectAddress = (
  written: string,
  filled: string,
  page: string | undefined
): string => {
  if (WRITTEN_SITE.test(written)) {
    const site = writtenSiteOf(written)
    if (site === undefined) return '/'
    try {
      const to = new URL(filled)
      const clean = to.username === '' && to.password === ''
      return to.origin === site && clean ? to.href : '/'
    } catch {
      return '/'
    }
  }
  return resolveRedirectAgainst(filled, page) ?? '/'
}
