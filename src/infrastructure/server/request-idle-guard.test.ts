/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { refusedAddressOf } from './busy-page'
import {
  IDLE_CUT_ANSWER_MESSAGE,
  idleCutMessage,
  idleCutResponse,
  idleGuardTimings,
} from './request-idle-cut'
import { withIdleGuard, type IdleGuardDeps } from './request-idle-guard'
import type { GuardedHandoff, RequestPhaseOwner } from './request-phase-owners'

/** Bun's tick arithmetic: the earliest a timeout of `seconds` can close the socket. */
const earliestBunClose = (seconds: number): number => (Math.floor((seconds + 3) / 4) - 1) * 4

interface FakeTimer {
  readonly at: number
  readonly seq: number
  readonly fire: () => void
}

/**
 * A clock and the timers the test moves by hand, plus the sinks it reads. Due
 * timers fire as the runtime fires them: earliest first, and of two due at the
 * same time, the one set first.
 */
const harness = () => {
  const state = { now: 1000, seq: 0, timers: [] as FakeTimer[] }
  const lines: string[] = []
  const reports: { readonly url: string; readonly error: unknown }[] = []
  const deps: IdleGuardDeps = {
    now: () => state.now,
    schedule: (fire, ms) => {
      state.seq += 1
      const timer: FakeTimer = { at: state.now + ms, seq: state.seq, fire }
      state.timers = [...state.timers, timer]
      return () => {
        state.timers = state.timers.filter((candidate) => candidate !== timer)
      }
    },
    log: (line) => lines.push(line),
    report: (request, error) => reports.push({ url: request.url, error }),
  }
  /** Move the clock; every timer whose time has come fires, in the runtime's order. */
  const advance = (ms: number): void => {
    state.now += ms
    for (;;) {
      const due = state.timers
        .filter((timer) => timer.at <= state.now)
        .toSorted((a, b) => a.at - b.at || a.seq - b.seq)[0]
      if (due === undefined) return
      state.timers = state.timers.filter((timer) => timer !== due)
      due.fire()
    }
  }
  return { state, lines, reports, deps, advance }
}

/** A request whose signal the test aborts by hand, as Bun does on a closed socket. */
const requestWithController = (url: string) => {
  const controller = new AbortController()
  return { controller, request: new Request(url, { method: 'GET', signal: controller.signal }) }
}

/** A handler that answers only when the test says so. */
const deferredAnswer = () => {
  const box: { resolve: (response: Response) => void } = { resolve: () => undefined }
  const pending = new Promise<Response>((resolve) => {
    box.resolve = resolve
  })
  return { pending, answer: (response: Response) => box.resolve(response) }
}

/** A fake `Bun.Server` recording the per-request timeouts it is handed. */
const recordingServer = () => {
  const timeouts: number[] = []
  return {
    timeouts,
    server: { timeout: (_request: Request, seconds: number) => timeouts.push(seconds) },
  }
}

describe('idleGuardTimings', () => {
  test('the default guard answers at ten seconds and moves Bun to eighteen', () => {
    expect(idleGuardTimings(10)).toEqual({
      deadlineMs: 10_000,
      backstopSeconds: 18,
      retryAfterSeconds: 10,
    })
  })

  test("Bun's earliest close comes after the deadline for every guard from 1 to 255", () => {
    for (let guard = 1; guard <= 255; guard++) {
      const { deadlineMs, backstopSeconds } = idleGuardTimings(guard)
      expect(backstopSeconds).toBeLessThanOrEqual(255)
      expect(earliestBunClose(backstopSeconds) * 1000).toBeGreaterThan(deadlineMs)
    }
  })

  test('a guard above what the capped backstop leaves room for is answered at 251 s', () => {
    expect(idleGuardTimings(255)).toEqual({
      deadlineMs: 251_000,
      backstopSeconds: 255,
      retryAfterSeconds: 255,
    })
  })
})

