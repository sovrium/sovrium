/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { PdfDocumentReader } from '@/application/ports/services/pdf-document-reader'
import { PdfDocumentReaderLive } from './pdf-document-reader-live'
import { pdfLib } from './pdf-editor-library'

/**
 * The PDF reader under the import's one deadline: each field is placed on its
 * page through an index read once, and a read still going at the deadline is
 * refused `timed-out` rather than run on.
 */

/** A four-page form: a text field on page 2, a check box and a second text field on page 4. */
const intakeForm = async (): Promise<Uint8Array> => {
  const lib = await pdfLib()
  const document = await lib.PDFDocument.create()
  const pages = [0, 1, 2, 3].map(() => document.addPage([612, 792]))
  const form = document.getForm()
  form.createTextField('full_name').addToPage(pages[1]!, { x: 50, y: 700 })
  form.createCheckBox('consent').addToPage(pages[3]!, { x: 50, y: 300 })
  form.createTextField('notes').addToPage(pages[3]!, { x: 50, y: 600 })
  return document.save()
}

const read = <A, E>(program: (reader: PdfDocumentReader['Service']) => Effect.Effect<A, E>) =>
  Effect.runPromise(
    Effect.result(
      Effect.flatMap(Effect.service(PdfDocumentReader), program).pipe(
        Effect.provide(PdfDocumentReaderLive)
      )
    )
  )

const FAR = () => Date.now() + 60_000

describe('PdfDocumentReaderLive', () => {
  test('places each field on its page', async () => {
    const bytes = await intakeForm()
    const result = await read((reader) => reader.readForm(bytes, 50, FAR()))
    if (result._tag !== 'Success') throw new Error('expected the form to be read')
    expect(result.success.fields.map((field) => ({ name: field.name, page: field.page }))).toEqual([
      { name: 'full_name', page: 1 },
      { name: 'consent', page: 3 },
      { name: 'notes', page: 3 },
    ])
  })

  test('a form read past its deadline is refused timed-out', async () => {
    const bytes = await intakeForm()
    const result = await read((reader) => reader.readForm(bytes, 50, Date.now() - 1))
    expect(result._tag === 'Failure' ? result.failure.reason : 'read').toBe('timed-out')
  })

  test('a text layer read past its deadline is refused timed-out', async () => {
    const bytes = await intakeForm()
    const result = await read((reader) => reader.readText(bytes, 50, Date.now() - 1))
    expect(result._tag === 'Failure' ? result.failure.reason : 'read').toBe('timed-out')
  })
})
