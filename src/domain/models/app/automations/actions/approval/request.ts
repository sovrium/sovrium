/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'

/** A reminder interval: a whole number of hours or days, or of minutes from 60. */
const REMINDER_INTERVAL = /^(?:[1-9]\d*\s*[hd]|(?:[6-9]\d|[1-9]\d{2,})\s*m)$/

/**
 * Approval Action (type: approval, operator: request)
 *
 * Pause automation execution and request human approval before continuing.
 * The automation run enters a 'waiting' state until an approver responds.
 *
 * Requires app.auth to be configured (to identify approvers).
 */
export const ApprovalRequestActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('approval').pipe(
    Schema.annotate({
      description: "Constant value 'approval' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('request').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'approval' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    /**
     * Who can approve — literal 'all-admins' or array of emails/role names.
     * Checked against the caller's session when the request is resolved;
     * templated entries are rendered once, when the request is created.
     */
    approvers: Schema.optional(
      Schema.Union([
        Schema.Literal('all-admins'),
        Schema.Array(TemplateStringSchema).pipe(Schema.check(Schema.isMinLength(1))),
      ]).pipe(
        Schema.annotate({
          description:
            'Who may resolve the request: "all-admins" (any admin: the built-in admin role or the top role the app declares; a read-only operator role is not one) or an array of email addresses and role names. Anyone else is answered as if the request did not exist. Omitted means all-admins.',
        })
      )
    ),

    /**
     * How many of the approvers must agree. `any` (the default) lets the first
     * answer decide, as before. `all`, `majority` or a number count each
     * approver's answer once, among the accounts the request resolved when it
     * was raised, and decide the request once the count is reached or can no
     * longer be.
     */
    require: Schema.optional(
      Schema.Union([
        Schema.Literals(['any', 'all', 'majority']),
        Schema.Finite.pipe(
          Schema.annotate({ description: 'How many approvals decide it, 1 to 50' }),
          Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 50 }))
        ),
      ]).pipe(
        Schema.annotate({
          defaultNote: 'any',
          description:
            "How many approvers must approve: 'any' (the first answer decides), 'all', 'majority' (more than half) or a number from 1 to 50. The approvers counted are the accounts the request resolved when it was raised, at most 50; each answers once. The request is approved once enough approve, and rejected once too few are left to approve. Only with the default approve and reject options.",
        })
      )
    ),

    /**
     * The record the request is about. The request is listed on that record
     * (`GET /api/tables/{table}/records/{id}/approvals`) to whoever may read
     * it, and with `lock: true` the record refuses every change and deletion
     * until the request is decided, expires or its run is cancelled.
     */
    record: Schema.optional(
      Schema.Struct({
        table: Schema.String.pipe(Schema.annotate({ description: 'The table holding the record' })),
        id: TemplateStringSchema.pipe(
          Schema.annotate({
            description:
              'The record id, usually a template such as {{trigger.data.input.recordId}}; rendered once, when the request is raised',
          })
        ),
        lock: Schema.optional(
          Schema.Boolean.pipe(
            Schema.annotate({
              defaultNote: 'false',
              description:
                'Refuse every change to the record and its deletion, by anyone and on every road, while the request waits (default: false)',
            })
          )
        ),
      }).pipe(
        Schema.annotate({
          description:
            'Attach the request to one record: it is listed on that record for whoever may read it, and `lock: true` freezes the record until the request is decided. A record that does not exist, or that the run may not read, fails the step before anything is sent.',
        })
      )
    ),

    /**
     * Whole tables the request is about. The request is listed on each
     * (`GET /api/tables/{table}/approvals`) to whoever may read it, and with
     * `lock: true` every record of them refuses creation, change and deletion
     * until the request is decided, expires or its run is cancelled. Each name
     * is written literally; `record` and `tables` are exclusive (validate).
     */
    tables: Schema.optional(
      Schema.Struct({
        names: Schema.Array(
          Schema.String.pipe(
            Schema.annotate({ description: 'A table of the app, by its name' }),
            Schema.check(Schema.isMinLength(1))
          )
        ).pipe(
          Schema.annotate({ description: 'The tables the request is about, each named once' }),
          Schema.check(Schema.isMinLength(1), Schema.isMaxLength(20))
        ),
        lock: Schema.optional(
          Schema.Boolean.pipe(
            Schema.annotate({
              defaultNote: 'false',
              description:
                'Refuse every new record, change and deletion in these tables, by anyone and on every road, while the request waits (default: false)',
            })
          )
        ),
      }).pipe(
        Schema.annotate({
          description:
            'Attach the request to whole tables, at most 20: it is listed on each table for whoever may read it, and `lock: true` freezes every record of them until the request is decided. A table the run may not read fails the step before anything is sent.',
        })
      )
    ),

    /** Message shown to approvers */
    message: TemplateStringSchema.pipe(
      Schema.annotate({
        description: 'Message displayed to approvers (supports template variables)',
      })
    ),

    /** Approval options (default: approve/reject) */
    options: Schema.optional(
      Schema.Array(
        Schema.Struct({
          value: Schema.String.pipe(
            Schema.annotate({ description: 'Option value returned as step output' })
          ),
          label: Schema.optional(
            Schema.String.pipe(
              Schema.annotate({ description: 'Human-readable label for this option' })
            )
          ),
        })
      ).pipe(
        Schema.annotate({
          description:
            'Approval options (minimum 2). Default: [{ value: "approve" }, { value: "reject" }]',
        }),
        Schema.check(Schema.isMinLength(2))
      )
    ),

    /** Timeout before automatic action */
    timeout: Schema.optional(
      Schema.String.pipe(
        Schema.annotate({
          description:
            'How long to wait for an answer (e.g., "24h", "7d"). Needs `onTimeout`. Omitted, the request waits indefinitely.',
        }),
        Schema.check(Schema.isPattern(/^\d+\s*(m|h|d)$/))
      )
    ),

    /** What happens when timeout is reached */
    onTimeout: Schema.optional(
      Schema.Literals(['approve', 'reject', 'escalate']).pipe(
        Schema.annotate({
          description:
            'What the engine decides once `timeout` passes: approve (resumes the run) or reject (ends it, or continues it under `onReject: continue`). Required when `timeout` is set.',
        })
      )
    ),

    /**
     * What a rejection does to the run. `stop` (the default) ends it there, as a
     * rejection always has. `continue` resumes it past this step exactly as an
     * approval does, with the step output's `decision` reading `rejected`, so a
     * later step can record the outcome. A timeout resolved by `onTimeout:
     * reject` is a rejection and follows the same rule.
     */
    onReject: Schema.optional(
      Schema.Literals(['stop', 'continue']).pipe(
        Schema.annotate({
          description:
            "What a rejection does to the run: 'stop' ends it (default); 'continue' resumes it past this step, as an approval does, with the step output's `decision` set to `rejected` so a later step can record the outcome. A timeout resolved by `onTimeout: reject` follows the same rule.",
        })
      )
    ),

    /** How to notify approvers */
    notifyVia: Schema.optional(
      Schema.Literals(['email', 'webhook', 'both']).pipe(
        Schema.annotate({
          description: 'Notification channel for approvers (default: email)',
        })
      )
    ),

    /**
     * Whether the approval email carries an Approve and a Reject link. Each
     * link is signed for one recipient, one decision and one request, and
     * expires with the request's timeout (72 hours without one). Opening a
     * link decides nothing; the confirmation it shows does. Refused with
     * `notifyVia: webhook`, which sends no email to carry the links.
     */
    decideByEmail: Schema.optional(
      Schema.Boolean.pipe(
        Schema.annotate({
          defaultNote: 'false',
          description:
            "Add an Approve and a Reject link to the approval email (default: false). Each link works for the approver it was sent to, for one decision, until the request's timeout (72 hours without one); opening it shows a confirmation, and only confirming decides.",
        })
      )
    ),
    reminders: Schema.optional(
      Schema.Struct({
        every: Schema.String.pipe(
          Schema.annotate({
            description:
              'How long after the request, and after each reminder, the approvers are reminded: at least an hour ("90m", "24h", "2d")',
          }),
          Schema.check(Schema.isPattern(REMINDER_INTERVAL))
        ),
        max: Schema.optional(
          Schema.Finite.pipe(
            Schema.annotate({
              defaultNote: '3',
              description: 'The most reminders one request sends, 1 to 10',
            }),
            Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 10 }))
          )
        ),
      }).pipe(
        Schema.annotate({
          description:
            'Remind the approvers by email while the request waits: after `every`, then each `every` after the last reminder, at most `max` times. Reminders stop once the request is decided and at its deadline, and count against the hourly approval-email ceiling.',
        })
      )
    ),
  })
    .annotate({
      description:
        'Who has to approve, what they are shown, and what happens if nobody answers in time.',
    })
    .pipe(
      Schema.check(
        Schema.makeFilter((props) =>
          props.require !== undefined && props.require !== 'any' && props.options !== undefined
            ? '"require" counts approvals and rejections, so it takes the default approve and reject options: remove "options" or "require"'
            : true
        )
      )
    ),
}).pipe(
  Schema.annotate({
    identifier: 'ApprovalRequestAction',
    title: 'Approval Request Action',
    description: 'Pause execution and request human approval. Requires app.auth to be configured.',
  })
)

/** @public */
export type ApprovalRequestAction = Schema.Schema.Type<typeof ApprovalRequestActionSchema>
