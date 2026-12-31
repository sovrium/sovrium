/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { transpileOrFailure } from './code'
import { createCodeLogCollector } from './code-log-collector'
import { runOnWorker } from './code-step-session'
import {
  bridgeRefusal,
  bridgeRefusalOf,
  MAX_ANSWER_BYTES,
  MAX_READS_PER_RUN,
  MAX_ROWS_PER_RUN,
  rowsOfAnswer,
} from './read-only-bridge'
import type { ActionTarget } from './code-step-protocol'

/**
 * The read-only bridge is the whole boundary of a read model's code: an
 * allowlist of three record reads, a check of the tables they name, and the
 * engine's bounds, enforced on a real worker running the sealed realm.
 */

const native = (type: string, operator: string): ActionTarget => ({
  kind: 'native',
  type,
  operator,
})
const run = { reads: ['tickets'], readsSoFar: 0 }

describe('bridgeRefusal', () => {
  test.each(['list', 'read', 'aggregate'])('answers record.%s of a declared table', (operator) => {
    expect(bridgeRefusal(native('record', operator), { table: 'tickets' }, run)).toBeUndefined()
  })

  test.each([
    ['record', 'create'],
    ['record', 'update'],
    ['record', 'delete'],
    ['record', 'restore'],
    ['record', 'upsert'],
    ['record', 'batch'],
    ['record', 'batchCreate'],
    ['record', 'batchUpdate'],
    ['record', 'batchDelete'],
    ['record', 'batchUpsert'],
    ['http', 'get'],
    ['http', 'post'],
    ['ai', 'generate'],
    ['email', 'send'],
    ['connection', 'call'],
    ['automation', 'call'],
    ['file', 'read'],
    ['state', 'set'],
    ['record', 'toString'],
    ['record', '__proto__'],
  ])('refuses %s.%s, naming it, and says a read model only reads', (type, operator) => {
    const refusal = bridgeRefusal(native(type, operator), { table: 'tickets' }, run)
    expect(refusal).toContain(`${type}.${operator} is refused`)
    expect(refusal).toContain('a read model only reads records')
  })

  test('refuses a template call', () => {
    expect(bridgeRefusal({ kind: 'ref', name: 'notify' }, {}, run)).toContain(
      'context.actions.ref is refused'
    )
  })

  test('refuses a read of a table its reads do not name, naming the table', () => {
    expect(bridgeRefusal(native('record', 'list'), { table: 'payroll' }, run)).toBe(
      "record.list read table 'payroll', which this read model's reads do not name"
    )
  })

  test.each([
    ['a list holding the name', { table: ['payroll'] }],
    ['a number', { table: 7 }],
    ['the name padded with spaces', { table: ' payroll ' }],
    ['no table', {}],
    ['an empty name', { table: '' }],
  ])(
    'refuses a read whose table is %s, as the handler would read another table',
    (_name, props) => {
      expect(bridgeRefusal(native('record', 'aggregate'), props, run)).toBeDefined()
    }
  )

  test.each([
    ['a list', ['tickets']],
    ['a number', 5],
  ])('refuses props that are %s', (_name, props) => {
    expect(
      bridgeRefusal(
        native('record', 'list'),
        props as unknown as Readonly<Record<string, unknown>>,
        run
      )
    ).toBeDefined()
  })

  test('refuses a read past the reads a run may make', () => {
    const spent = { reads: ['tickets'], readsSoFar: MAX_READS_PER_RUN }
    expect(bridgeRefusal(native('record', 'list'), { table: 'tickets' }, spent)).toContain(
      `more than ${String(MAX_READS_PER_RUN)} record reads`
    )
  })
})

describe('rowsOfAnswer', () => {
  test('reads a list of rows, one row, or nothing', () => {
    expect(rowsOfAnswer('[{"a":1},{"a":2}]')).toEqual([{ a: 1 }, { a: 2 }])
    expect(rowsOfAnswer('{"a":1}')).toEqual([{ a: 1 }])
    expect(rowsOfAnswer('null')).toEqual([])
  })

  test('refuses what is not rows, and more rows than a run may answer', () => {
    expect(rowsOfAnswer('[1, 2]')).toHaveProperty('error')
    expect(rowsOfAnswer('"text"')).toHaveProperty('error')
    expect(
      rowsOfAnswer(JSON.stringify(Array.from({ length: MAX_ROWS_PER_RUN + 1 }, () => ({}))))
    ).toEqual({ error: 'the read model answered more than 10,000 rows', kind: 'limit:rows' })
  })

  test('names each limit as its own kind, the size refused before the rows are read', () => {
    expect(rowsOfAnswer(`"${'x'.repeat(MAX_ANSWER_BYTES)}"`)).toEqual({
      error: 'the read model answered more than 4 MB',
      kind: 'limit:size',
    })
  })
})

