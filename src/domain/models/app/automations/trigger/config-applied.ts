/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TriggerHistorySchema } from './trigger-history'
import { TriggerNameSchema } from './trigger-name'

/**
 * Config Applied Trigger
 *
 * Fires once each time the running app takes a configuration it had not
 * applied before: at start after a deploy, or when a reload applies an edited
 * file. A restart on the same configuration does not fire it, and several
 * processes taking the same configuration fire it once between them.
 *
 * Trigger data context (never the configuration's content):
 * - {{trigger.data.version}} — the applied configuration's checksum
 * - {{trigger.data.previousVersion}} — the one it replaced (absent the first time)
 * - {{trigger.data.source}} — `start` or `reload`
 * - {{trigger.data.files}} — the config files whose content changed
 * - {{trigger.data.pages}} — the paths of the pages added, removed or changed
 * - {{trigger.data.appliedAt}} — ISO timestamp
 */
export const ConfigAppliedTriggerSchema = Schema.Struct({
  type: Schema.Literal('config-applied').pipe(
    Schema.annotate({
      description:
        "Constant value 'config-applied' for type discrimination in discriminated unions",
    })
  ),

  /** Name of this trigger within its automation (defaults to its type) */
  name: Schema.optional(TriggerNameSchema),

  /** How much of a run this trigger starts is kept once it ends (defaults to `full`) */
  history: Schema.optional(TriggerHistorySchema),
}).pipe(
  Schema.annotate({
    identifier: 'ConfigAppliedTrigger',
    title: 'Config Applied Trigger',
    description:
      'Start an automation once each time the app applies a configuration it had not applied before: at start after a deploy, or when a reload applies an edited file. The run receives the new and previous versions, the files whose content changed and the paths of the pages that changed, never the configuration itself. A restart on the same configuration starts nothing.',
  })
)

/** @public */
export type ConfigAppliedTrigger = Schema.Schema.Type<typeof ConfigAppliedTriggerSchema>
