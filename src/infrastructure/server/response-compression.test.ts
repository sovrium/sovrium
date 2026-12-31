/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { gunzipSync } from 'node:zlib'
import { describe, expect, test } from 'bun:test'
import {
  acceptsGzip,
  compressAnswer,
  isCompressibleOrigin,
  isCompressibleType,
  varyWithAcceptEncoding,
} from './response-compression'

const LARGE_HTML = `<!doctype html><p>${'Deal row '.repeat(400)}</p>`

const gzipClient = (init: RequestInit = {}): Request =>
  new Request('http://localhost/', {
    ...init,
    headers: { 'Accept-Encoding': 'gzip, deflate, br', ...init.headers },
  })

const htmlAnswer = (body: BodyInit | null, init: ResponseInit = {}): Response =>
  new Response(body, {
    ...init,
    headers: { 'Content-Type': 'text/html; charset=UTF-8', ...init.headers },
  })

describe('acceptsGzip', () => {
  test('takes gzip named, by alias, or under a wildcard, and refuses q=0', () => {
    expect(acceptsGzip('gzip')).toBe(true)
    expect(acceptsGzip('br, gzip;q=0.5')).toBe(true)
    expect(acceptsGzip('x-gzip')).toBe(true)
    expect(acceptsGzip('*')).toBe(true)
    expect(acceptsGzip('gzip;q=0')).toBe(false)
    expect(acceptsGzip('*, gzip;q=0')).toBe(false)
    expect(acceptsGzip('identity')).toBe(false)
    expect(acceptsGzip(null)).toBe(false)
  })
})

describe('isCompressibleType', () => {
  test('names HTML, JSON, JavaScript, CSS and SVG, never fonts, images or streams', () => {
    expect(isCompressibleType('text/html; charset=UTF-8')).toBe(true)
    expect(isCompressibleType('application/json')).toBe(true)
    expect(isCompressibleType('application/problem+json')).toBe(true)
    expect(isCompressibleType('text/javascript')).toBe(true)
    expect(isCompressibleType('application/javascript; charset=utf-8')).toBe(true)
    expect(isCompressibleType('text/css')).toBe(true)
    expect(isCompressibleType('image/svg+xml')).toBe(true)
    expect(isCompressibleType('text/event-stream')).toBe(false)
    expect(isCompressibleType('font/woff2')).toBe(false)
    expect(isCompressibleType('image/png')).toBe(false)
    expect(isCompressibleType('application/pdf')).toBe(false)
    expect(isCompressibleType('application/zip')).toBe(false)
    expect(isCompressibleType('application/octet-stream')).toBe(false)
    expect(isCompressibleType(null)).toBe(false)
  })
})

describe('varyWithAcceptEncoding', () => {
  test('appends to an existing Vary, never replaces it, and never repeats itself', () => {
    expect(varyWithAcceptEncoding(null)).toBe('Accept-Encoding')
    expect(varyWithAcceptEncoding('X-Partial')).toBe('X-Partial, Accept-Encoding')
    expect(varyWithAcceptEncoding('x-partial, accept-encoding')).toBe('x-partial, accept-encoding')
    expect(varyWithAcceptEncoding('*')).toBe('*')
  })
})

