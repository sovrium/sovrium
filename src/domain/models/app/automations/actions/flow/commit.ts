/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { InMemoryActionBaseFields } from '../base'

/**
 * Flow Commit Action (type: flow, operator: commit)
 *
 * In an automation with `onFailure: rollback`, keeps every record write made
 * before this step: a later failure undoes only what was written after it.
 */
export const FlowCommitActionSchema = Schema.Struct({
  ...InMemoryActionBaseFields,
  type: Schema.Literal('flow').pipe(
    Schema.annotate({
      description: "Constant value 'flow' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('commit').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'flow' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({}).annotate({
    description: 'A commit step takes no props: write `props: {}`.',
  }),
}).pipe(
  Schema.annotate({
    identifier: 'FlowCommitAction',
    title: 'Flow Commit Action',
    description:
      'Keep every record write made so far: with `onFailure: rollback`, a later failure undoes only the writes made after this step. Only allowed in an automation with `onFailure: rollback`.',
  })
)

/** @public */
export type FlowCommitAction = Schema.Schema.Type<typeof FlowCommitActionSchema>
