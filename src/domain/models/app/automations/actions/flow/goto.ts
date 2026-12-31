/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ConditionGroupSchema } from '../../conditions'
import { InMemoryActionBaseFields } from '../base'

/**
 * Flow Go-To Action (type: flow, operator: goto)
 *
 * Jumps back to an earlier step of the same sequence while a condition holds,
 * so the steps from that one on run again: the shape of "check, wait, check
 * again until it is ready". The target must be an EARLIER step at the same
 * level (the top level, or the same path branch or loop body); a forward or
 * unknown target is refused when the config is validated. `maxJumps` bounds
 * the jumps: once spent with the condition still holding, the run fails,
 * because a loop that never converges is a defect to see, not to skip.
 */
export const FlowGotoActionSchema = Schema.Struct({
  ...InMemoryActionBaseFields,
  type: Schema.Literal('flow').pipe(
    Schema.annotate({
      description: "Constant value 'flow' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('goto').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'flow' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    step: Schema.String.pipe(
      Schema.annotate({
        description:
          'Name of the earlier step, in the same sequence, the run jumps back to. That step and every step after it run again.',
      }),
      Schema.check(Schema.isMinLength(1))
    ),
    condition: ConditionGroupSchema,
    maxJumps: Schema.optional(
      Schema.Finite.pipe(
        Schema.annotate({
          defaultNote: '10',
          description:
            'How many times the run may jump back (1-1000, default 10). Once spent with the condition still holding, the run fails.',
        }),
        Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 1000 }))
      )
    ),
  }).annotate({
    description:
      'The earlier step to jump back to, the condition under which the run jumps, and how many jumps it may make.',
  }),
}).pipe(
  Schema.annotate({
    identifier: 'FlowGotoAction',
    title: 'Flow Go-To Action',
    description:
      'Jump back to an earlier step of the same sequence while a condition holds, a bounded number of times',
  })
)

/** @public */
export type FlowGotoAction = Schema.Schema.Type<typeof FlowGotoActionSchema>
