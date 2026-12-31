/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { READ_MODEL_TIMEOUT_MS } from '@/application/use-cases/automations/action-handlers/read-only-bridge'
import { CODE_READ_MODEL_ADMISSION_WAIT_MS } from '@/infrastructure/automations/code-read-model-admission-live'
import { STREAM_HEADERS_TIMEOUT_MS } from '@/infrastructure/egress/bounded-http-client'
import {
  DEFAULT_CHAT_STREAM_OPEN_MS,
  FUNCTION_RUN_DEADLINE_MS,
  READ_MODEL_ROUTE_DEADLINE_MS,
  routeDeadlineOf,
  routeOwnedPhases,
  ROUTE_DEADLINES,
} from './route-deadlines'

const REPO = join(import.meta.dir, '..', '..', '..', '..')

/** Every source file under `dir`, tests and prose aside. */
const sourcesUnder = (dir: string): readonly string[] =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) return sourcesUnder(path)
    return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [path] : []
  })

/** A source that answers a 504 itself: a gateway-timeout code, or a 504 status it builds. */
const answersOwn504 = (text: string): boolean =>
  /ApiErrorCode\.GATEWAY_TIMEOUT|HTTPException\(504|,\s*504\)/.test(text)

/** Each file answering a 504 of its own on a route's deadline, and its row in the table. */
const DEADLINE_ANSWERERS: Readonly<Record<string, string>> = {
  'src/presentation/api/ai/transcription-routes.ts': 'chat dictation',
  'src/presentation/api/automations/function-endpoint-handler.ts': 'function endpoint',
  'src/presentation/api/agents/chat-stream.ts': 'streamed chat turn',
}

/**
 * The files that answer a 504 on no route deadline, each with why. A new file
 * answering a 504 of its own must be added to the table or here, with a reason.
 */
const NOT_A_ROUTE_DEADLINE: Readonly<Record<string, string>> = {
  'src/presentation/api/middleware/request-guards.ts':
    'the `/api/*` timeout layer itself, which reads the table',
  'src/presentation/api/middleware/upload-deadline.ts':
    'the upload routes own their BODY phase (stall limit and ceiling), not a wait',
  'src/presentation/api/runtime/upload-body.ts': 'the answer of an upload its deadline cut',
  'src/presentation/api/buckets/file-writes.ts':
    'the answer of a store write aborted for making no progress, not a wait of the route',
  'src/presentation/api/runtime/error-sanitizer.ts': 'shapes a 504 raised by a deadline elsewhere',
  'src/presentation/api/agents/chat-error-handling.ts':
    "maps the model provider's own timeout to 504, for the streamed turns above and the one-go chat",
}

describe('the route-deadline table', () => {
  test('only the function endpoints and the read models, reachable without a body, declare a listener wait', () => {
    const deadlines = routeOwnedPhases({})
    expect(deadlines('POST', '/fn/quotes/price')).toEqual({
      phase: 'wait',
      deadlineMs: FUNCTION_RUN_DEADLINE_MS,
    })
    expect(deadlines('GET', '/fn/quotes/price')?.phase).toBe('wait')
    expect(deadlines('GET', '/api/read-models/endless-tally')).toEqual({
      phase: 'wait',
      deadlineMs: 20_000,
    })
    expect(deadlines('HEAD', '/api/read-models/endless-tally')?.phase).toBe('wait')
    // One segment only, and only the read: nothing below or beside it.
    expect(deadlines('POST', '/api/read-models/endless-tally')).toBeUndefined()
    expect(deadlines('GET', '/api/read-models/endless-tally/extra')).toBeUndefined()
    expect(deadlines('GET', '/api/read-models')).toBeUndefined()
    // Always sent a body: the guard lets go of them once it has arrived.
    expect(deadlines('POST', '/api/ai/transcriptions')).toBeUndefined()
    expect(deadlines('POST', '/api/ai/chat/stream')).toBeUndefined()
    expect(deadlines('POST', '/api/ai/chat/elicitations/q-1')).toBeUndefined()
    expect(deadlines('POST', '/api/ai/chat/approvals/a-1')).toBeUndefined()
    expect(deadlines('GET', '/api/realtime/presence')).toBeUndefined()
    expect(deadlines('POST', '/api/automations/report/webhook')).toBeUndefined()
    expect(deadlines('POST', '/api/ai/chat')).toBeUndefined()
    expect(deadlines('POST', '/v1/logs')).toBeUndefined()
  })

  test("a read model's route deadline outlasts its run's ceiling and the wait for a run slot", () => {
    expect(READ_MODEL_ROUTE_DEADLINE_MS).toBe(20_000)
    expect(READ_MODEL_ROUTE_DEADLINE_MS).toBeGreaterThan(
      READ_MODEL_TIMEOUT_MS + CODE_READ_MODEL_ADMISSION_WAIT_MS
    )
    expect(routeDeadlineOf('GET', '/api/read-models/endless-tally')?.apiCeilingMs(30_000, {})).toBe(
      READ_MODEL_ROUTE_DEADLINE_MS
    )
  })

  test('the two bucket upload routes own their body phase instead', () => {
    const deadlines = routeOwnedPhases({})
    expect(deadlines('POST', '/api/buckets/uploads/files')?.phase).toBe('body')
    expect(deadlines('PUT', '/api/buckets/uploads/signed')?.phase).toBe('body')
  })

  test('a dictation keeps its /api/* ceiling, STT_TIMEOUT_MS past API_TIMEOUT_MS, with no 251 s cap', () => {
    const row = routeDeadlineOf('POST', '/api/ai/transcriptions')
    expect(row?.apiCeilingMs(30_000, { STT_TIMEOUT_MS: '600000' })).toBe(630_000)
    expect(row?.waitMs(30_000)).toBeUndefined()
  })

  test('erasing a customer organisation is never cut while it works; closing one keeps the general deadline', () => {
    const erase = routeDeadlineOf('POST', '/api/admin/organizations/org-1/erase')
    expect(erase?.name).toBe('erasing a customer organisation')
    expect(erase?.apiCeilingMs(30_000, {})).toBeUndefined()
    expect(erase?.waitMs(30_000)).toBeUndefined()
    expect(routeDeadlineOf('POST', '/api/admin/organizations/org-1/close')).toBeUndefined()
  })

  test("a chat turn's default /api/* deadline is the provider client's own wait for its first answer", () => {
    expect(DEFAULT_CHAT_STREAM_OPEN_MS).toBe(STREAM_HEADERS_TIMEOUT_MS)
    expect(routeDeadlineOf('POST', '/api/ai/chat/stream')?.apiCeilingMs(30_000, {})).toBe(
      DEFAULT_CHAT_STREAM_OPEN_MS
    )
  })

  test('every route answering a 504 of its own on a deadline has a row; every other 504 is accounted for', () => {
    const answerers = sourcesUnder(join(REPO, 'src', 'presentation'))
      .filter((path) => answersOwn504(readFileSync(path, 'utf8')))
      .map((path) => relative(REPO, path))
    const unaccounted = answerers.filter(
      (path) => DEADLINE_ANSWERERS[path] === undefined && NOT_A_ROUTE_DEADLINE[path] === undefined
    )
    expect(unaccounted).toEqual([])
    const names = new Set(ROUTE_DEADLINES.map((row) => row.name))
    Object.values(DEADLINE_ANSWERERS).forEach((name) => expect(names.has(name)).toBe(true))
    expect(routeDeadlineOf('POST', '/api/ai/chat/stream')?.name).toBe('streamed chat turn')
  })
})
