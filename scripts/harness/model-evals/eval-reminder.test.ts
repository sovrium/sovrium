/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { READY_CALL_REMINDER } from '@/application/use-cases/ai/assist-model-call'
import {
  OPERATION_EXAMPLES,
  SHAPE_EXAMPLE_WORDS,
} from '@/application/use-cases/config/edit-operation-decode'
import { builderReminder, newRequestFlag } from './eval-reminder'

const answer = (status: string, summary: string) => ({
  role: 'tool',
  content: JSON.stringify({ status, summary }),
})

const HANDED = answer('refused', 'Call add_entities {"entities":[{"name":"Suppliers"}]} instead.')

describe('builderReminder: the product’s rule, called, not restated', () => {
  test('an answer handing a ready call gets the product’s reminder, once per request', async () => {
    const said = await Effect.runPromise(
      Effect.gen(function* () {
        const flag = yield* newRequestFlag
        const first = yield* builderReminder(flag, HANDED)
        const second = yield* builderReminder(flag, HANDED)
        return [first, second]
      })
    )
    expect(said).toEqual([READY_CALL_REMINDER, undefined])
  })

  test('no reminder after a done answer, an answer with no call, or a person’s message', async () => {
    const none = await Effect.runPromise(
      Effect.gen(function* () {
        const flag = yield* newRequestFlag
        return [
          yield* builderReminder(
            flag,
            answer('done', 'Added. You could also call add_page {"page":"list"}.')
          ),
          yield* builderReminder(flag, answer('refused', 'That detail does not exist.')),
          yield* builderReminder(flag, { role: 'user', content: 'add_entities {}' }),
          yield* builderReminder(flag, undefined),
        ]
      })
    )
    expect(none).toEqual([undefined, undefined, undefined, undefined])
  })
})

describe('builderReminder: an operation’s own example is a shape, not a call to make', () => {
  test('no reminder when the only call the answer shows is the shape example', async () => {
    const shape = `"unique" is not something change takes here. ${SHAPE_EXAMPLE_WORDS} change ${OPERATION_EXAMPLES.change}. Nothing was changed.`
    const said = await Effect.runPromise(
      Effect.gen(function* () {
        return yield* builderReminder(yield* newRequestFlag, answer('refused', shape))
      })
    )
    expect(said).toBeUndefined()
  })

  test('a ready call beside the shape example still gets the reminder', async () => {
    const both = `${SHAPE_EXAMPLE_WORDS} change ${OPERATION_EXAMPLES.change}. Call add_entities {"entities":[{"name":"Suppliers"}]} instead.`
    const said = await Effect.runPromise(
      Effect.gen(function* () {
        return yield* builderReminder(yield* newRequestFlag, answer('refused', both))
      })
    )
    expect(said).toBe(READY_CALL_REMINDER)
  })
})
