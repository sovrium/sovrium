/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { FlowCommitActionSchema } from './commit'
import { FlowGotoActionSchema } from './goto'
import { FlowStopActionSchema } from './stop'

/**
 * Flow Action — union of the run-control operators: `stop` ends the run,
 * `goto` jumps back to an earlier step while a condition holds
 */
export const FlowActionSchema = Schema.Union([
  FlowStopActionSchema,
  FlowGotoActionSchema,
  FlowCommitActionSchema,
]).pipe(
  Schema.annotate({
    identifier: 'FlowAction',
    title: 'Flow Action',
    description:
      'Run control: stop the run, or jump back to an earlier step while a condition holds',
  })
)

/** @public */
export type FlowAction = Schema.Schema.Type<typeof FlowActionSchema>
