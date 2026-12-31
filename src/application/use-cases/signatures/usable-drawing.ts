/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a drawn signature is one the server keeps: a PNG within the size and
 * dimension limits ({@link isAcceptableSignatureImage}) that opens as the
 * signed document opens it. Every road a drawing arrives by asks this
 * before it writes anything; the file kept is the one the signer sent.
 */

import { Effect } from 'effect'
import { SignaturePdf } from '@/application/ports/services/signature-pdf'
import { isAcceptableSignatureImage } from '@/domain/models/app/signatures/signature-capture-service'

export const isUsableDrawing = Effect.fn('signatures.check-drawing')(function* (
  drawing: Uint8Array
) {
  if (!isAcceptableSignatureImage(drawing)) return false
  return yield* (yield* SignaturePdf).redrawMark(drawing).pipe(
    Effect.as(true),
    Effect.tapError((error) => Effect.logInfo('A drawn signature was refused', error)),
    Effect.catchTag('SignaturePdfFailure', () => Effect.succeed(false))
  )
})
