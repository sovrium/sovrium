/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { readThreadCommentFile } from '@/application/use-cases/tables/comment-attachment-programs'
import { servedDisposition } from '@/domain/kernel/identity/mime-types'
import { buildContentDisposition } from '@/domain/kernel/url/content-disposition'
import { servesNoAuthVisitor } from '@/domain/models/app/auth/anonymous-grant-service'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { guestThreadOpens } from '@/domain/models/app/tables/comment-rights-service'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { answerFailures, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import { UNTRUSTED_FILE_CSP } from '@/presentation/api/runtime/untrusted-file-headers'
import { notFoundResponse, resolveGatedComment } from './comment-handler-shared'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * `GET /api/tables/{table}/records/{record}/comments/{comment}/attachments/{id}`:
 * a file attached to a comment, to whoever may read the comment, and the same
 * 404 to anyone else, a visitor included (S1). `?width=` answers an image's
 * one thumbnail, 480 pixels wide at most and never wider than the image,
 * served as WebP, whatever width is asked.
 *
 * The file is served as the type its content was judged to be when stored,
 * never as its name says, with the stored-file CSP and `nosniff`, so no file
 * runs as a page of the app; a PDF or a raster image whose name agrees is
 * shown inline, anything else downloaded. Never kept by a shared cache.
 */

/**
 * Whether the thread is closed to the caller as a signed-out visitor of an app
 * with sign-in: her thread opens only on a table that takes guest comments
 * (the rule the thread list itself is let through by), so a table everyone
 * reads but that takes none keeps its comments' files from her too.
 */
const closedToVisitor = (
  c: Context,
  app: App,
  table: NonNullable<App['tables']>[number]
): boolean =>
  isGuestSession(getTableContext(c).session?.userId) &&
  !servesNoAuthVisitor(app) &&
  !guestThreadOpens(table, app.tables ?? [], 'read')

/** The thumbnail width a request asks for, when it asks for a whole number of pixels. */
const widthOf = (c: Context): { readonly width?: number } => {
  const raw = c.req.query('width')
  const width = raw === undefined ? Number.NaN : Number(raw)
  return Number.isInteger(width) && width > 0 ? { width } : {}
}

export function handleGetCommentAttachment(c: Context, app: App) {
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const { session, userRole } = getTableContext(c)
        const target = yield* resolveGatedComment(c, app)
        if (target instanceof Response) return target
        // A visitor's file is a published comment's, where her thread opens (404 otherwise).
        if (closedToVisitor(c, app, target.table)) return notFoundResponse(c)
        const file = yield* readThreadCommentFile({
          session,
          tableName: target.table.name,
          address: target.address,
          commentId: target.commentId,
          attachmentId: c.req.param('attachmentId') ?? '',
          viewerIsAdmin: isAdminEquivalent(userRole, app),
          ...widthOf(c),
        })
        if (file === undefined) return notFoundResponse(c)
        const { record, bytes, type } = file
        const disposition = servedDisposition(record.name, type, { pdf: true })
        // The bytes as read or kept, sent without a copy.
        return new Response(bytes as Uint8Array<ArrayBuffer>, {
          status: 200,
          headers: {
            'Content-Type': type,
            'Content-Length': String(bytes.length),
            'Content-Disposition': buildContentDisposition(record.name, disposition),
            'Content-Security-Policy': UNTRUSTED_FILE_CSP,
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'private, no-store',
          },
        })
      })
    )
  )
}