describe('compressAnswer', () => {
  test('gzip-encodes a large page for a client taking gzip, decoding to the same bytes', async () => {
    const answer = await compressAnswer(
      gzipClient(),
      htmlAnswer(LARGE_HTML, { headers: { Vary: 'X-Partial', ETag: 'W/"abc"' } })
    )
    expect(answer.status).toBe(200)
    expect(answer.headers.get('Content-Encoding')).toBe('gzip')
    expect(answer.headers.get('Vary')).toBe('X-Partial, Accept-Encoding')
    expect(answer.headers.get('ETag')).toBe('W/"abc"')
    const decoded = gunzipSync(new Uint8Array(await answer.arrayBuffer())).toString('utf8')
    expect(decoded).toBe(LARGE_HTML)
  })

  test('drops a Content-Length that described the unencoded bytes', async () => {
    const answer = await compressAnswer(
      gzipClient(),
      htmlAnswer(LARGE_HTML, { headers: { 'Content-Length': String(LARGE_HTML.length) } })
    )
    expect(answer.headers.get('Content-Encoding')).toBe('gzip')
    expect(answer.headers.get('Content-Length')).toBeNull()
  })

  test('keeps an answer already encoded as it is', async () => {
    const original = htmlAnswer(LARGE_HTML, { headers: { 'Content-Encoding': 'br' } })
    const answer = await compressAnswer(gzipClient(), original)
    expect(answer).toBe(original)
    expect(answer.headers.get('Content-Encoding')).toBe('br')
  })

  test('sends a body under 1 KB unencoded, whether its length is announced or read', async () => {
    const announced = await compressAnswer(
      gzipClient(),
      htmlAnswer('<p>small</p>', { headers: { 'Content-Length': '12' } })
    )
    expect(announced.headers.get('Content-Encoding')).toBeNull()
    const read = await compressAnswer(gzipClient(), htmlAnswer('<p>small</p>'))
    expect(read.headers.get('Content-Encoding')).toBeNull()
    expect(await read.text()).toBe('<p>small</p>')
    expect(read.headers.get('Vary')).toBe('Accept-Encoding')
  })

  test('leaves an event stream, a font and an image alone', async () => {
    const types = ['text/event-stream', 'font/woff2', 'image/webp', 'application/octet-stream']
    const answers = await Promise.all(
      types.map((type) =>
        compressAnswer(
          gzipClient(),
          new Response(LARGE_HTML, { headers: { 'Content-Type': type } })
        )
      )
    )
    answers.forEach((answer) => {
      expect(answer.headers.get('Content-Encoding')).toBeNull()
      expect(answer.headers.get('Vary')).toBeNull()
    })
  })

  test('never encodes a HEAD, a 204, a 206 or a 304, nor a no-transform answer', async () => {
    const head = await compressAnswer(gzipClient({ method: 'HEAD' }), htmlAnswer(LARGE_HTML))
    expect(head.headers.get('Content-Encoding')).toBeNull()
    const statuses = await Promise.all(
      [204, 304].map((status) => compressAnswer(gzipClient(), htmlAnswer(null, { status })))
    )
    statuses.forEach((answer) => expect(answer.headers.get('Content-Encoding')).toBeNull())
    const partial = await compressAnswer(
      gzipClient(),
      htmlAnswer(LARGE_HTML, { status: 206, headers: { 'Content-Range': 'bytes 0-99/5000' } })
    )
    expect(partial.headers.get('Content-Encoding')).toBeNull()
    const noTransform = await compressAnswer(
      gzipClient(),
      htmlAnswer(LARGE_HTML, { headers: { 'Cache-Control': 'public, no-transform' } })
    )
    expect(noTransform.headers.get('Content-Encoding')).toBeNull()
  })

  test('varies a small answer announcing its length on Accept-Encoding too, as its 304 will', async () => {
    const announced = await compressAnswer(
      gzipClient(),
      htmlAnswer('<p>small</p>', { headers: { 'Content-Length': '12', Vary: 'Cookie' } })
    )
    expect(announced.headers.get('Content-Encoding')).toBeNull()
    expect(announced.headers.get('Vary')).toBe('Cookie, Accept-Encoding')
  })

  test('a 304 confirming a compressible answer names Accept-Encoding and drops its Content-Type', async () => {
    const answer = await compressAnswer(
      gzipClient(),
      htmlAnswer(null, { status: 304, headers: { Vary: 'Cookie, Authorization', ETag: '"t"' } })
    )
    expect(answer.status).toBe(304)
    expect(answer.headers.get('Vary')).toBe('Cookie, Authorization, Accept-Encoding')
    expect(answer.headers.get('ETag')).toBe('"t"')
    expect(answer.headers.get('Content-Type')).toBeNull()
    expect(answer.body).toBeNull()
  })

  test('a 304 names Accept-Encoding for a client taking no encoding and for another site alike', async () => {
    const plain = await compressAnswer(
      new Request('http://localhost/', { headers: { 'Accept-Encoding': 'identity' } }),
      htmlAnswer(null, { status: 304 })
    )
    expect(plain.headers.get('Vary')).toBe('Accept-Encoding')
    const crossSite = await compressAnswer(
      gzipClient({ headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'cors' } }),
      htmlAnswer(null, { status: 304 })
    )
    expect(crossSite.headers.get('Vary')).toBe('Accept-Encoding')
  })

  test('a 304 confirming an image, a stream, a no-transform answer or naming no type gains nothing', async () => {
    const untyped = new Response(null, { status: 304, headers: { ETag: '"i"' } })
    expect(await compressAnswer(gzipClient(), untyped)).toBe(untyped)
    const kinds: readonly Readonly<Record<string, string>>[] = [
      { 'Content-Type': 'image/webp' },
      { 'Content-Type': 'text/event-stream' },
      { 'Content-Type': 'text/html', 'Cache-Control': 'no-transform' },
    ]
    const others = await Promise.all(
      kinds.map((headers) =>
        compressAnswer(gzipClient(), new Response(null, { status: 304, headers }))
      )
    )
    others.forEach((answer) => {
      expect(answer.headers.get('Vary')).toBeNull()
      expect(answer.headers.get('Content-Type')).toBeNull()
    })
  })

  test('answers a client accepting no encoding plainly, still varying on Accept-Encoding', async () => {
    const answer = await compressAnswer(
      new Request('http://localhost/', { headers: { 'Accept-Encoding': 'identity' } }),
      htmlAnswer(LARGE_HTML)
    )
    expect(answer.headers.get('Content-Encoding')).toBeNull()
    expect(answer.headers.get('Vary')).toBe('Accept-Encoding')
    expect(await answer.text()).toBe(LARGE_HTML)
  })

  test('keeps a streamed body streaming: the first chunks are encoded before the body ends', async () => {
    const encoder = new TextEncoder()
    const state = { release: (): void => undefined }
    const held = new Promise<void>((resolve) => {
      state.release = resolve
    })
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode(LARGE_HTML))
        await held
        controller.enqueue(encoder.encode('<p>tail</p>'))
        controller.close()
      },
    })
    const answer = await compressAnswer(gzipClient(), htmlAnswer(body))
    expect(answer.headers.get('Content-Encoding')).toBe('gzip')
    state.release()
    const decoded = gunzipSync(new Uint8Array(await answer.arrayBuffer())).toString('utf8')
    expect(decoded).toBe(`${LARGE_HTML}<p>tail</p>`)
  })
})

