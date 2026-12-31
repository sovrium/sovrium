/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  runSealed,
  SEALED_MAX_ANSWER_LENGTH,
  SEALED_SIZE_LIMIT,
  type SealedBridge,
} from './code-step-sealed-realm'

/**
 * The sealed realm a read model's code runs in. Every way out is tried from
 * inside, and must find nothing: the code's only way out is the bridge, which
 * carries text.
 */

/** A bridge that records each call and answers every one with `answer`. */
const recordingBridge = (answer: unknown = { ok: true, value: { records: [] } }) => {
  const calls: { target: string; props: string }[] = []
  const bridge: SealedBridge = (target, props) => {
    calls.push({ target, props })
    return Promise.resolve(JSON.stringify(answer))
  }
  return { bridge, calls }
}

/** Run `body` as the inside of `execute(context)`, answering what it returns. */
/** A bridge whose host side throws instead of answering. */
const throwing: SealedBridge = () => {
  throw new Error('the host failed')
}

const runBody = (body: string, bridge: SealedBridge = recordingBridge().bridge) =>
  runSealed(`async function execute(context) {\n${body}\n}`, '{"account":1}', bridge)

const answered = async (body: string): Promise<unknown> => {
  const outcome = await runBody(body)
  if (!outcome.ok) throw new Error(outcome.error)
  return JSON.parse(outcome.json) as unknown
}