describe('bridgeRefusalOf', () => {
  const run = { reads: ['tickets'], readsSoFar: 0 }
  test('gives each refusal its kind, naming the action or the table', () => {
    expect(bridgeRefusalOf(native('record', 'create'), { table: 'tickets' }, run)?.kind).toBe(
      'refused-action:record.create'
    )
    expect(bridgeRefusalOf(native('record', 'list'), { table: 'payroll' }, run)?.kind).toBe(
      'undeclared-table:payroll'
    )
    const spent = { reads: ['tickets'], readsSoFar: MAX_READS_PER_RUN }
    expect(bridgeRefusalOf(native('record', 'list'), { table: 'tickets' }, spent)?.kind).toBe(
      'limit:record-reads'
    )
  })
})

/** Run `body` as `execute(context)` on a real sealed worker, every call through the bridge's allowlist. */
const onSealedWorker = (
  body: string,
  options: { readonly timeoutMs?: number; readonly answer?: unknown } = {}
) => {
  const compiled = transpileOrFailure(`async function execute(context) {\n${body}\n}`)
  if ('failure' in compiled) throw new Error('did not compile')
  const dispatched: string[] = []
  const outcome = Effect.runPromise(
    runOnWorker({
      source: compiled.source,
      data: { inputData: {}, env: {}, run: { attempt: 1 }, params: { account: 1 } },
      sealed: true,
      quiet: true,
      timeoutMs: options.timeoutMs ?? 5000,
      log: createCodeLogCollector().log,
      refuse: (target, props) => bridgeRefusal(target, props, run),
      dispatchers: {
        invokeTemplate: () => Promise.reject(new Error('refused')),
        invokeNativeAction: (type, operator) => {
          dispatched.push(`${type}.${operator}`)
          return Promise.resolve(options.answer ?? { records: [{ id: '1', subject: 'Blank PDF' }] })
        },
      },
    })
  )
  return { outcome, dispatched }
}

describe('a read model on its worker', () => {
  test('answers its rows from the reads the bridge answered', async () => {
    const { outcome, dispatched } = onSealedWorker(
      "const list = await context.actions.record.list({ table: 'tickets' }); return list.records.map((r) => ({ subject: r.subject, account: context.params.account }))"
    )
    expect(await outcome).toEqual({
      status: 'success',
      output: { json: '[{"subject":"Blank PDF","account":1}]' },
    })
    expect(dispatched).toEqual(['record.list'])
  })

  test.each([
    ["context.actions.record.create({ table: 'tickets', data: {} })", 'record.create'],
    ["context.actions.record.delete({ table: 'tickets', id: '1' })", 'record.delete'],
    ["context.actions.http.get({ url: 'http://127.0.0.1:1' })", 'http.get'],
    ["context.actions.ai.generate({ prompt: 'x' })", 'ai.generate'],
    ["context.actions.email.send({ to: 'a@b.c' })", 'email.send'],
    ["context.actions.automation.call({ name: 'x' })", 'automation.call'],
  ])(
    'ends the run on %s even when the code catches the refusal, dispatching nothing',
    async (call, action) => {
      const { outcome, dispatched } = onSealedWorker(
        `try { await ${call} } catch {} return [{ wrote: true }]`
      )
      const ended = await outcome
      expect(ended.status).toBe('failure')
      expect(ended.error).toContain(`${action} is refused`)
      expect(dispatched).toEqual([])
    }
  )

  test('ends the run on a read of a table its reads do not name', async () => {
    const { outcome, dispatched } = onSealedWorker(
      "await context.actions.record.list({ table: 'payroll' }); return []"
    )
    expect((await outcome).error).toContain("table 'payroll'")
    expect(dispatched).toEqual([])
  })

  test('finds no fetch, process, environment, timer or Bun on the worker realm', async () => {
    const { outcome } = onSealedWorker(
      'return [{ seen: [typeof fetch, typeof process, typeof Bun, typeof setTimeout, typeof require, typeof ShadowRealm].join() }]'
    )
    expect(await outcome).toEqual({
      status: 'success',
      output: { json: '[{"seen":"undefined,undefined,undefined,undefined,undefined,undefined"}]' },
    })
  })

  test('is stopped at its time ceiling, whatever it is doing', async () => {
    const busy = onSealedWorker('while (true) {}', { timeoutMs: 300 })
    expect((await busy.outcome).error).toBe('code action exceeded timeout of 300ms')
    const waiting = onSealedWorker('await new Promise(() => {}); return []', { timeoutMs: 300 })
    expect((await waiting.outcome).error).toBe('code action exceeded timeout of 300ms')
  })

  test('cannot import a module', async () => {
    const { outcome } = onSealedWorker(
      "const fs = await import('node:fs'); return [{ fs: typeof fs }]"
    )
    expect((await outcome).status).toBe('failure')
  })
})