/** A request from a client taking gzip, carrying exactly the `Sec-Fetch-*` headers given. */
const fetchedBy = (secFetch: Readonly<Record<string, string>>): Request =>
  gzipClient({ headers: secFetch })

describe('isCompressibleOrigin', () => {
  test('takes a request carrying no Sec-Fetch-Site at all (curl, an old browser)', () => {
    expect(isCompressibleOrigin(new Request('http://localhost/'))).toBe(true)
    expect(
      isCompressibleOrigin(fetchedBy({ 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' }))
    ).toBe(true)
  })

  test("takes the app's own requests and the ones the reader typed", () => {
    expect(isCompressibleOrigin(fetchedBy({ 'Sec-Fetch-Site': 'same-origin' }))).toBe(true)
    expect(
      isCompressibleOrigin(fetchedBy({ 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors' }))
    ).toBe(true)
    expect(isCompressibleOrigin(fetchedBy({ 'Sec-Fetch-Site': 'none' }))).toBe(true)
  })

  test('takes a top-level navigation from another site or a sibling subdomain', () => {
    const navigation = { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' }
    expect(isCompressibleOrigin(fetchedBy({ 'Sec-Fetch-Site': 'cross-site', ...navigation }))).toBe(
      true
    )
    expect(isCompressibleOrigin(fetchedBy({ 'Sec-Fetch-Site': 'same-site', ...navigation }))).toBe(
      true
    )
  })

  test("refuses another site's background fetch, script, stylesheet and frame", () => {
    const cases: ReadonlyArray<Readonly<Record<string, string>>> = [
      { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' },
      { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'script' },
      { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'style' },
      { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'iframe' },
      { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'document' },
      { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' },
      { 'Sec-Fetch-Site': 'cross-site' },
    ]
    cases.forEach((headers) => expect(isCompressibleOrigin(fetchedBy(headers))).toBe(false))
  })

  test('refuses a sibling subdomain the same way', () => {
    expect(
      isCompressibleOrigin(
        fetchedBy({
          'Sec-Fetch-Site': 'same-site',
          'Sec-Fetch-Mode': 'cors',
          'Sec-Fetch-Dest': 'empty',
        })
      )
    ).toBe(false)
    expect(isCompressibleOrigin(fetchedBy({ 'Sec-Fetch-Site': 'same-site' }))).toBe(false)
  })

  test('reads the header values whatever their case and surrounding spaces', () => {
    expect(isCompressibleOrigin(fetchedBy({ 'Sec-Fetch-Site': ' Same-Origin ' }))).toBe(true)
    expect(isCompressibleOrigin(fetchedBy({ 'Sec-Fetch-Site': 'NONE' }))).toBe(true)
    expect(
      isCompressibleOrigin(
        fetchedBy({
          'Sec-Fetch-Site': 'Cross-Site',
          'Sec-Fetch-Mode': 'Navigate',
          'Sec-Fetch-Dest': 'Document',
        })
      )
    ).toBe(true)
    expect(
      isCompressibleOrigin(
        fetchedBy({
          'Sec-Fetch-Site': 'CROSS-SITE',
          'Sec-Fetch-Mode': 'CORS',
          'Sec-Fetch-Dest': 'EMPTY',
        })
      )
    ).toBe(false)
  })
})

describe('compressAnswer, by where the request came from', () => {
  const LARGE_JSON = JSON.stringify({ records: Array.from({ length: 300 }, (_, id) => ({ id })) })
  const jsonAnswer = (): Response =>
    new Response(LARGE_JSON, { headers: { 'Content-Type': 'application/json' } })

  test("answers another site's background fetch unencoded, varying on Accept-Encoding only", async () => {
    const answer = await compressAnswer(
      fetchedBy({
        'Sec-Fetch-Site': 'cross-site',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Dest': 'empty',
      }),
      jsonAnswer()
    )
    expect(answer.headers.get('Content-Encoding')).toBeNull()
    expect(answer.headers.get('Vary')).toBe('Accept-Encoding')
    expect(await answer.text()).toBe(LARGE_JSON)
  })

  test("answers a page in another site's frame and a sibling's fetch unencoded", async () => {
    const frame = await compressAnswer(
      fetchedBy({
        'Sec-Fetch-Site': 'cross-site',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Dest': 'iframe',
      }),
      htmlAnswer(LARGE_HTML)
    )
    expect(frame.headers.get('Content-Encoding')).toBeNull()
    expect(await frame.text()).toBe(LARGE_HTML)
    const sibling = await compressAnswer(
      fetchedBy({
        'Sec-Fetch-Site': 'same-site',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Dest': 'empty',
      }),
      jsonAnswer()
    )
    expect(sibling.headers.get('Content-Encoding')).toBeNull()
  })

  test("still gzip-encodes the app's own fetch, a typed address, a top-level arrival and curl", async () => {
    const requests = [
      fetchedBy({
        'Sec-Fetch-Site': 'same-origin',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Dest': 'empty',
      }),
      fetchedBy({
        'Sec-Fetch-Site': 'none',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Dest': 'document',
      }),
      fetchedBy({
        'Sec-Fetch-Site': 'cross-site',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Dest': 'document',
      }),
      gzipClient(),
    ]
    const answers = await Promise.all(
      requests.map((request) => compressAnswer(request, jsonAnswer()))
    )
    await Promise.all(
      answers.map(async (answer) => {
        expect(answer.headers.get('Content-Encoding')).toBe('gzip')
        expect(answer.headers.get('Vary')).toBe('Accept-Encoding')
        const decoded = gunzipSync(new Uint8Array(await answer.arrayBuffer())).toString('utf8')
        expect(decoded).toBe(LARGE_JSON)
      })
    )
  })

  test("only ever re-wraps the answer it is handed: status, headers and bytes are that answer's", async () => {
    const handed = new Response(LARGE_JSON, {
      status: 201,
      statusText: 'Created',
      headers: { 'Content-Type': 'application/json', 'X-Handed': 'yes' },
    })
    const answer = await compressAnswer(
      fetchedBy({
        'Sec-Fetch-Site': 'cross-site',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Dest': 'empty',
      }),
      handed
    )
    expect(answer.status).toBe(201)
    expect(answer.statusText).toBe('Created')
    expect(answer.headers.get('X-Handed')).toBe('yes')
    expect(await answer.text()).toBe(LARGE_JSON)
    expect(handed.bodyUsed).toBe(true)
  })
})

/** A body the test writes part by part. */
const partsBody = () => {
  const encoder = new TextEncoder()
  const held: { controller?: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>> } = {}
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start: (controller) => {
      held.controller = controller
    },
  })
  return {
    stream,
    write: (text: string) => held.controller?.enqueue(encoder.encode(text)),
    close: () => held.controller?.close(),
  }
}

describe('compressAnswer: an answer sent in parts', () => {
  const decoder = new TextDecoder()

  test('is gzip-encoded whatever its size, and each part leaves before the next is written', async () => {
    const body = partsBody()
    const answer = await compressAnswer(
      gzipClient(),
      htmlAnswer(body.stream, { headers: { 'X-Accel-Buffering': 'no' } })
    )
    expect(answer.headers.get('Content-Encoding')).toBe('gzip')
    expect(answer.headers.get('Vary')).toBe('Accept-Encoding')

    // The first part is far below the threshold of an answer sent whole.
    body.write('<p>frame</p>')
    const reader = answer.body!.getReader()
    const inflater = new DecompressionStream('gzip')
    const inflated = inflater.readable.getReader()
    const writer = inflater.writable.getWriter()
    const readText = async (): Promise<string> => {
      // The encoder's header may leave on its own: feed chunks until text comes out.
      const next = inflated.read()
      const fed = (async () => {
        for (;;) {
          const settled = await Promise.race([
            next.then(() => true),
            Bun.sleep(1).then(() => false),
          ])
          if (settled) return
          const { done, value } = await reader.read()
          if (done) return void (await writer.close())
          await writer.write(value)
        }
      })()
      const { value } = await next
      await fed
      return decoder.decode(value)
    }
    // Nothing more has been written: the first part has already left, whole.
    expect(await readText()).toBe('<p>frame</p>')

    body.write('<p>late section</p>')
    expect(await readText()).toBe('<p>late section</p>')
    body.close()
  })

  test('is sent as it is to a client that does not take gzip', async () => {
    const body = partsBody()
    const answer = await compressAnswer(
      new Request('http://localhost/'),
      htmlAnswer(body.stream, { headers: { 'X-Accel-Buffering': 'no' } })
    )
    expect(answer.headers.get('Content-Encoding')).toBeNull()
    body.write('<p>frame</p>')
    const { value } = await answer.body!.getReader().read()
    expect(decoder.decode(value)).toBe('<p>frame</p>')
    body.close()
  })
})
