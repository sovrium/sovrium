/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { getCookie } from 'hono/cookie'
import { detectLanguageIfEnabled } from '@/domain/models/app/languages/language-detection'
import { publishedReach, servedRequest } from '@/infrastructure/logging/request-effect'
import { callerReadSender } from '@/presentation/api/runtime/caller-read-dispatch'
import { pageEndpointReaders } from '@/presentation/api/runtime/page-endpoint-readers'
import { resolveRequestBaseUrl } from '@/presentation/api/runtime/request-origin'
import { callerTableReaders } from './caller-table-reader'
import type { PadReader } from '@/application/ports/services/signature-pads'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

/**
 * What a page request hands its renderer, for a page read to know the
 * signature pads it draws: the readers, the language, the cookies and the reach
 * of the signing request, her session apart. Its API reads are answered through
 * `hono` as the signer, each read made for this request alone.
 */
export const signaturePadReader = (
  c: Context,
  app: App,
  hono: Hono
): Omit<PadReader, 'session'> => {
  const detectedLanguage = detectLanguageIfEnabled(app, c.req.header('Accept-Language'))
  const endpoints = pageEndpointReaders(c, {
    send: callerReadSender(c, hono),
    record: () => undefined,
    reader: 'signer',
    abandoned: servedRequest()?.abandoned,
  })
  return {
    ...callerTableReaders(c, app),
    ...endpoints,
    cookies: getCookie(c),
    requestOrigin: resolveRequestBaseUrl(c),
    reach: publishedReach(c),
    ...(detectedLanguage === undefined ? {} : { detectedLanguage }),
  }
}
