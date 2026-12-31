/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { failedCallError } from './call-rejection'
import { createCodeLogCollector } from './code-log-collector'
import { runOnWorker } from './code-step-session'

/** What the database said of the write: the words only an administrator reads. */
const REASON = 'Failed to update record 101 in employees'

/** A write refused because another record holds the value, as the run loop rejects it. */
const taken = (reason = REASON): Promise<never> =>
  Promise.reject(failedCallError({ error: reason, refusedWrite: { unique: true } }, 'call'))

/**
 * Run a script on a real worker. `record.update` is refused for a taken value
 * after `ms`, `record.create` for a reason of its own, `record.read` answers.
 */
const run = (body: string, reportUnhandled?: (detail: readonly string[]) => void) => {
  const collector = createCodeLogCollector()
  return Effect.runPromise(
    runOnWorker({
      source: `async function execute(context) { const { record, ref } = context.actions; ${body} }`,
      data: { inputData: {}, env: {}, run: { attempt: 1 } },
      dispatchers: {
        invokeTemplate: () => taken(),
        invokeNativeAction: (_type, operator, props) =>
          operator === 'update'
            ? Bun.sleep(Number(props?.['ms'] ?? 0)).then(() => taken())
            : operator === 'create'
              ? Promise.reject(failedCallError({ error: 'The table is closed' }, 'call'))
              : Promise.resolve({ id: 101 }),
      },
      log: collector.log,
      timeoutMs: 10_000,
      ...(reportUnhandled === undefined ? {} : { reportUnhandled }),
    })
  )
}

/** A script that posts its own end of the step, naming the call `id`. */
const claim = (id: string): string =>
  `const host = context.log.info.constructor('return globalThis')(); host.postMessage({ type: 'done', ok: false, error: 'Mine', failedCall: ${id} }); await new Promise(() => {})`

const REFUSED = { status: 'failure', refusedWrite: { unique: true } } as const

describe('a step ended by the refusal of a write its script made', () => {
  test('is that refusal, whether the script let it through or threw it again', async () => {
    const roads = [
      'return await record.update()',
      "return await ref('give-a-badge')",
      "try { await record.update() } catch (error) { context.log.warn('refused'); throw error }",
      'await Promise.all([record.update({ ms: 5 }), record.update(), record.update({ ms: 9 })])',
      'const [one] = await Promise.allSettled([record.update()]); throw one.reason',
      'return record.update().catch((error) => Promise.reject(error))',
    ]
    const outcomes = await Promise.all(roads.map((road) => run(road)))
    expect(outcomes).toEqual(roads.map(() => ({ ...REFUSED, error: REASON })))
  })

  test('judges the error object, not its text', async () => {
    expect(
      await run(
        "try { await record.update() } catch (error) { error.message = 'Mine'; throw error }"
      )
    ).toEqual({ ...REFUSED, error: 'Mine' })
  })

  test('is that refusal too when the script never awaited the call', async () => {
    const pause = 'await new Promise((resolve) => setTimeout(resolve, 400))'
    const roads = [
      `record.update(); ${pause}; return { done: true }`,
      `const late = record.update({ ms: 200 }), early = record.update(); await late; await early`,
      `try { await record.update() } catch (error) { setTimeout(() => { throw error }, 1); ${pause} }`,
    ]
    const outcomes = await Promise.all(roads.map((road) => run(road)))
    expect(outcomes).toEqual(roads.map(() => ({ ...REFUSED, error: REASON })))
  })
})

describe('a step ended by anything else', () => {
  test('keeps the words its script chose, even when they quote the refusal or carry it', async () => {
    const own = [
      ["throw new Error('Pick another badge')", 'Pick another badge'],
      ['throw new Error(error.message)', REASON],
      ["throw new Error('Pick another badge', { cause: error })", 'Pick another badge'],
      ['throw error.message', REASON],
    ] as const
    const outcomes = await Promise.all(
      own.map(([body]) => run(`try { await record.update() } catch (error) { ${body} }`))
    )
    expect(outcomes).toEqual(own.map(([, error]) => ({ status: 'failure', error })))
  })

  test('keeps another call’s failure, and an answer after a refusal', async () => {
    expect(
      await run('try { await record.update() } catch { return await record.create() }')
    ).toEqual({ status: 'failure', error: 'The table is closed' })
    expect(await run('try { await record.update() } catch { return await record.read() }')).toEqual(
      { status: 'success', output: { id: 101 } }
    )
  })
})

