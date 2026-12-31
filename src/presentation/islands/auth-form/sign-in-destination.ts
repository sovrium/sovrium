/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { resolveMountBasePath } from '@/presentation/islands/runtime/mount-base-path'

/**
 * Where a sign-in sends the reader, first match wins:
 *
 * 1. the page's own `?callbackURL=` — the way back a page that sent the reader
 *    here to sign in (the OAuth consent screen) asked for;
 * 2. `?redirect=` — the deep link a page access rule was guarding when it sent
 *    a signed-out visitor here;
 * 3. `?next=` when it names a page of the operator CONSOLE (where a session
 *    that ended sends its reader, so signing in brings them back);
 * 4. the form's configured destination.
 *
 * Every query value is untrusted: only `toSafeRedirectPath` output is ever
 * used, so a value naming another site (`https://…`, `//…`, `/\…`) is dropped.
 * A `callbackURL`, `redirect` or `next` naming the page the reader signs in on,
 * or `codePage` (where a sign-in owing its code is sent, `onTwoFactor.navigate`),
 * is dropped too, as if absent: the next rule applies. `next` is further held to
 * the console's own paths — an allow-list, so a link carrying `next=` with any
 * app path signs in to the configured destination instead.
 */
export const signInDestination = (
  configured: string | undefined,
  codePage = ''
): string | undefined => {
  const here = globalThis.location
  const query = new URLSearchParams(here?.search)
  const pathnameOf = (path: string): string => new URL(path, here?.href).pathname
  // A safe way back from the query, dropped when it names the page the reader
  // signs in on (the pathname of '') or her code page; an absent one reads as ''.
  const wayBack = (key: string): string | undefined => {
    const path = toSafeRedirectPath(query.get(key))
    return ['', codePage].map(pathnameOf).includes(pathnameOf(path ?? '')) ? undefined : path
  }
  const next = wayBack('next')
  return (
    wayBack('callbackURL') ??
    wayBack('redirect') ??
    (isConsolePath(pathnameOf(next ?? '')) ? next : undefined) ??
    configured
  )
}

/** Whether a path is a page of the console mount (and not its sign-in page itself). */
const isConsolePath = (pathname: string): boolean => {
  const base = resolveMountBasePath()
  return pathname.startsWith(`${base}/`) && pathname !== `${base}/login`
}
