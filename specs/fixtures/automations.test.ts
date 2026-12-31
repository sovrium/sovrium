/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { expectAnsweredOrFollowed, followRunToEnd } from './automations'

/** The Playwright types, read off the helper so this Bun test imports nothing of Playwright's. */
type APIRequestContext = Parameters<typeof expectAnsweredOrFollowed>[0]
type APIResponse = Parameters<typeof expectAnsweredOrFollowed>[1]

/** An answer as Playwright hands it back: its status, headers and body, readable twice. */
const answer = (status: number, body: unknown, contentType = 'application/json'): APIResponse => {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return {
    status: () => status,
    ok: () => status >= 200 && status < 300,
    headers: () => ({ 'content-type': contentType }),
    text: async () => text,
    json: async () => JSON.parse(text) as unknown,
  } as unknown as APIResponse
}

/**
 * A caller whose reads of `/api/automations/runs/<id>` answer `details` in
 * order, the last one repeated; `paths` records every path it read.
 */
const reader = (details: readonly APIResponse[]) => {
  const paths: string[] = []
  const request = {
    get: async (path: string) => {
      paths.push(path)
      return details[Math.min(paths.length - 1, details.length - 1)]
    },
  } as unknown as APIRequestContext
  return { request, paths }
}

/** A run detail as the runs API answers it. */
const run = (status: string, error: string | null = null) =>
  answer(200, { id: 'run-1', status, error, steps: [{ name: 'only', status: 'success' }] })

describe('expectAnsweredOrFollowed', () => {
  test('a 200 is returned intact and nothing is read', async () => {
    const { request, paths } = reader([])
    const body = { output: { total: 3 } }
    expect(await expectAnsweredOrFollowed(request, answer(200, body))).toEqual(body)
    expect(paths).toEqual([])
  })

  test('a 200 whose body is not JSON is returned as its text', async () => {
    const { request } = reader([])
    expect(await expectAnsweredOrFollowed(request, answer(200, 'pong', 'text/plain'))).toBe('pong')
  })

  test('a 202 is followed to its end and answered with the run and its final status', async () => {
    const { request, paths } = reader([run('running'), run('completed')])
    const accepted = answer(202, { runId: 'run-1', status: 'running' })
    expect(await expectAnsweredOrFollowed(request, accepted)).toEqual({
      id: 'run-1',
      status: 'completed',
    })
    expect(paths).toEqual(['/api/automations/runs/run-1', '/api/automations/runs/run-1'])
  })

  test('a 202 whose run ended failed fails, as its 200 would have been a 500', async () => {
    const { request } = reader([run('failed', 'the step threw')])
    const accepted = answer(202, { runId: 'run-1', status: 'running' })
    const failure = await expectAnsweredOrFollowed(request, accepted).catch(
      (error: unknown) => error
    )
    expect(String(failure)).toContain('ended "failed": the step threw')
  })

  test('a 202 whose run ended failed is returned when the run may fail', async () => {
    const { request } = reader([run('exhausted')])
    const accepted = answer(202, { runId: 'run-1', status: 'queued' })
    expect(await expectAnsweredOrFollowed(request, accepted, { runMayFail: true })).toEqual({
      id: 'run-1',
      status: 'exhausted',
    })
  })

  test('a run that waits on something outside it is an end, as for followRunToEnd', async () => {
    const { request } = reader([run('waiting-approval')])
    const accepted = answer(202, { runId: 'run-1', status: 'running' })
    expect(await expectAnsweredOrFollowed(request, accepted)).toEqual({
      id: 'run-1',
      status: 'waiting-approval',
    })
  })

  test('a status outside the set fails, naming it and the body', async () => {
    const { request } = reader([])
    const refused = answer(500, { id: 'run-1', status: 'failed' })
    const failure = await expectAnsweredOrFollowed(request, refused, {
      startedBy: 'nightly-sync',
    }).catch((error: unknown) => error)
    expect(String(failure)).toContain('the webhook of "nightly-sync" answered 500')
  })

  test('a stated set replaces the default: a 202 is refused when only 200 is', async () => {
    const { request, paths } = reader([])
    const accepted = answer(202, { runId: 'run-1', status: 'running' })
    const failure = await expectAnsweredOrFollowed(request, accepted, { statuses: [200] }).catch(
      (error: unknown) => error
    )
    expect(String(failure)).toContain('answered 202')
    expect(paths).toEqual([])
  })

  test('a 202 that names no run fails', async () => {
    const { request } = reader([])
    const failure = await expectAnsweredOrFollowed(
      request,
      answer(202, { status: 'running' })
    ).catch((error: unknown) => error)
    expect(String(failure)).toContain('answered 202 with no run id')
  })
})

describe('followRunToEnd', () => {
  test('a run still going at its deadline throws, naming it and what started it', async () => {
    const { request } = reader([run('running')])
    const failure = await followRunToEnd(request, 'run-1', {
      deadline: Date.now(),
      startedBy: 'nightly-sync',
    }).catch((error: unknown) => error)
    expect(String(failure)).toContain('run run-1 of "nightly-sync" was still "running"')
  })
})
