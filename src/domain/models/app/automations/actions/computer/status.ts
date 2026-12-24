/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ActionBaseFields } from '../base'

/**
 * `computer/status` — the power and network state of the machine the engine
 * runs on, read when the step runs, so a later step can decide whether to go
 * on: wait for mains power before a long export, skip a sync when offline.
 *
 * It takes no props. Nothing samples the machine in the background. A figure
 * the operating system does not give is `unknown` or `null`, never a guess.
 * Done by the engine itself where the operating system has an adapter.
 */
export const ComputerStatusActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('computer').pipe(
    Schema.annotate({
      description: "Constant value 'computer' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('status').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'computer' action family; 'status' reads the machine's power source, battery level and network state",
    })
  ),
  // A record of nothing, not `Schema.Struct({})`: an empty struct accepts any
  // key, and a status step given a prop must be refused at that prop.
  props: Schema.optional(
    Schema.Record(Schema.String, Schema.Never).annotate({
      description: 'status takes no props: leave props out, or write `props: {}`.',
    })
  ),
}).pipe(
  Schema.annotate({
    identifier: 'ComputerStatusAction',
    title: 'Computer Status Action',
    description:
      'Read the state of the machine Sovrium runs on when the step runs. Its output is { power: { source, batteryPercent }, network: { online } }: source is mains, battery or unknown, batteryPercent a number or null (a desktop with no battery answers mains and null), online true or false. A figure the system does not report is unknown or null, never a guess. A later filter step reads it, for example to stop a heavy run on battery. On a system Sovrium cannot read it fails computer_unsupported naming the system.',
  })
)

/** @public */
export type ComputerStatusAction = Schema.Schema.Type<typeof ComputerStatusActionSchema>