describe('idleCutMessage', () => {
  test('names the request, the time it ran, the guard, the answer and the variable', () => {
    expect(
      idleCutMessage({
        method: 'GET',
        path: '/api/report',
        elapsedMs: 10_034,
        guardSeconds: 10,
        answered: 503,
      })
    ).toBe(
      '[server] request cut after 10034 ms by the 10 s idle guard, answered 503: GET /api/report (raise SOVRIUM_REQUEST_IDLE_TIMEOUT_S)'
    )
  })

  test('never states a time below the guard', () => {
    expect(
      idleCutMessage({
        method: 'GET',
        path: '/api/report',
        elapsedMs: 9400,
        guardSeconds: 10,
        answered: 503,
      })
    ).toContain('after 10000 ms')
  })

  test('a cut by the body ceiling names API_TIMEOUT_MS, not the idle guard', () => {
    expect(
      idleCutMessage({
        method: 'POST',
        path: '/api/automations/meter/webhook',
        elapsedMs: 5002,
        guardSeconds: 2,
        answered: 503,
        bodyCeilingMs: 5000,
      })
    ).toBe(
      '[server] request cut after 5002 ms: its body had not arrived within API_TIMEOUT_MS (5 s), answered 503: POST /api/automations/meter/webhook (raise API_TIMEOUT_MS)'
    )
  })

  test('says so when Bun closed the connection before the server could answer', () => {
    expect(
      idleCutMessage({
        method: 'POST',
        path: '/api/report',
        elapsedMs: 19_000,
        guardSeconds: 10,
        answered: undefined,
      })
    ).toContain('connection closed before an answer: POST /api/report')
  })
})

