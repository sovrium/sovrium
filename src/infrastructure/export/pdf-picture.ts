/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one place a picture is opened for a PDF.
 *
 * The PDF library is handed a plain PNG: the image pipeline (`bun-image.ts`)
 * decodes the file, refuses it above its pixel limit, and draws it again.
 * `embedPng` and `embedJpeg` write the picture into the document at once, so a
 * document of many pictures holds one open at a time.
 */

import {
  MAX_SIGNATURE_IMAGE_HEIGHT,
  MAX_SIGNATURE_IMAGE_WIDTH,
} from '@/domain/models/api/signatures/sign'
import {
  ImageTooLargeError,
  MAX_SOURCE_IMAGE_PIXELS,
  readSourceImageMetadata,
} from '@/infrastructure/storage/bun-image'
import { convertImage } from '@/infrastructure/storage/image-processor'
import type { PDFDocument, PDFImage } from '@cantoo/pdf-lib'

/** `image`, written into its document now rather than when the document is saved. */
const written = async (image: PDFImage): Promise<PDFImage> => {
  await image.embed()
  return image
}

/** Embed a PNG or a WebP, redrawn as a plain PNG. */
export const embedPng = async (document: PDFDocument, bytes: Uint8Array): Promise<PDFImage> =>
  written(await document.embedPng(await convertImage(bytes, 'png')))

/** Embed a JPEG as it is: the library reads its header and copies the file. */
export const embedJpeg = async (document: PDFDocument, bytes: Uint8Array): Promise<PDFImage> =>
  written(await document.embedJpg(bytes))

/** A drawn signature as a plain PNG, refused above the size of a signature. */
export const redrawSignature = async (drawing: Uint8Array): Promise<Uint8Array> => {
  const redrawn = await convertImage(drawing, 'png')
  const { width, height } = await readSourceImageMetadata(redrawn)
  if (width > MAX_SIGNATURE_IMAGE_WIDTH || height > MAX_SIGNATURE_IMAGE_HEIGHT) {
    throw new Error(
      `the drawing is ${width} x ${height} pixels, above ` +
        `${MAX_SIGNATURE_IMAGE_WIDTH} x ${MAX_SIGNATURE_IMAGE_HEIGHT}`
    )
  }
  return redrawn
}

/** What a step says of a picture above the pipeline's limit; `undefined` for any other failure. */
export const tooLargeWords = (cause: unknown): string | undefined =>
  cause instanceof ImageTooLargeError
    ? `is ${cause.width} x ${cause.height} pixels, above the limit of ` +
      `${MAX_SOURCE_IMAGE_PIXELS / 1_000_000} million pixels`
    : undefined
