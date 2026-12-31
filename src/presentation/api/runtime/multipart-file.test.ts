/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { readCappedMultipartFile, readJsonOrMultipartBody } from './multipart-file'

/** What the reader gives for a form post of `form`, its files under `files`. */
const readForm = async (form: FormData) => {
  const read: Awaited<ReturnType<typeof readJsonOrMultipartBody>>[] = []
  const route = new Hono().post('/', async (c) => {
    read.push(await readJsonOrMultipartBody(c, 'files'))
    return c.body(null)
  })
  await route.request('/', { method: 'POST', body: form })
  return read[0]!
}

describe('readJsonOrMultipartBody', () => {
  test('gives one value as a text, a repeated name as a list, and the files apart', async () => {
    const form = new FormData()
    form.append('content', 'Signed delivery note.')
    form.append('mentions', 'u1')
    form.append('mentions', 'u2')
    form.append('files', new File(['%PDF-1.4'], 'note.pdf', { type: 'application/pdf' }))
    const { fields, files } = await readForm(form)
    expect(fields).toEqual({ content: 'Signed delivery note.', mentions: ['u1', 'u2'] })
    expect(files.map((file) => file.name)).toEqual(['note.pdf'])
  })

  test('reads as many names as a post carries in time with their number', async () => {
    const count = 150_000
    const form = new FormData()
    Array.from({ length: count }, (_, at) => form.append(`f${at}`, 'x'))
    const { fields } = await readForm(form)
    expect(Object.keys(fields as object).length).toBe(count)
  }, 20_000)
})

describe('readCappedMultipartFile', () => {
  const BOUNDARY = 'harbour-boundary'
  const partOf = (name: string, content: string, filename?: string): string =>
    `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"${
      filename === undefined ? '' : `; filename="${filename}"\r\nContent-Type: image/png`
    }\r\n\r\n${content}\r\n`
  const closing = `--${BOUNDARY}--\r\n`

  /** What the reader gives for `body`, holding the picture to 100 bytes. */
  const readPicture = async (
    body: string | ReadableStream<Uint8Array>,
    contentType = `multipart/form-data; boundary=${BOUNDARY}`
  ) => {
    const read: Awaited<ReturnType<typeof readCappedMultipartFile>>[] = []
    const route = new Hono().post('/', async (c) => {
      read.push(await readCappedMultipartFile(c, 'file', 100))
      return c.body(null)
    })
    await route.request('/', {
      method: 'POST',
      headers: { 'content-type': contentType },
      body,
      duplex: 'half',
    } as RequestInit)
    return read[0]!
  }

  test('gives the bytes of the file under its name, the last when there are several', async () => {
    const read = await readPicture(
      partOf('note', 'mine') +
        partOf('file', 'first', 'a.png') +
        partOf('file', 'second', 'b.png') +
        closing
    )
    expect(read.kind).toBe('file')
    expect(new TextDecoder().decode(read.kind === 'file' ? read.bytes : undefined)).toBe('second')
    // With the name and the type its own part declares.
    expect(read).toMatchObject({ name: 'b.png', declaredType: 'image/png' })
  })

  test('takes a file at the cap, and stops at the byte past it with the rest still to come', async () => {
    const atCap = await readPicture(partOf('file', 'x'.repeat(100), 'a.png') + closing)
    expect(atCap.kind).toBe('file')
    // Never closed: a reader that awaited the end would hang here.
    const unfinished = new ReadableStream<Uint8Array>({
      start: (controller) =>
        controller.enqueue(new TextEncoder().encode(partOf('file', 'x'.repeat(200), 'a.png'))),
    })
    expect(await readPicture(unfinished)).toEqual({ kind: 'too-large' })
  })

  test('gives none for a text under the name, another name, a body cut short or no form', async () => {
    const none = { kind: 'none' } as const
    expect(await readPicture(partOf('file', 'not a file') + closing)).toEqual(none)
    expect(await readPicture(partOf('scan', 'bytes', 'a.png') + closing)).toEqual(none)
    expect(await readPicture(partOf('file', 'bytes', 'a.png'))).toEqual(none)
    expect(await readPicture('bytes', 'image/png')).toEqual(none)
  })
})