describe('withIdleGuard', () => {
  test("moves Bun's own timeout for the request to the backstop", () => {
    const { deps } = harness()
    const { timeouts, server } = recordingServer()
    const { request } = requestWithController('http://localhost/api/report')
    withIdleGuard(request, { guardSeconds: 10, server }, () => new Response('ok'), deps)
    expect(timeouts).toEqual([18])
  })

  test('an answer produced synchronously is returned as is, with no timer', () => {
    const h = harness()
    const { request } = requestWithController('http://localhost/api/report')
    const response = new Response('ok')
    expect(
      withIdleGuard(request, { guardSeconds: 10, server: undefined }, () => response, h.deps)
    ).toBe(response)
    expect(h.state.timers).toEqual([])
  })

  test('an answer before the deadline wins, and nothing is logged or reported', async () => {
    const h = harness()
    const { request } = requestWithController('http://localhost/api/report')
    const handler = deferredAnswer()
    const answer = withIdleGuard(
      request,
      { guardSeconds: 10, server: undefined },
      () => handler.pending,
      h.deps
    )
    h.advance(4000)
    handler.answer(new Response('report'))
    expect(await (await answer).text()).toBe('report')
    h.advance(20_000)
    expect(h.lines).toEqual([])
    expect(h.reports).toEqual([])
  })

  test('past the deadline the server answers 503 with Retry-After and the envelope', async () => {
    const h = harness()
    const { request } = requestWithController('http://localhost/api/report?token=s')
    const handler = deferredAnswer()
    const answer = withIdleGuard(
      request,
      { guardSeconds: 10, server: undefined },
      () => handler.pending,
      h.deps
    )
    h.advance(10_000)
    const response = await answer
    expect(response.status).toBe(503)
    expect(response.headers.get('retry-after')).toBe('10')
    // The rest of the body is never read: the connection closes with the answer.
    expect(response.headers.get('connection')).toBe('close')
    expect(await response.json()).toEqual({
      success: false,
      message: IDLE_CUT_ANSWER_MESSAGE,
      code: 'SERVICE_UNAVAILABLE',
    })
    expect(h.lines).toEqual([
      idleCutMessage({
        method: 'GET',
        path: '/api/report',
        elapsedMs: 10_000,
        guardSeconds: 10,
        answered: 503,
      }),
    ])
    expect(h.reports).toHaveLength(1)
    expect(String(h.reports[0]?.error)).toContain('idle guard: GET /api/report')
    expect(String(h.reports[0]?.error)).not.toContain('token')
  })

  test('a page load past the deadline is answered the busy page, the same for any address', async () => {
    const answers = await Promise.all(
      ['http://localhost/orders', 'http://localhost/no-such-page'].map(async (address) => {
        const h = harness()
        const { request } = requestWithController(address)
        const handler = deferredAnswer()
        const answer = withIdleGuard(
          request,
          { guardSeconds: 10, server: undefined },
          () => handler.pending,
          h.deps
        )
        h.advance(10_000)
        return answer
      })
    )
    const [orders, missing] = answers
    expect(orders?.status).toBe(503)
    expect(orders?.headers.get('retry-after')).toBe('10')
    expect(orders?.headers.get('content-type')).toContain('text/html')
    expect(orders?.headers.get('connection')).toBe('close')
    const [ordersPage, missingPage] = await Promise.all([orders?.text(), missing?.text()])
    expect(ordersPage).toContain('This app is busy right now.')
    expect(ordersPage).not.toContain(IDLE_CUT_ANSWER_MESSAGE)
    // No existence oracle: an address that names nothing reads the same page.
    expect(missingPage).toBe(ordersPage)
  })

  test("the handler's late answer is discarded, and leaves nothing more", async () => {
    const h = harness()
    const { request } = requestWithController('http://localhost/api/report')
    const handler = deferredAnswer()
    const answer = withIdleGuard(
      request,
      { guardSeconds: 10, server: undefined },
      () => handler.pending,
      h.deps
    )
    h.advance(10_000)
    handler.answer(new Response('late'))
    expect((await answer).status).toBe(503)
    expect(h.lines).toHaveLength(1)
    expect(h.reports).toHaveLength(1)
  })

  test('a caller hanging up before the deadline is not a cut', async () => {
    const h = harness()
    const { controller, request } = requestWithController('http://localhost/api/report')
    const handler = deferredAnswer()
    const answer = withIdleGuard(
      request,
      { guardSeconds: 10, server: undefined },
      () => handler.pending,
      h.deps
    )
    h.advance(3000)
    controller.abort()
    h.advance(20_000)
    handler.answer(new Response('report'))
    expect((await answer).status).toBe(200)
    expect(h.lines).toEqual([])
    expect(h.reports).toEqual([])
  })

  test('a loop blocked past the backstop: whichever of the close and the timer runs first, one cut', async () => {
    // The close runs first in the iteration, then the overdue timer.
    const closeFirst = harness()
    const first = requestWithController('http://localhost/api/report')
    const firstHandler = deferredAnswer()
    const firstAnswer = withIdleGuard(
      first.request,
      { guardSeconds: 10, server: undefined },
      () => firstHandler.pending,
      closeFirst.deps
    )
    closeFirst.state.now += 25_000
    first.controller.abort()
    closeFirst.advance(0)
    expect((await firstAnswer).status).toBe(503)
    expect(closeFirst.lines).toEqual([
      idleCutMessage({
        method: 'GET',
        path: '/api/report',
        elapsedMs: 25_000,
        guardSeconds: 10,
        answered: undefined,
      }),
    ])
    expect(closeFirst.reports).toHaveLength(1)

    // The overdue timer runs first, then the close.
    const timerFirst = harness()
    const second = requestWithController('http://localhost/api/report')
    const secondHandler = deferredAnswer()
    const secondAnswer = withIdleGuard(
      second.request,
      { guardSeconds: 10, server: undefined },
      () => secondHandler.pending,
      timerFirst.deps
    )
    timerFirst.advance(25_000)
    second.controller.abort()
    expect((await secondAnswer).status).toBe(503)
    expect(timerFirst.lines).toEqual([
      idleCutMessage({
        method: 'GET',
        path: '/api/report',
        elapsedMs: 25_000,
        guardSeconds: 10,
        answered: 503,
      }),
    ])
    expect(timerFirst.reports).toHaveLength(1)
  })

  test('a handler that blocked the loop past the deadline is cut at once', async () => {
    const h = harness()
    const { request } = requestWithController('http://localhost/api/report')
    const handler = deferredAnswer()
    const answer = withIdleGuard(
      request,
      { guardSeconds: 10, server: undefined },
      () => {
        h.state.now += 12_000
        return handler.pending
      },
      h.deps
    )
    expect(h.state.timers.map((timer) => timer.at)).toEqual([h.state.now])
    h.advance(0)
    expect((await answer).status).toBe(503)
    expect(h.lines).toEqual([
      idleCutMessage({
        method: 'GET',
        path: '/api/report',
        elapsedMs: 12_000,
        guardSeconds: 10,
        answered: 503,
      }),
    ])
  })
})

