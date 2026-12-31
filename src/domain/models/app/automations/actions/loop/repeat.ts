/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'
import type { Action } from '../..'

/** The most repetitions a `loop/repeat` may run, whether written or rendered. */
const MAX_REPEAT_TIMES = 10_000

/** Why `maxTimes` beside a written `times` is refused. */
const MAX_TIMES_NEEDS_TEMPLATE =
  '`maxTimes` bounds a `times` that a template renders; a written `times` is its own bound, so remove `maxTimes` or write `times` as a template'

/**
 * Loop Repeat Action (type: loop, operator: repeat)
 *
 * Run the nested actions a set number of times, rather than once per entry of
 * a list. `times` is a whole number written in the config, or a template that
 * renders to one (`{{trigger.data.body.copies}}`); a rendered value that is
 * not a whole number from 0 to `maxTimes` (default 100, at most
 * {@link MAX_REPEAT_TIMES}) fails the step before any repetition runs: a
 * count rendered from a webhook is chosen by whoever calls it, so it gets a
 * bound of its own, far below what a written count may say. `maxTimes` is refused beside a written
 * `times`, which is its own bound. Inside, `{{loop.item}}` is the repetition's
 * number counted from 1 and `{{loop.index}}` its position counted from 0.
 */
export const LoopRepeatActionSchema: Schema.Codec<Action & { readonly type: 'loop' }, unknown> =
  Schema.Struct({
    ...ActionBaseFields,
    type: Schema.Literal('loop').pipe(
      Schema.annotate({
        description: "Constant value 'loop' for type discrimination in discriminated unions",
      })
    ),
    operator: Schema.Literal('repeat').pipe(
      Schema.annotate({
        description:
          "Selects the operation within the 'loop' action family; it decides which props the step takes",
      })
    ),
    props: Schema.Struct({
      times: Schema.Union([
        Schema.Finite.pipe(
          Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: MAX_REPEAT_TIMES }))
        ),
        TemplateStringSchema,
      ]).pipe(
        Schema.annotate({
          description:
            'How many times to run the actions: a whole number from 0 to 10000, or a template rendering to one (e.g. "{{trigger.data.body.copies}}"). A rendered value that is not a whole number from 0 to maxTimes fails the step before any repetition runs.',
        })
      ),
      maxTimes: Schema.optional(
        Schema.Finite.pipe(
          Schema.annotate({
            defaultNote: '100',
            howTo:
              'A count read from a webhook is chosen by whoever calls it, so a templated `times` is held to 100 unless you raise it here. Write `times` as a number instead when the count is fixed.',
            description:
              'The most repetitions a templated times may render to (1-10000, default: 100). Only allowed when times is a template.',
          }),
          Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: MAX_REPEAT_TIMES }))
        )
      ),
      actions: Schema.Array(
        Schema.suspend((): Schema.Codec<Action, unknown> => {
          // A deferred require breaks the import cycle with the ActionSchema
          // union, exactly as in `./each.ts` (which explains the cycle).
          // eslint-disable-next-line @typescript-eslint/no-require-imports -- a deferred require is what breaks the import cycle with the ActionSchema union, as in ./each.ts
          const { ActionSchema } = require('..') as { ActionSchema: Schema.Codec<Action, unknown> }
          return ActionSchema
        })
      ).pipe(
        Schema.annotate({
          description:
            'Actions to run on each repetition. Repetition number from 1: {{loop.item}}; position from 0: {{loop.index}}',
        }),
        Schema.check(Schema.isMinLength(1))
      ),
    })
      .annotate({
        description: 'How many times to repeat, and the actions each repetition runs.',
      })
      .pipe(
        Schema.check(
          Schema.makeFilter(
            (props) => typeof props.times !== 'number' || props.maxTimes === undefined,
            { message: MAX_TIMES_NEEDS_TEMPLATE }
          )
        )
      ),
  }).pipe(
    Schema.annotate({
      identifier: 'LoopRepeatAction',
      title: 'Loop Repeat Action',
      description: 'Run nested actions a set number of times',
    })
  ) as Schema.Codec<Action & { readonly type: 'loop' }, unknown>
