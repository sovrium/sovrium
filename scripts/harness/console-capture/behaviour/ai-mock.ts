/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `--ai mock`: the E2E AI mock server (`specs/containers/ai-server/server.ts`),
 * started for this run on an OS-assigned port and stopped with the run's scope.
 *
 * `AI_TEST_PORT=0` asks the OS for the port; the mock announces the one it got
 * as `READY port=<n> instance=<id>` on stdout — the only way to learn it. Hosts
 * then receive the same variables `specs/fixtures/ai.ts` `getEnv()` gives an
 * OpenAI-routed spec: `AI_PROVIDER=openai`, `AI_BASE_URL=…/v1`, an `AI_API_KEY`
 * the mock reads as its isolation id, and `AI_MODEL=mock-model`.
 */

import { join } from 'node:path'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { printJournal } from '@/infrastructure/logging/cli-output'
import { REPO_ROOT } from '../../../lib/drift/walk'
import { start } from '../../../lib/effect/command-service'

const SERVER = join(REPO_ROOT, 'specs', 'containers', 'ai-server', 'server.ts')
const READY_TIMEOUT_MS = 30_000
/** A seed is one local POST; a mock that does not answer in this long is gone. */
const SEED_TIMEOUT_MS = 10_000

/** The port in a `READY port=<n>` line, from complete lines only. Pure. */
export const readyPortFrom = (buffer: string): number | undefined => {
  const match = buffer
    .split('\n')
    .slice(0, -1)
    .map((line) => /READY port=(\d+)/.exec(line))
    .find((m) => m !== null)
  return match?.[1] === undefined ? undefined : Number(match[1])
}

/** The variables a host needs to reach the mock (`getEnv('openai')`'s shape). */
export const aiMockEnv = (port: number, testId: string): Readonly<Record<string, string>> => ({
  AI_PROVIDER: 'openai',
  AI_BASE_URL: `http://127.0.0.1:${String(port)}/v1`,
  AI_API_KEY: testId,
  AI_MODEL: 'mock-model',
})

/** Where a scenario step reaches the mock's control API, and as which isolation id. */
export interface AiMockControl {
  readonly baseUrl: string
  readonly testId: string
}

/**
 * The mock's control address, read back off the variables a host was given
 * ({@link aiMockEnv}), or `undefined` when the run has no `--ai mock`. Pure.
 */
export const aiMockControlOf = (
  env: Readonly<Record<string, string>> | undefined
): AiMockControl | undefined => {
  const base = env?.['AI_BASE_URL']
  const testId = env?.['AI_API_KEY']
  if (base === undefined || testId === undefined || env?.['AI_MODEL'] !== 'mock-model')
    return undefined
  return { baseUrl: base.replace(/\/v1\/?$/, ''), testId }
}

/**
 * One scripted answer, as `POST /test/responses` takes it: the first seed whose
 * `pattern` the conversation contains answers, with `response` text or with
 * `toolCalls` (a tool-call turn); a `once` seed answers one request and is gone,
 * so a tool call followed by its text answer is two `once` seeds in order.
 */
export interface AiMockSeed {
  readonly pattern: string
  readonly response?: string
  readonly toolCalls?: readonly {
    readonly name: string
    readonly arguments: Readonly<Record<string, unknown>>
  }[]
  readonly once?: boolean
}

/** The request body the mock's seed endpoint reads. Pure. */
export const aiMockSeedBody = (seed: AiMockSeed): Record<string, unknown> => ({
  pattern: seed.pattern,
  response: seed.response ?? '',
  ...(seed.toolCalls === undefined ? {} : { toolCalls: seed.toolCalls }),
  ...(seed.once === undefined ? {} : { once: seed.once }),
})

/** Seed the mock. Throws naming the status when it refuses. */
export const seedAiMock = async (control: AiMockControl, seed: AiMockSeed): Promise<void> => {
  const response = await fetch(`${control.baseUrl}/test/responses`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Test-Id': control.testId },
    body: JSON.stringify(aiMockSeedBody(seed)),
    signal: AbortSignal.timeout(SEED_TIMEOUT_MS),
  })
  if (!response.ok)
    throw new Error(`aiMock: the mock answered ${String(response.status)} to the seed`)
}

const waitForReady = (stdout: unknown): Promise<number> =>
  new Promise((resolve, reject) => {
    if (!(stdout instanceof ReadableStream)) {
      reject(new Error('the AI mock has no readable stdout'))
      return
    }
    const timer = setTimeout(
      () => reject(new Error('the AI mock never printed READY')),
      READY_TIMEOUT_MS
    )
    const reader = (stdout as ReadableStream<Uint8Array>).getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let found = false
    const pump = async (): Promise<void> => {
      // Read to the end even after READY: an undrained pipe would block the mock.
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer = `${buffer}${decoder.decode(value, { stream: true })}`.slice(-4096)
        const port = found ? undefined : readyPortFrom(buffer)
        if (port !== undefined) {
          found = true
          clearTimeout(timer)
          resolve(port)
        }
      }
      if (!found) reject(new Error(`the AI mock exited before READY:\n${buffer}`))
    }
    void pump().catch(reject)
  })

/** Read a stream to its end and drop it, so the child never blocks on a full pipe. */
const drain = async (stream: unknown): Promise<void> => {
  if (!(stream instanceof ReadableStream)) return
  const reader = (stream as ReadableStream<Uint8Array>).getReader()
  for (;;) if ((await reader.read()).done) return
}

/** The mock never announced its port; `message` is the original failure's text. */
export class AiMockError extends Data.TaggedError('AiMockError')<{
  readonly message: string
  readonly cause?: unknown
}> {}

/** Start the mock in the caller's scope and answer the host env. */
export const acquireAiMock = Effect.gen(function* () {
  const child = yield* start(['bun', 'run', SERVER], {
    env: { ...(process.env as Record<string, string>), AI_TEST_PORT: '0' },
    cwd: REPO_ROOT,
    inherit: false,
  })
  void drain(child.stderr).catch(() => undefined)
  const port = yield* Effect.tryPromise({
    try: () => waitForReady(child.stdout),
    catch: (cause) =>
      new AiMockError({ message: cause instanceof Error ? cause.message : String(cause), cause }),
  })
  printJournal('behaviour', `AI mock listening on port ${String(port)}`)
  return aiMockEnv(port, 'behaviour-capture')
})