/** A request whose body the test feeds by hand, as a client on a slow link sends it. */
const streamedRequest = (url: string, method = 'POST') => {
  const feed: { controller?: ReadableStreamDefaultController<Uint8Array>; cancelled: boolean } = {
    cancelled: false,
  }
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      feed.controller = controller
    },
    cancel: () => {
      feed.cancelled = true
    },
  })
  const request = new Request(url, { method, body, duplex: 'half' } as RequestInit)
  return {
    request,
    /** Send a part; a body the server let go takes nothing more, as a closed socket. */
    send: (text: string) => {
      if (!feed.cancelled) feed.controller?.enqueue(new TextEncoder().encode(text))
    },
    finish: () => feed.controller?.close(),
    /** Whether the server let the body go. */
    cancelled: () => feed.cancelled,
  }
}

/** Let the stream reads the last step started settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A handler reading its body to the end, then answering when the test says so. */
const readingHandler = () => {
  const handler = deferredAnswer()
  const state: {
    handed?: Request
    read: string
    cutSignal?: AbortSignal
    readFailed?: string
  } = { read: '' }
  const handle = (handoff: GuardedHandoff): Promise<Response> => {
    const handed = handoff.watch(state.handed ?? new Request('http://localhost'))
    state.handed = handed
    state.cutSignal = handoff.cutSignal
    void (async () => {
      const reader = handed.body?.getReader()
      for (;;) {
        const part = await reader?.read()
        if (part === undefined || part.done) return
        state.read += new TextDecoder().decode(part.value)
      }
    })().catch((cause: unknown) => {
      // A body let go once the request was decided fails the read, as a handler sees it.
      state.readFailed = String(cause)
    })
    return handler.pending
  }
  return { handler, state, handle }
}

describe('withIdleGuard: silence, not duration', () => {
  test('a body arriving steadily is never cut, and a stall is cut a deadline after its last part', async () => {
    const h = harness()
    const client = streamedRequest('http://localhost/api/automations/meter/webhook')
    const route = readingHandler()
    route.state.handed = client.request
    const answer = withIdleGuard(
      client.request,
      { guardSeconds: 2, server: undefined },
      route.handle,
      h.deps
    )
    for (let part = 0; part < 6; part++) {
      // 2 KiB a part: the floor of a 2 s guard, 1 KiB a second.
      client.send(`slice-${String(part)};`.padEnd(2048, '.'))
      await settle()
      h.advance(1500)
    }
    expect(route.state.read).toContain('slice-5;')
    expect(h.lines).toEqual([])
    h.advance(499)
    expect(h.lines).toEqual([])
    h.advance(1)
    expect((await answer).status).toBe(503)
    expect(h.lines).toHaveLength(1)
  })

  test("a body that arrived in full is let go: its handler answers however long it works, and nothing re-arms Bun's close", async () => {
    const h = harness()
    const { timeouts, server } = recordingServer()
    const client = streamedRequest('http://localhost/api/automations/report/webhook')
    const route = readingHandler()
    route.state.handed = client.request
    const answer = withIdleGuard(client.request, { guardSeconds: 2, server }, route.handle, h.deps)
    client.send('{"quarter":"2026-Q3"}')
    client.finish()
    await settle()
    const armed = timeouts.length
    expect(h.state.timers).toEqual([])
    h.advance(13_000)
    expect(h.lines).toEqual([])
    expect(timeouts.length).toBe(armed)
    route.handler.answer(new Response('report'))
    expect((await answer).status).toBe(200)
    expect(h.lines).toEqual([])
    expect(h.reports).toEqual([])
  })

  test('an empty body is no body: the guard governs its wait as a GET', async () => {
    const h = harness()
    const client = streamedRequest('http://localhost/api/automations/report/webhook')
    const route = readingHandler()
    route.state.handed = client.request
    const answer = withIdleGuard(
      client.request,
      { guardSeconds: 2, server: undefined },
      route.handle,
      h.deps
    )
    client.finish()
    await settle()
    h.advance(2000)
    expect((await answer).status).toBe(503)
    expect(h.lines).toHaveLength(1)
  })

  test('the guard counts from the body ending, and the handler answering in time is no cut', async () => {
    const h = harness()
    const client = streamedRequest('http://localhost/api/automations/meter/webhook')
    const route = readingHandler()
    route.state.handed = client.request
    const answer = withIdleGuard(
      client.request,
      { guardSeconds: 2, server: undefined },
      route.handle,
      h.deps
    )
    h.advance(1900)
    client.send('batch')
    client.finish()
    await settle()
    h.advance(1900)
    route.handler.answer(new Response('ok'))
    expect((await answer).status).toBe(200)
    expect(h.lines).toEqual([])
  })

  test("the cut aborts the handed request's cut signal, never the request's own signal", async () => {
    const h = harness()
    const client = streamedRequest('http://localhost/api/buckets/uploads/files')
    const route = readingHandler()
    route.state.handed = client.request
    const answer = withIdleGuard(
      client.request,
      { guardSeconds: 2, server: undefined },
      route.handle,
      h.deps
    )
    client.finish()
    await settle()
    h.advance(2000)
    expect((await answer).status).toBe(503)
    expect(route.state.cutSignal?.aborted).toBe(true)
    expect(client.request.signal.aborted).toBe(false)
  })

  test('a bodiless request is handed on untouched', () => {
    const h = harness()
    const { request } = requestWithController('http://localhost/api/report')
    const seen: Request[] = []
    withIdleGuard(
      request,
      { guardSeconds: 10, server: undefined },
      (handoff) => {
        seen.push(handoff.watch(request))
        return new Response('ok')
      },
      h.deps
    )
    expect(seen[0]).toBe(request)
  })
})

