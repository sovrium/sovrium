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
 * Manual Trigger (type: manual)
 *
 * Allows admin-initiated workflow execution via button click in the
 * admin interface or direct API call to the automation endpoint.
 *
 * Optionally requires specific input data (defined via inputSchema)
 * and can be restricted to specific auth roles.
 */
export const ManualTriggerSchema = Schema.Struct({
  type: Schema.Literal('manual').pipe(
    Schema.annotate({
      description: "Constant value 'manual' for type discrimination in discriminated unions",
    })
  ),

  /** Name of this trigger within its automation (defaults to its type) */
  name: Schema.optional(TriggerNameSchema),

  /** How much of a run this trigger starts is kept once it ends (defaults to `full`) */
  history: Schema.optional(TriggerHistorySchema),

  /** Button label for admin interface */
  label: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description: 'Button label in admin interface (e.g., "Export Report", "Sync Data")',
      })
    )
  ),

  /** JSON Schema describing required input fields */
  inputSchema: Schema.optional(
    Schema.Record(Schema.String, Schema.Unknown).pipe(
      Schema.annotate({
        description: 'JSON Schema describing required input fields when manually triggered',
      })
    )
  ),

  /** Role required to trigger this automation */
  requiredRole: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        defaultNote: 'admin',
        description: 'Auth role required to trigger this automation (default: admin)',
      })
    )
  ),

  /**
   * The write-only fields this run's record steps may read as stored, each as
   * `table.field`, for a maintenance run that must tell a real secret from an
   * empty one or keep one it rewrites. A hand-started run otherwise reads a
   * stored write-only value as `***`. The app validation accepts it only
   * beside a declared `requiredRole`, and requires every name to be a field
   * declaring `writeOnly: true`. The starter's role is checked on every start;
   * the revealed values are never kept in the run history, logs or answers,
   * which carry `***` in their place, and the audit trail records who started
   * the run and the names of the fields it revealed.
   */
  revealWriteOnly: Schema.optional(
    Schema.Array(
      Schema.String.pipe(
        Schema.annotate({
          description:
            'A write-only field the run may read as stored, written `table.field` (the table name, a dot, the field name).',
          examples: ['apps.auth_secret'],
        }),
        Schema.check(
          Schema.isPattern(/^[a-zA-Z][a-zA-Z0-9_ -]*\.[a-z][a-z0-9_]*$/, {
            message:
              'Each revealWriteOnly entry names a field as table.field: a table of the app, a dot, then one of its field names',
          })
        )
      )
    ).pipe(
      Schema.annotate({
        description:
          "Write-only fields this run's record steps read as stored, each written `table.field`. Without it, a run started by hand reads a stored write-only value as `***`. Accepted only beside requiredRole, and each name must be a field declaring writeOnly: true. The starter's role is checked on every start, and a starter without it is answered as if the automation did not exist. The values are never kept: the run history, its logs and every answer carry `***` in their place, and the audit trail records who started the run and the names of the fields it revealed.",
        examples: [['apps.auth_secret']],
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'ManualTrigger',
    title: 'Manual Trigger',
    description: 'Admin-initiated workflow execution via button or API call',
  })
)

/** @public */
export type ManualTrigger = Schema.Schema.Type<typeof ManualTriggerSchema>
