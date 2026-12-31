/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ActionBaseFields } from '../base'

/**
 * `computer/keepAwake` — keeps the machine the engine runs on from sleeping
 * while the run works, from this step until the run ends.
 *
 * It takes no props, so a weak model cannot get it wrong. The hold is the
 * run's: released while the run waits (a `delay`, an approval), taken again
 * when it resumes, released at its end, and capped in time held by the
 * operator (`SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS`). Done by the engine itself.
 */
export const ComputerKeepAwakeActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('computer').pipe(
    Schema.annotate({
      description: "Constant value 'computer' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('keepAwake').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'computer' action family; 'keepAwake' keeps the machine from sleeping while the run works",
    })
  ),
  // A record of nothing, not `Schema.Struct({})`: an empty struct accepts any
  // key, and a keepAwake step given a prop must be refused at that prop.
  props: Schema.optional(
    Schema.Record(Schema.String, Schema.Never).annotate({
      description: 'keepAwake takes no props: leave props out, or write `props: {}`.',
    })
  ),
}).pipe(
  Schema.annotate({
    identifier: 'ComputerKeepAwakeAction',
    title: 'Computer Keep Awake Action',
    description:
      'Keep the machine Sovrium runs on from sleeping from this step until the run ends, whatever its outcome. Waiting (a delay, an approval) releases the hold and resuming takes it again; a second keepAwake step changes nothing. The operator caps the time held in total (SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS, 4 hours by default); reaching it releases the hold and the run carries on. It does not keep the screen on, and the person can still put the machine to sleep. Its output is { heldUntil }, when the cap would release it.',
  })
)

/** @public */
export type ComputerKeepAwakeAction = Schema.Schema.Type<typeof ComputerKeepAwakeActionSchema>