/** An upload route: it bounds its body's arrival itself, with a 30 s stall limit. */
const uploads: RequestPhaseOwner = (method) =>
  method === 'POST' ? { phase: 'body', silenceSeconds: 30 } : undefined
/** A route declaring its own wait, 251 s, as a function endpoint does with its 30 s. */
const waitOwner: RequestPhaseOwner = () => ({ phase: 'wait', deadlineMs: 251_000 })

describe('withIdleGuard: routes that own a phase', () => {
  test('an upload is not cut while its body arrives, nor once it has arrived in full', async () => {
    const h = harness()
    const { timeouts, server } = recordingServer()
    const client = streamedRequest('http://localhost/api/buckets/uploads/files')
    const route = readingHandler()
    route.state.handed = client.request
    const answer = withIdleGuard(
      client.request,
      { guardSeconds: 2, server, owner: uploads },
      route.handle,
      h.deps
    )
    expect(timeouts.at(-1)).toBe(38)
    client.send('first slice')
    await settle()
    h.advance(20_000)
    expect(h.lines).toEqual([])
    client.finish()
    await settle()
    // The close armed while the body arrived no longer applies; none is armed after it.
    expect(timeouts.at(-1)).toBe(38)
    h.advance(60_000)
    expect(h.lines).toEqual([])
    route.handler.answer(new Response('stored', { status: 201 }))
    expect((await answer).status).toBe(201)
  })

  test('a route owning its wait is guarded while its body arrives, and keeps its own close once it has', async () => {
    const stalled = harness()
    const first = streamedRequest('http://localhost/fn/quotes/price')
    const firstRoute = readingHandler()
    firstRoute.state.handed = first.request
    const cutAnswer = withIdleGuard(
      first.request,
      { guardSeconds: 2, server: undefined, owner: waitOwner },
      firstRoute.handle,
      stalled.deps
    )
    first.send('half a recording')
    await settle()
    stalled.advance(2000)
    expect((await cutAnswer).status).toBe(503)

    const h = harness()
    const { timeouts, server } = recordingServer()
    const second = streamedRequest('http://localhost/fn/quotes/price')
    const secondRoute = readingHandler()
    secondRoute.state.handed = second.request
    const answer = withIdleGuard(
      second.request,
      { guardSeconds: 2, server, owner: waitOwner },
      secondRoute.handle,
      h.deps
    )
    second.send('a recording')
    second.finish()
    await settle()
    expect(timeouts.at(-1)).toBe(255)
    h.advance(60_000)
    secondRoute.handler.answer(new Response('price'))
    expect((await answer).status).toBe(200)
    expect(h.lines).toEqual([])
  })

  test("a declared route's answer keeps the close it set for it: the guard does not put its own back", async () => {
    const h = harness()
    const { timeouts, server } = recordingServer()
    const client = streamedRequest('http://localhost/api/ai/chat/stream')
    const route = readingHandler()
    route.state.handed = client.request
    const answer = withIdleGuard(
      client.request,
      { guardSeconds: 2, server, owner: waitOwner },
      route.handle,
      h.deps
    )
    client.send('{"message":"hello"}')
    client.finish()
    await settle()
    // The route stretches its socket for a stream that outlives the guard, then answers.
    server.timeout(client.request, 1805)
    route.handler.answer(new Response('data: hello\n\n'))
    expect((await answer).status).toBe(200)
    await settle()
    expect(timeouts.at(-1)).toBe(1805)
  })
})

