/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { createCodeLogCollector } from './code-log-collector'
import { runOnWorker } from './code-step-session'
import { SEALED_WORKER_REMOVED_GLOBALS } from './code-step-worker-seal'

const scratch = await mkdtemp(join(tmpdir(), 'sovrium-worker-seal-'))
afterAll(() => rm(scratch, { recursive: true, force: true }))

/**
 * A worker that seals its own scope as a sealed run's worker does, then
 * probes, FROM THE WORKER'S SCOPE, every global a way out of the realm would
 * look for, and every way to compile an `import()`.
 */
const PROBE_WORKER = (sealPath: string): string => `
import { sealWorkerScope } from ${JSON.stringify(sealPath)}
const kept = sealWorkerScope(globalThis)
const reach = (name) => {
  const value = globalThis[name]
  if (value === undefined) return 'absent'
  try { typeof value === 'function' ? value() : value.toString(); return 'reachable' } catch { return 'refused' }
}
const compile = (make) => { try { make(); return 'reachable' } catch { return 'refused' } }
const globals = Object.fromEntries(${JSON.stringify([...SEALED_WORKER_REMOVED_GLOBALS])}.filter((name) => name !== 'Bun').map((name) => [name, reach(name)]))
const bun = Object.fromEntries(Reflect.ownKeys(Bun).filter((key) => typeof key === 'string' && !kept.includes('Bun.' + key)).map((key) => { try { Bun[key](); return [key, 'reachable'] } catch { return [key, 'refused'] } }))
const compilers = {
  function: compile(() => (function () {}).constructor('return 1')),
  async: compile(() => (async function () {}).constructor('return import("node:fs")')),
  generator: compile(() => (function* () {}).constructor('yield 1')),
  asyncGenerator: compile(() => (async function* () {}).constructor('yield 1')),
}
postMessage({ globals, compilers, kept, bun })
`

/** Run the probe worker and read what it found. */
const probe = async (): Promise<{
  readonly globals: Readonly<Record<string, string>>
  readonly compilers: Readonly<Record<string, string>>
  readonly kept: readonly string[]
  readonly bun: Readonly<Record<string, string>>
}> => {
  const file = join(scratch, 'probe-worker.ts')
  await writeFile(file, PROBE_WORKER(join(import.meta.dir, 'code-step-worker-seal.ts')))
  const worker = new Worker(file)
  try {
    return await new Promise((resolve, reject) => {
      worker.addEventListener('message', (event) => resolve(event.data))
      worker.addEventListener('error', (event) => reject(new Error(event.message)))
    })
  } finally {
    worker.terminate()
  }
}

describe('sealWorkerScope', () => {
  test('leaves the network, files, processes, timers and modules absent or refusing in the worker', async () => {
    const { globals } = await probe()
    for (const name of [
      'fetch',
      'process',
      'require',
      'WebSocket',
      'Worker',
      'setTimeout',
      'setInterval',
      'eval',
      'Function',
    ]) {
      expect([name, globals[name]]).toEqual([name, expect.stringMatching(/^(absent|refused)$/)])
    }
    expect(Object.values(globals)).not.toContain('reachable')
  })

  test('makes every member of Bun refuse but those the runtime holds read-only, which it names', async () => {
    const { kept, bun } = await probe()
    expect(Object.values(bun)).not.toContain('reachable')
    expect(kept.every((name) => name.startsWith('Bun.'))).toBe(true)
    // Read-only on every thread in Bun 1.4.5: named so an upgrade that changes the list is seen
    for (const name of [
      'Bun.spawn',
      'Bun.file',
      'Bun.write',
      'Bun.connect',
      'Bun.serve',
      'Bun.$',
    ]) {
      expect(kept).not.toContain(name)
    }
  })

  test('refuses every way to compile text into code, so no import() can be written', async () => {
    const { compilers } = await probe()
    expect(compilers).toEqual({
      function: 'refused',
      async: 'refused',
      generator: 'refused',
      asyncGenerator: 'refused',
    })
  })
})

/** Run `source` on a worker that only computes; how it ended, and what it asked the server. */
const computing = async (source: string) => {
  const asked: string[] = []
  const outcome = await Effect.runPromise(
    runOnWorker({
      source,
      data: { inputData: { price: 2 }, env: {}, run: { attempt: 1 } },
      ...{ computesOnly: true, refuse: () => 'this step only computes' },
      ...{ quiet: true, timeoutMs: 5000, log: createCodeLogCollector().log },
      dispatchers: {
        invokeTemplate: () => Promise.reject(new Error('no template')),
        invokeNativeAction: (type, operator) => {
          asked.push(`${type}.${operator}`)
          return Promise.resolve({})
        },
      },
    })
  )
  return { outcome, asked }
}

describe('a run that only computes', () => {
  test('answers from its input, with no actions in its context', async () => {
    const { outcome, asked } = await computing(
      'async function execute(context) { return { total: context.inputData.price * 2, held: typeof context.actions } }'
    )
    expect(outcome).toMatchObject({
      status: 'success',
      output: { total: 4, held: 'undefined' },
    })
    expect(asked).toEqual([])
  })

  test('fails when its code calls an action all the same', async () => {
    const { outcome, asked } = await computing(
      "async function execute(context) { return await context.actions.record.list({ table: 'notices' }) }"
    )
    expect(outcome.status).toBe('failure')
    expect(asked).toEqual([])
  })
})

describe('a sealed run on its stripped worker', () => {
  test('still reads records through the bridge', async () => {
    const asked: string[] = []
    const outcome = await Effect.runPromise(
      runOnWorker({
        source: `async function execute(context) {
  const answer = await context.actions.record.list({ table: 'notices' })
  return answer.records.map((notice) => ({ title: notice.title, timers: typeof setTimeout }))
}`,
        data: { inputData: {}, env: {}, run: { attempt: 1 }, params: {} },
        sealed: true,
        quiet: true,
        timeoutMs: 5000,
        log: createCodeLogCollector().log,
        dispatchers: {
          invokeTemplate: () => Promise.reject(new Error('no template')),
          invokeNativeAction: (type, operator) => {
            asked.push(`${type}.${operator}`)
            return Promise.resolve({ records: [{ title: 'Bake sale' }] })
          },
        },
      })
    )
    expect(asked).toEqual(['record.list'])
    expect(outcome).toEqual({
      status: 'success',
      output: { json: JSON.stringify([{ title: 'Bake sale', timers: 'undefined' }]) },
    })
  })
})
