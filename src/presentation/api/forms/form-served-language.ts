/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { getCookie } from 'hono/cookie'
import { findDeclaredLanguageCode } from '@/domain/models/app/languages/language-detection'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { preferredLanguageFor } from '@/presentation/api/runtime/preferred-language'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * The language one of a form's own pages (the form, its password prompt, its
 * results, a quiz result) is served in.
 *
 * `?lang=` decides when the address carries one. Without it, the language the
 * reader chose in the app: her account's, which her session carries, else the
 * one this browser remembers; `undefined` when she chose none, which reads the
 * app's default. The browser's own `Accept-Language` is never read: a form's
 * address is sent to people, and the author's link says which language it opens in.
 *
 * The page writes this language into its form's address and into `<html lang>`,
 * so every request it makes after that (a step, an upload, the answer sent)
 * names it. Asked only once the caller may see the page: the `Vary: Cookie` it
 * declares would otherwise tell a refused form from an unknown one.
 */
export const servedFormLanguage = (c: Context, app: App): string | undefined => {
  const asked = c.req.query('lang')
  if (app.languages === undefined || (asked !== undefined && asked !== '')) return asked
  const language = getSessionContext(c)?.storedLanguage
  return findDeclaredLanguageCode(
    app.languages,
    preferredLanguageFor({ app }, getCookie(c), c, language === undefined ? {} : { language })
  )
}