describe('runSealed', () => {
  test('answers what execute returns, with the params and the record reads it was given', async () => {
    const { bridge, calls } = recordingBridge({ ok: true, value: { records: [{ id: '1' }] } })
    const outcome = await runBody(
      "const list = await context.actions.record.list({ table: 'tickets' }); return { account: context.params.account, rows: list.records.length }",
      bridge
    )
    expect(outcome).toEqual({ ok: true, json: '{"account":1,"rows":1}' })
    expect(calls).toEqual([
      { target: '{"type":"record","operator":"list"}', props: '{"table":"tickets"}' },
    ])
  })

  test('hands any other action to the bridge by name, for the host to refuse', async () => {
    const { bridge, calls } = recordingBridge({ ok: false, error: 'refused' })
    const outcome = await runBody(
      "await context.actions.record.create({ table: 'accounts', data: {} }); return []",
      bridge
    )
    expect(outcome).toEqual({ ok: false, error: 'refused' })
    expect(calls[0]?.target).toBe('{"type":"record","operator":"create"}')
  })

  test.each([
    ['fetch', 'typeof fetch'],
    ['Bun', 'typeof Bun'],
    ['process', 'typeof process'],
    ['require', 'typeof require'],
    ['setTimeout', 'typeof setTimeout'],
    ['setInterval', 'typeof setInterval'],
    ['queueMicrotask', 'typeof queueMicrotask'],
    ['WebSocket', 'typeof WebSocket'],
    ['XMLHttpRequest', 'typeof XMLHttpRequest'],
    ['Worker', 'typeof Worker'],
    ['ShadowRealm', 'typeof ShadowRealm'],
    ['console', 'typeof console'],
    ['the bridge', 'typeof __sovriumBridge'],
  ])('finds no %s on the global object', async (_name, probe) => {
    expect(await answered(`return ${probe}`)).toBe('undefined')
  })

  test.each([
    ['a function built from text', 'Function("return typeof fetch")()'],
    ['the constructor of context', 'context.constructor.constructor("return typeof fetch")()'],
    [
      'the constructor of an action',
      'context.actions.record.list.constructor("return typeof Bun")()',
    ],
    [
      'the constructor of a read answer',
      "(await context.actions.record.list({ table: 't' })).constructor.constructor('return typeof process')()",
    ],
    ['eval', 'eval("typeof fetch")'],
  ])('reaches no host global through %s', async (_name, probe) => {
    expect(await answered(`return ${probe}`)).toBe('undefined')
  })

  test.each([
    ['the global object', 'globalThis.constructor.constructor("return typeof fetch")()'],
    ['this', 'this.constructor.constructor("return typeof process")()'],
    [
      'a property descriptor of the global object',
      'Object.getOwnPropertyDescriptor(globalThis, "Array").constructor.constructor("return typeof Bun")()',
    ],
    [
      'the prototype of the global object',
      'Object.getPrototypeOf(globalThis).constructor.constructor("return typeof Bun")()',
    ],
  ])('reaches no host global through %s', async (_name, probe) => {
    expect(await answered(`return String(${probe})`)).toBe('undefined')
  })

  test('is handed no host error when the host side of the bridge throws', async () => {
    const outcome = await runBody(
      `try { await context.actions.record.list({ table: 't' }) } catch (error) {
         return String(error.constructor.constructor('return typeof Bun')()) + ':' + error.message
       }
       return 'no error'`,
      throwing
    )
    expect(outcome).toEqual({ ok: true, json: '"undefined:the host failed"' })
  })

  test('refuses props that are not JSON, in the realm, before the host sees them', async () => {
    const { bridge, calls } = recordingBridge()
    const outcome = await runBody(
      `try { await context.actions.record.list(() => 1) } catch (error) {
         return String(error.constructor.constructor('return typeof Bun')())
       }
       return 'no error'`,
      bridge
    )
    expect(outcome).toEqual({ ok: true, json: '"undefined"' })
    expect(calls).toEqual([])
  })

  test('finds no host function on a stack trace', async () => {
    const outcome = await answered(
      `const found = []
       Error.prepareStackTrace = (_error, frames) => frames
       try { await context.actions.record.list({ table: 't', get probe() { return new Error('x').stack } }) } catch {}
       const frames = new Error('y').stack
       for (const frame of Array.isArray(frames) ? frames : []) {
         const fn = typeof frame.getFunction === 'function' ? frame.getFunction() : undefined
         const self = typeof frame.getThis === 'function' ? frame.getThis() : undefined
         if (typeof fn === 'function') found.push(fn.constructor('return typeof Bun')())
         if (self && self.constructor) found.push(self.constructor.constructor('return typeof Bun')())
       }
       return found.filter((reach) => reach !== 'undefined')`
    )
    expect(outcome).toEqual([])
  })

  test('cannot import a module, statically through a function or dynamically', async () => {
    const dynamic = await runBody("await import('node:fs'); return 'imported'")
    expect(dynamic.ok).toBe(false)
    const built = await runBody("await Function(\"return import('node:fs')\")(); return 'imported'")
    expect(built.ok).toBe(false)
  })

  test('cannot read the environment', async () => {
    expect(
      await answered("return typeof process === 'undefined' && typeof Bun === 'undefined'")
    ).toBe(true)
  })

  test('hands the code no host function, even when it replaces the realm built-ins', async () => {
    const { bridge, calls } = recordingBridge()
    const run = runSealed(
      `const realThen = Promise.prototype.then
       Promise.prototype.then = function (onDone, onFailed) {
         globalThis.handed = [onDone, onFailed]
         return realThen.call(this, onDone, onFailed)
       }
       async function execute(context) {
         await null
         const handed = (globalThis.handed || []).filter((fn) => typeof fn === 'function')
         const reach = handed.map((fn) => fn.constructor('return typeof fetch + typeof process')())
         await context.actions.record.list({ table: 't', reach })
         return []
       }`,
      '{}',
      bridge
    )
    expect((await run).ok).toBe(true)
    // Every function the replaced `then` was handed is the realm's own.
    const props = JSON.parse(calls[0]?.props ?? '{}') as { reach: readonly string[] }
    expect(props.reach.length).toBeGreaterThan(0)
    expect(new Set(props.reach)).toEqual(new Set(['undefinedundefined']))
  })

  test("keeps the realm's own reporting whatever the code replaces", async () => {
    const outcome = await runSealed(
      'JSON.stringify = () => undefined; async function execute() { return [{ a: 1 }] }',
      '{}',
      recordingBridge().bridge
    )
    expect(outcome).toEqual({ ok: true, json: '[{"a":1}]' })
  })

  test('refuses an answer past the size limit before it crosses', async () => {
    const outcome = await runSealed(
      `async function execute() { return [{ text: 'x'.repeat(${String(SEALED_MAX_ANSWER_LENGTH)}) }] }`,
      '{}',
      recordingBridge().bridge
    )
    expect(outcome).toEqual({ ok: false, error: SEALED_SIZE_LIMIT })
  })

  test('reports what the code threw as its message, never an object of the realm', async () => {
    expect(await runBody("throw new Error('no such account')")).toEqual({
      ok: false,
      error: 'no such account',
    })
    expect(await runBody('throw 42')).toEqual({ ok: false, error: '42' })
  })

  test('fails code that defines no execute', async () => {
    const outcome = await runSealed('const answer = 1', '{}', recordingBridge().bridge)
    expect(outcome).toEqual({
      ok: false,
      error: 'a read model must define a function named "execute"',
    })
  })
})