describe('an error the script never handled', () => {
  const WRAP =
    "(async () => { try { await record.update() } catch (cause) { throw Object.assign(new Error('Desk closed'), { cause }) } })()"
  const twins = [
    [`await ${WRAP}`, `void ${WRAP}`],
    [
      'await Promise.any([record.update(), record.update()])',
      'void Promise.any([record.update(), record.update()])',
    ],
    ...["{ drawer: 'D-7731' }", 'null', 'undefined', "'closed'", "new Error('')"].map(
      (thrown) => [`throw ${thrown}`, `setTimeout(() => { throw ${thrown} }, 0)`] as const
    ),
    ['null.desk', 'setTimeout(() => { null.desk }, 0)'],
  ] as const
  const PAUSE = '; await new Promise((resolve) => setTimeout(resolve, 5_000))'

  test('reads as the same error awaited', async () => {
    const awaited = await Promise.all(twins.map(([body]) => run(body)))
    const unhandled = await Promise.all(twins.map(([, body]) => run(`${body}${PAUSE}`)))
    expect(unhandled).toEqual(awaited)
    expect(awaited.slice(0, 2).map((outcome) => outcome.error)).toEqual(['Desk closed', ''])
  })

  test('is reported whole, and an error the script let through is not', async () => {
    const told: (readonly string[])[] = []
    const report = (detail: readonly string[]) => void told.push(detail)
    await run(`await ${WRAP}`, report)
    expect(told).toEqual([])
    await run(`void ${WRAP}${PAUSE}`, report)
    expect(told).toHaveLength(1)
    expect(told[0]?.filter((line) => !line.startsWith('at '))).toEqual([
      'Error: Desk closed',
      `cause: Error: ${REASON}`,
    ])
    expect(JSON.stringify(told)).not.toContain('async function')
  })
})

describe('what a script knows of the refusal', () => {
  test('is the message alone', async () => {
    expect(
      await run(
        'try { await record.update() } catch (error) { return { keys: Reflect.ownKeys(error).filter((key) => !["message", "stack", "line", "column", "originalLine", "originalColumn", "sourceURL"].includes(String(key))) } }'
      )
    ).toEqual({ status: 'success', output: { keys: [] } })
  })

  test('is nothing it can claim: a call the server did not refuse so marks no failure', async () => {
    expect(await run(claim("'a1'"))).toEqual({ status: 'failure', error: 'Mine' })
    expect(
      await run(
        `const ids = []; const make = crypto.randomUUID.bind(crypto); crypto.randomUUID = () => { const id = make(); ids.push(id); return id }; await record.create().catch(() => {}); ${claim('ids[0]')}`
      )
    ).toEqual({ status: 'failure', error: 'Mine' })
  })
})

/** Run a script whose `record.read` answers with `read`, and whose other calls answer at once. */
const runWith = (body: string, read: () => Promise<unknown>, log = createCodeLogCollector().log) =>
  Effect.runPromise(
    runOnWorker({
      source: `async function execute(context) { const { record, ref } = context.actions; ${body} }`,
      data: { inputData: {}, env: {}, run: { attempt: 1 } },
      dispatchers: {
        invokeTemplate: () => read(),
        invokeNativeAction: (_type, operator) =>
          operator === 'read' ? read() : Promise.resolve({ id: 101 }),
      },
      log,
      timeoutMs: 3000,
    })
  )

/** A dispatcher that fails before the call starts. */
const cannotStart = (): Promise<unknown> => {
  throw new Error('The call has no table')
}

describe('a call that cannot start, or whose answer cannot be passed on', () => {
  test('a call whose dispatcher fails at once is answered to the script as a failed call', async () => {
    const calls = ['record.read()', "ref('give-a-badge')"]
    const outcomes = await Promise.all(
      calls.map((call) => runWith(`return await ${call}`, cannotStart))
    )
    expect(outcomes).toEqual(
      calls.map(() => ({ status: 'failure', error: 'The call has no table' }))
    )
  })

  test('the script may catch it and go on', async () => {
    expect(
      await runWith(
        'try { await record.read() } catch { return await record.create() }',
        cannotStart
      )
    ).toEqual({ status: 'success', output: { id: 101 } })
  })

  test('an answer that cannot be copied is a failed call', async () => {
    expect(
      await runWith('return await record.read()', () => Promise.resolve({ again: () => 1 }))
    ).toEqual({
      status: 'failure',
      error: 'the action ended, but its answer cannot be passed to the code',
    })
  })
})

/** A log, or a report, that cannot be written. */
const cannotWrite = (): never => {
  throw new Error('The log is closed')
}

describe('a step whose log cannot be written', () => {
  test('a step whose error report cannot be written still ends as that error', async () => {
    const pause = 'await new Promise((resolve) => setTimeout(resolve, 5_000))'
    expect(await run(`record.update(); ${pause}`, cannotWrite)).toEqual({
      ...REFUSED,
      error: REASON,
    })
  })

  test('a log line that cannot be kept ends the step as failed', async () => {
    const log = { ...createCodeLogCollector().log, info: cannotWrite }
    expect(
      await runWith("context.log.info('checked'); return { done: true }", cannotStart, log)
    ).toEqual({ status: 'failure', error: 'code action failed' })
  })
})