describe('withIdleGuard: a trickle is not a body', () => {
  test('parts below 1 KiB per second of the guard are silence: cut at the guard after arrival', async () => {
    const h = harness()
    const client = streamedRequest('http://localhost/api/automations/meter/webhook')
    const route = readingHandler()
    route.state.handed = client.request
    const answer = withIdleGuard(
      client.request,
      { guardSeconds: 2, server: undefined },
      route.handle,
      h.deps
    )
    for (let part = 0; part < 4; part++) {
      client.send('{')
      await settle()
      h.advance(500)
    }
    expect((await answer).status).toBe(503)
    expect(h.lines).toHaveLength(1)
  })

  test('small parts that add up to the floor count, at the part that reaches it', async () => {
    const h = harness()
    const client = streamedRequest('http://localhost/api/automations/meter/webhook')
    const route = readingHandler()
    route.state.handed = client.request
    const answer = withIdleGuard(
      client.request,
      { guardSeconds: 2, server: undefined },
      route.handle,
      h.deps
    )
    // 512 bytes every 400 ms: 2 KiB every 1.6 s, under the 2 s guard.
    for (let part = 0; part < 20; part++) {
      client.send('x'.repeat(512))
      await settle()
      h.advance(400)
    }
    expect(h.lines).toEqual([])
    route.handler.answer(new Response('ok'))
    expect((await answer).status).toBe(200)
  })

  test("on an upload's body the floor is the stall limit's, and Bun's close follows it", async () => {
    const h = harness()
    const { timeouts, server } = recordingServer()
    const client = streamedRequest('http://localhost/api/buckets/uploads/files')
    const route = readingHandler()
    route.state.handed = client.request
    void withIdleGuard(
      client.request,
      { guardSeconds: 2, server, owner: uploads },
      route.handle,
      h.deps
    )
    const armed = timeouts.length
    // 2 KiB is the guard's floor but not the 30 s stall limit's 30 KiB.
    client.send('x'.repeat(2048))
    await settle()
    h.advance(1500)
    client.send('x'.repeat(2048))
    await settle()
    expect(timeouts.length).toBe(armed)
    client.send('x'.repeat(30 * 1024))
    await settle()
    expect(timeouts.length).toBe(armed + 1)
    expect(timeouts.at(-1)).toBe(38)
  })

  test("a decided request lets go: its body is no longer read and nothing re-arms Bun's close", async () => {
    const h = harness()
    const { timeouts, server } = recordingServer()
    const client = streamedRequest('http://localhost/api/buckets/uploads/files')
    const route = readingHandler()
    route.state.handed = client.request
    const answer = withIdleGuard(
      client.request,
      { guardSeconds: 2, server, owner: uploads },
      route.handle,
      h.deps
    )
    route.handler.answer(new Response('refused', { status: 401 }))
    expect((await answer).status).toBe(401)
    await settle()
    // The upload's longer close returns to the guard's own once the request is answered.
    expect(timeouts.at(-1)).toBe(10)
    const armed = timeouts.length
    h.advance(5000)
    client.send('x'.repeat(64 * 1024))
    await settle()
    expect(timeouts.length).toBe(armed)
    expect(client.cancelled()).toBe(true)
    expect(route.state.readFailed).toContain('RequestBodyReleased')
  })

  test('a body still arriving at the ceiling, however steadily, is answered 503', async () => {
    const h = harness()
    const client = streamedRequest('http://localhost/api/ai/chat/stream')
    const route = readingHandler()
    route.state.handed = client.request
    const answer = withIdleGuard(
      client.request,
      { guardSeconds: 2, server: undefined, bodyCeilingMs: 5000 },
      route.handle,
      h.deps
    )
    // An honest 2 KiB a second for longer than the 5 s ceiling.
    for (let part = 0; part < 6; part++) {
      client.send('x'.repeat(2048))
      await settle()
      h.advance(1000)
    }
    const response = await answer
    expect(response.status).toBe(503)
    expect(response.headers.get('connection')).toBe('close')
    expect(h.lines).toHaveLength(1)
    expect(h.lines[0]).toContain('API_TIMEOUT_MS (5 s)')
    expect(h.lines[0]).not.toContain('idle guard')
    expect(String(h.reports[0]?.error)).toContain('not received within API_TIMEOUT_MS')
  })
})

