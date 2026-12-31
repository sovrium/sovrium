/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  AutomationRunRepository,
  type CreateStepInput,
  type PersistedStep,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { maskEarlierRows } from './earlier-rows'

const PASSWORD = 'Verger-91-Ouest'

const row = (stepIndex: number, output: unknown, nested: unknown = null) =>
  ({
    actionName: `step${String(stepIndex)}`,
    stepIndex,
    status: 'completed',
    input: null,
    output,
    error: null,
    logs: null,
    reads: null,
    nested,
    clientError: null,
  }) as PersistedStep

/** The rows `maskEarlierRows` writes again over `rows`. */
const rewritten = async (rows: readonly PersistedStep[], passwords: readonly string[]) => {
  const written: CreateStepInput[] = []
  await Effect.runPromise(
    maskEarlierRows({ runId: 'run-1', beforeRow: 2, passwords }).pipe(
      Effect.provideService(AutomationRunRepository, {
        findStepsByRunId: () => Effect.succeed(rows),
        updateStep: ({ step }: { readonly step: CreateStepInput }) =>
          Effect.sync(() => {
            written.push(step)
          }),
      } as unknown as AutomationRunRepository['Service'])
    )
  )
  return written
}

describe('the rows stored before a wait, once a later step shows which text was a password', () => {
  test('are masked, the place kept, and only those that held it', async () => {
    const rows = [
      row(0, { draft: PASSWORD, note: 'Nora *** Petit' }, { hidden: [] }),
      row(1, { sent: true }),
      row(2, { draft: PASSWORD }),
    ]
    const written = await rewritten(rows, [PASSWORD])
    expect(written.map(({ stepIndex }) => stepIndex)).toEqual([0])
    expect(written[0]?.output).toEqual({ draft: '***', note: 'Nora *** Petit' })
    expect(written[0]?.nested).toEqual({ hidden: ['/draft'] })
  })

  test('keep the places they already had', async () => {
    const hidden = { hidden: ['/token'] }
    const written = await rewritten([row(0, { token: '***', draft: PASSWORD }, hidden)], [PASSWORD])
    expect(written[0]?.nested).toEqual({ hidden: ['/token', '/draft'] })
  })

  test('are left alone when the run met no password', async () => {
    expect(await rewritten([row(0, { draft: PASSWORD })], [])).toEqual([])
  })
})
