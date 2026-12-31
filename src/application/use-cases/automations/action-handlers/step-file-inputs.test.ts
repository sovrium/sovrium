/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { createRunWrittenFiles, PRE_EXISTING_BYTES, RUN_BYTES } from './run-written-files'
import {
  builtFromStepRunBytes,
  inputCarriesRunBytes,
  noteStepFileInput,
  stepFileInputs,
  tallyStepFileInputs,
} from './step-file-inputs'

const written = createRunWrittenFiles()
written.record('message-attachments', 'devis.pdf', RUN_BYTES)
written.record('message-attachments', 'copie.pdf', PRE_EXISTING_BYTES)

const run = <A>(program: Effect.Effect<A>): Promise<A> => Effect.runPromise(program)

describe('inputCarriesRunBytes', () => {
  test('a stored key reads its standing from the ledger, any other input says its own', () => {
    expect(inputCarriesRunBytes(written, { label: 'a', key: 'devis.pdf' })).toBe(true)
    expect(inputCarriesRunBytes(written, { label: 'b', key: 'copie.pdf' })).toBe(false)
    expect(inputCarriesRunBytes(written, { label: 'c', key: 'contrat.pdf' })).toBe(false)
    expect(inputCarriesRunBytes(undefined, { label: 'd', key: 'devis.pdf' })).toBe(false)
    expect(inputCarriesRunBytes(written, { label: 'e', carriesRunBytes: true })).toBe(true)
  })
})

describe('tallyStepFileInputs', () => {
  test('built from data alone, the step carries run bytes', async () => {
    expect(await run(tallyStepFileInputs(builtFromStepRunBytes(written)))).toBe(true)
  })

  test('one input that is not the run bytes is enough to take them away', async () => {
    const step = Effect.gen(function* () {
      yield* noteStepFileInput({ label: 'file "devis.pdf"', key: 'devis.pdf' })
      yield* noteStepFileInput({ label: 'asset "logo.png"', carriesRunBytes: false })
      return yield* builtFromStepRunBytes(written)
    })
    expect(await run(tallyStepFileInputs(step))).toBe(false)
  })

  test('outside a tally nothing is noted, and nothing counts as built from run bytes', async () => {
    const step = Effect.gen(function* () {
      yield* noteStepFileInput({ label: 'file "devis.pdf"', key: 'devis.pdf' })
      return { inputs: yield* stepFileInputs, built: yield* builtFromStepRunBytes(written) }
    })
    const { inputs, built } = await run(step)
    expect(inputs).toEqual({ active: false, inputs: [] })
    expect(built).toBe(false)
  })

  test('each step has its own tally, and an inner one also reports to the outer', async () => {
    const step = Effect.gen(function* () {
      yield* tallyStepFileInputs(noteStepFileInput({ label: 'file "copie.pdf"', key: 'copie.pdf' }))
      return yield* stepFileInputs
    })
    const { inputs } = await run(tallyStepFileInputs(step))
    expect(inputs.map((input) => input.label)).toEqual(['file "copie.pdf"'])
    const fresh = await run(tallyStepFileInputs(stepFileInputs))
    expect(fresh.inputs).toEqual([])
  })
})
