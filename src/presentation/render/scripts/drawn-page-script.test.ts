/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DRAWN_PAGE_SCRIPT, withDrawnPageScript } from './drawn-page-script'

const HEADER = 'X-Sovrium-Drawn-For'
const ORIGIN = 'https://app.example.com'

/** A stand-in page: its region's mark, the browser's mark cookie, how its requests end, and what left it. */
const pageOf = (page: {
  readonly region?: string
  readonly cookie?: string
  readonly answer?: () => Promise<Response>
}) => {
  const sent: Headers[] = []
  const xhrSent: [string, string][] = []
  const browserFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    sent.push(new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)))
    return page.answer?.() ?? Promise.resolve(new Response('{}', { status: 409 }))
  }
  const window: { fetch: typeof fetch } = { fetch: browserFetch as typeof fetch }
  class Xhr {
    open(_method: string, _url: string): void {}
    send(): void {}
    addEventListener(): void {}
    setRequestHeader(name: string, value: string): void {
      xhrSent.push([name, value])
    }
  }
  const document = {
    addEventListener: () => {},
    cookie: page.cookie ?? '',
    querySelector: () =>
      page.region === undefined ? null : { dataset: { sovriumMark: page.region } },
  }
  const location = { href: `${ORIGIN}/filing`, origin: ORIGIN }
  new Function('window', 'document', 'location', 'XMLHttpRequest', DRAWN_PAGE_SCRIPT)(
    window,
    document,
    location,
    Xhr
  )
  return { window, sent, xhrSent, Xhr }
}

/** A refusal served by `origin`, and how often its copy was read. */
const refusalOf = (origin: string) => {
  let read = 0
  const response = new Response('{"error":"organization_changed","message":"You moved"}', {
    status: 409,
  })
  Object.defineProperty(response, 'url', { value: `${origin}/api/x` })
  const clone = response.clone.bind(response)
  response.clone = () => {
    read += 1
    return clone()
  }
  return { answer: () => Promise.resolve(response), reads: () => read }
}

describe('what a page sends names the mark it was drawn under', () => {
  test('on a write, beside the headers the caller gave', async () => {
    const { window, sent } = pageOf({ region: 'ada.acme' })
    const answer = await window.fetch('/api/forms/invoice/submissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    })
    expect(answer.status).toBe(409)
    expect(sent[0]?.get(HEADER)).toBe('ada.acme')
    expect(sent[0]?.get('Content-Type')).toBe('application/json')
  })

  test('on a write sent as a Request, whose own headers stay', async () => {
    const { window, sent } = pageOf({ region: 'ada.acme' })
    await window.fetch(
      new Request(`${ORIGIN}/api/x`, { method: 'DELETE', headers: { 'X-Own': 'kept' } })
    )
    expect([sent[0]?.get(HEADER), sent[0]?.get('X-Own')]).toEqual(['ada.acme', 'kept'])
  })

  test('from the browser’s mark when the page’s region names none', async () => {
    const { window, sent } = pageOf({ cookie: 'a=b; __Host-sovrium-session-mark=ada.acme' })
    await window.fetch('/api/x', { method: 'POST' })
    expect(sent[0]?.get(HEADER)).toBe('ada.acme')
  })

  test('never on a read, nor on what goes to another origin, nor over one already named', async () => {
    const { window, sent } = pageOf({ region: 'ada.acme' })
    await window.fetch('/api/x')
    await window.fetch('https://elsewhere.example.com/api/x', { method: 'POST' })
    await window.fetch('/api/x', { method: 'PUT', headers: { [HEADER]: 'ada.first' } })
    expect(sent.map((headers) => headers.get(HEADER))).toEqual([null, null, 'ada.first'])
  })

  test('through XMLHttpRequest too', () => {
    const { Xhr, xhrSent } = pageOf({ region: 'ada.acme' })
    const read = new Xhr()
    read.open('GET', '/api/x')
    read.send()
    const write = new Xhr()
    write.open('POST', '/api/x')
    write.send()
    expect(xhrSent).toEqual([[HEADER, 'ada.acme']])
  })
})

describe('what a page reads of an answer', () => {
  test('is a refusal of its own origin, never of another, a redirect there included', async () => {
    const own = refusalOf(ORIGIN)
    await pageOf({ region: 'ada.acme', answer: own.answer }).window.fetch('/api/x', {
      method: 'POST',
    })
    expect(own.reads()).toBe(1)

    const elsewhere = refusalOf('https://elsewhere.example.com')
    const { window } = pageOf({ region: 'ada.acme', answer: elsewhere.answer })
    await window.fetch('https://elsewhere.example.com/api/x', { method: 'POST' })
    await window.fetch('/api/redirected', { method: 'POST' })
    expect(elsewhere.reads()).toBe(0)
  })

  test('is the refusal as it came when what shows it could not be loaded', async () => {
    const own = refusalOf(ORIGIN)
    const { window } = pageOf({ region: 'ada.acme', answer: own.answer })
    const answer = await window.fetch('/api/x', { method: 'POST' })
    expect(await answer.json()).toEqual({ error: 'organization_changed', message: 'You moved' })
  })

  test('leaves a request that failed to its caller', async () => {
    const failure = new TypeError('Failed to fetch')
    const { window } = pageOf({ region: 'ada.acme', answer: () => Promise.reject(failure) })
    await expect(window.fetch('/api/x', { method: 'POST' })).rejects.toBe(failure)
  })

  // In a process of its own: the runner takes a rejection nobody handled as a failed test.
  test('leaves a failed request nobody handles for the browser to report', async () => {
    const page = `
      const noted = []
      process.on('unhandledRejection', (reason) => noted.push(reason.message))
      const window = { fetch: () => Promise.reject(new Error('gone')) }
      const document = { addEventListener() {}, cookie: '', querySelector: () => ({ dataset: { sovriumMark: 'ada.acme' } }) }
      const location = { href: '${ORIGIN}/', origin: '${ORIGIN}' }
      class XMLHttpRequest { open() {} send() {} }
      ${DRAWN_PAGE_SCRIPT};
      window.fetch('/api/x', { method: 'POST' })
      setTimeout(() => console.log(JSON.stringify(noted)), 20)`
    const child = Bun.spawn([process.execPath, '-e', page], { stdout: 'pipe' })
    expect((await new Response(child.stdout).text()).trim()).toBe('["gone"]')
  })
})

describe('withDrawnPageScript', () => {
  const html = '<html><head></head><body></body></html>'

  test('reaches only the pages of an app serving organisations', () => {
    expect(withDrawnPageScript(html, {})).toBe(html)
    expect(
      withDrawnPageScript(html, {
        auth: { strategies: [{ type: 'emailAndPassword' }], organizations: {} },
      } as unknown as Parameters<typeof withDrawnPageScript>[1])
    ).toBe(`<html><head><script>${DRAWN_PAGE_SCRIPT}</script></head><body></body></html>`)
  })

  test('is one script, whose text never closes its own tag', () => {
    expect(DRAWN_PAGE_SCRIPT).not.toContain('</')
  })
})