/**
 * A route reading its body under its own `API_TIMEOUT_MS` deadline, as the
 * `/api/*` timeout layer runs it: when the deadline falls due it asks the guard
 * first ({@link GuardedHandoff.claimApiDeadline}), and answers `504` only when
 * the guard leaves the answer to it. `order` says which timer is set first: the
 * route's deadline or the body ceiling the guard arms when it sees the body.
 */
const routeUnderDeadline = (
  h: ReturnType<typeof harness>,
  request: Request,
  deadlineMs: number,
  order: 'ceiling-first' | 'route-first' = 'ceiling-first'
) => {
  const route = readingHandler()
  route.state.handed = request
  const verdicts: string[] = []
  const handle = (handoff: GuardedHandoff): Promise<Response> => {
    const deadline = () => {
      if (handoff.claimApiDeadline()) {
        verdicts.push('guard')
        return
      }
      verdicts.push('route')
      route.handler.answer(new Response('Gateway Timeout', { status: 504 }))
    }
    if (order === 'route-first') h.deps.schedule(deadline, deadlineMs)
    const pending = route.handle(handoff)
    if (order === 'ceiling-first') h.deps.schedule(deadline, deadlineMs)
    return pending
  }
  return { route, handle, verdicts }
}

/** A body sent steadily, 2 KiB a second, for `seconds`, the clock moving with it. */
const trickleFor = async (
  h: ReturnType<typeof harness>,
  client: ReturnType<typeof streamedRequest>,
  seconds: number
): Promise<void> => {
  for (let part = 0; part < seconds; part++) {
    client.send('x'.repeat(2048))
    await settle()
    h.advance(1000)
  }
}

const ORDERS = ['ceiling-first', 'route-first'] as const

describe('withIdleGuard: the body ceiling and the route deadline due together', () => {
  for (const order of ORDERS) {
    test(`${order}: a body still arriving when both fall due is answered 503 once, never 504`, async () => {
      const h = harness()
      const client = streamedRequest('http://localhost/api/automations/meter/webhook')
      const { route, handle, verdicts } = routeUnderDeadline(h, client.request, 5000, order)
      const answer = withIdleGuard(
        client.request,
        { guardSeconds: 2, server: undefined, bodyCeilingMs: 5000 },
        handle,
        h.deps
      )
      await trickleFor(h, client, 6)
      expect((await answer).status).toBe(503)
      expect(verdicts).toEqual(['guard'])
      expect(h.lines).toHaveLength(1)
      expect(h.lines[0]).toContain('API_TIMEOUT_MS (5 s)')
      expect(h.lines[0]).not.toContain('idle guard')
      expect(h.reports).toHaveLength(1)
      expect(String(h.reports[0]?.error)).toContain('not received within API_TIMEOUT_MS')
      expect(route.state.cutSignal?.aborted).toBe(true)
    })

    test(`${order}: a body arrived in full leaves the route its own 504 at the same deadline`, async () => {
      const h = harness()
      const client = streamedRequest('http://localhost/api/automations/meter/webhook')
      const { handle, verdicts } = routeUnderDeadline(h, client.request, 5000, order)
      const answer = withIdleGuard(
        client.request,
        { guardSeconds: 2, server: undefined, bodyCeilingMs: 5000 },
        handle,
        h.deps
      )
      client.send('x'.repeat(2048))
      client.finish()
      await settle()
      await settle()
      h.advance(5000)
      expect((await answer).status).toBe(504)
      expect(verdicts).toEqual(['route'])
      expect(h.lines).toEqual([])
      expect(h.reports).toEqual([])
    })

    test(`${order}: a body that ended just before the deadline is answered 504 by the route`, async () => {
      const h = harness()
      const client = streamedRequest('http://localhost/api/automations/meter/webhook')
      const { handle, verdicts } = routeUnderDeadline(h, client.request, 5000, order)
      const answer = withIdleGuard(
        client.request,
        { guardSeconds: 2, server: undefined, bodyCeilingMs: 5000 },
        handle,
        h.deps
      )
      await trickleFor(h, client, 4)
      h.advance(999)
      client.send('x'.repeat(2048))
      client.finish()
      await settle()
      await settle()
      h.advance(1)
      expect((await answer).status).toBe(504)
      expect(verdicts).toEqual(['route'])
      expect(h.lines).toEqual([])
      expect(h.reports).toEqual([])
    })
  }

  test('the route deadline answers 504 for a request the guard does not hold to a ceiling', async () => {
    const h = harness()
    const client = streamedRequest('http://localhost/api/buckets/uploads/files')
    const { handle, verdicts } = routeUnderDeadline(h, client.request, 5000, 'route-first')
    const answer = withIdleGuard(
      client.request,
      { guardSeconds: 2, server: undefined, owner: uploads, bodyCeilingMs: 5000 },
      handle,
      h.deps
    )
    await trickleFor(h, client, 6)
    expect((await answer).status).toBe(504)
    expect(verdicts).toEqual(['route'])
    expect(h.lines).toEqual([])
  })
})

/** A request as the listener received it, with whatever address it arrived with. */
const arrivedAs = (url: string, headers: Readonly<Record<string, string>>): Request =>
  ({ method: 'GET', url, headers: new Headers(headers) }) as unknown as Request

describe("a refused request's address is read without throwing", () => {
  test('its path and query alone, whatever its authority', () => {
    expect(refusedAddressOf('/fr/orders?page=2').pathname).toBe('/fr/orders')
    expect(refusedAddressOf('http://x:99999/fr/orders?page=2').pathname).toBe('/fr/orders')
    expect(refusedAddressOf('http://x:99999/fr/orders?page=2').search).toBe('?page=2')
    expect(refusedAddressOf('http://[::1/fr').pathname).toBe('/fr')
    expect(refusedAddressOf('').pathname).toBe('/')
    expect(refusedAddressOf('http://localhost/orders').href).toBe('http://localhost/orders')
  })

  test('the idle guard answers a page load busy, and anything else the envelope', async () => {
    const headers = { Accept: 'text/html' }
    for (const url of ['/orders', 'http://x:99999/orders', 'http://[::1/orders', '']) {
      const answer = idleCutResponse(2, arrivedAs(url, headers))
      expect(answer.status).toBe(503)
      expect(await answer.text()).toContain('This app is busy right now.')
    }
    const api = idleCutResponse(2, arrivedAs('/api/tables/1/records', headers))
    expect(api.status).toBe(503)
    expect(await api.text()).toContain(IDLE_CUT_ANSWER_MESSAGE)
  })

  test('an answer the idle guard cannot build is a plain 503 that closes the connection', async () => {
    const h = harness()
    const unreadable = {
      method: 'GET',
      url: '/orders',
      get headers(): Headers {
        throw new TypeError('unreadable headers')
      },
    } as unknown as Request
    const handler = deferredAnswer()
    const answer = withIdleGuard(
      unreadable,
      { guardSeconds: 10, server: undefined },
      () => handler.pending,
      h.deps
    )
    expect(() => h.advance(10_000)).not.toThrow()
    const settled = await answer
    expect(settled.status).toBe(503)
    expect(settled.headers.get('retry-after')).toBe('10')
    expect(settled.headers.get('connection')).toBe('close')
  })
})
