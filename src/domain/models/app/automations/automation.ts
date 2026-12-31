/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema, SchemaGetter } from 'effect'
import { isValidEmail } from '@/domain/kernel/sanitize/email-validation'
import { PermissionValueSchema } from '@/domain/models/app/auth/permissions'
import { type Action, ActionSchema } from './actions'
import { findApprovalEmailIssues } from './approval-email-validation'
import { findCommitStepIssues } from './commit-step-validation'
import { findPatternRefusals, findRecordFilterRefusals } from './condition-validation'
import { floodProtectionConfidentialRefusal } from './flood-protection-validation'
import { findGotoTargetIssues } from './goto-target-validation'
import { findReservedStepNames } from './reserved-step-name-validation'
import { RetryConfigSchema } from './retry'
import { findTodoPlaceholders } from './todo-placeholder-validation'
import { type Trigger, TriggerSchema } from './trigger'
import { validateWebhookSignatureScheme } from './trigger/webhook-signature-validation'
import { validateWebhookTelemetryTrigger } from './trigger/webhook-telemetry-validation'
import { validateTriggerList } from './trigger-list-validation'
import { TriggerListSchema } from './triggers'

/** A `runAs` address: a literal email address, never a template. */
const isRunAsAddress = (v: string): boolean =>
  isValidEmail(v) && !v.includes('{') && !v.includes('}')

/**
 * Recursively collect all action names (including nested in path/loop props)
 */
const collectActionNames = (
  actions: ReadonlyArray<{ readonly name: string; readonly type: string }>
): readonly string[] => {
  return actions.flatMap((action) => {
    const pathNames =
      action.type === 'path' && 'props' in action
        ? (
            action as {
              readonly props: {
                readonly paths: ReadonlyArray<{
                  readonly actions: ReadonlyArray<{
                    readonly name: string
                    readonly type: string
                  }>
                }>
              }
            }
          ).props.paths.flatMap((p) => collectActionNames(p.actions))
        : []

    const loopNames =
      action.type === 'loop' && 'props' in action
        ? collectActionNames(
            (
              action as {
                readonly props: {
                  readonly actions: ReadonlyArray<{
                    readonly name: string
                    readonly type: string
                  }>
                }
              }
            ).props.actions
          )
        : []

    return [action.name, ...pathNames, ...loopNames]
  })
}

// ─── Automation Schema ──────────────────────────────────────────────────────

/**
 * The fields an automation has whichever way its triggers are declared, before
 * the trigger keys. Shared, with {@link automationTailFields}, by the authored
 * shape ({@link AutomationInputSchema}) and the decoded one
 * ({@link AutomationSchema}); only the two trigger keys differ.
 */
const automationHeadFields = {
  /** Unique automation name (kebab-case, used in webhook URLs) */
  name: Schema.String.pipe(
    Schema.annotate({
      description: 'Unique automation name (kebab-case, e.g., "new-order-notification")',
    }),
    Schema.check(Schema.isPattern(/^[a-z][a-z0-9-]*$/), Schema.isMaxLength(100))
  ),

  /** Human-readable label */
  label: Schema.optional(
    Schema.String.pipe(Schema.annotate({ description: 'Human-readable label for this automation' }))
  ),

  /** Description of what this automation does */
  description: Schema.optional(
    Schema.String.pipe(Schema.annotate({ description: 'Description of what this automation does' }))
  ),

  /** Whether this automation is enabled (default: true) */
  enabled: Schema.optional(
    Schema.Boolean.pipe(
      Schema.annotate({
        defaultNote: 'true',
        description:
          'Whether this automation is active (default: true). An active automation may not hold a {{todo.*}} placeholder.',
      })
    )
  ),
}

/**
 * When the platform's failure email goes out for this automation.
 *
 * Without the block (or with `afterConsecutiveFailures: 1`) every final failure
 * counts. A threshold above one holds the email back until that many runs in a
 * row have ended in a final failure, so an every-minute poll whose next run is
 * its own retry does not alert on a failure that heals itself. Only a
 * `completed` run resets the count; an interrupted run neither counts nor
 * resets. The count is kept per automation and survives a restart.
 */
const AutomationNotifySchema = Schema.Struct({
  afterConsecutiveFailures: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description:
          'How many runs in a row must end in a final failure before the failure email is sent. The email then says how many runs failed in a row and when the first of them failed; later failures within the hour are held back for the hourly summary as usual. A run that completes resets the count, and a run that completes with errors does not. The count survives a restart.',
        defaultNote: '1 (every final failure is emailed)',
        examples: [3],
      }),
      Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1))
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'AutomationNotify',
    description:
      "When the platform's failure email is sent for this automation. Without it, every final failure is emailed.",
  })
)

/** The fields after the trigger keys, in the order the manual lists them. */
const automationTailFields = {
  /** Sequential list of actions to execute */
  actions: Schema.Array(ActionSchema).pipe(
    Schema.annotate({ description: 'Ordered list of actions to execute when triggered' }),
    Schema.check(Schema.isMinLength(1))
  ),

  /** Automation-level retry configuration (applies to the entire workflow) */
  retry: Schema.optional(RetryConfigSchema),

  /** When the failure email goes out — see {@link AutomationNotifySchema}. */
  notify: Schema.optional(AutomationNotifySchema),

  /**
   * Whether the runs of this automation keep their outline and none of their
   * values. Once a run ends it keeps its status, trigger name and timings and
   * each step's name, status and timings; it keeps no trigger data, no step
   * input, output or log, and no error text (a failed run and step carry a
   * fixed withheld note instead). A paused run keeps what it needs to resume
   * until it ends. With a trigger's `history: minimal` or `none` it changes
   * nothing more.
   */
  confidential: Schema.optional(
    Schema.Boolean.pipe(
      Schema.annotate({
        defaultNote: 'false',
        description:
          "Keep the runs' outline and none of their values: once a run ends it keeps its status, trigger name, timings and each step's name, status and timings, and no trigger data, step input, output, log or error text. A failed run says which step failed and carries a withheld note instead of the error. Such a run cannot be replayed without new trigger data.",
      })
    )
  ),

  /**
   * The account every run nobody started by hand acts as: its record steps
   * are judged by that account's grants, row rules and field write audiences,
   * and what they write is attributed to it. A literal email address, never a
   * template: who a run acts as is not chosen by its trigger data.
   */
  runAs: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          "The email address of the account every run nobody started by hand acts as: a schedule, a webhook, a record or form event, an approval resuming. Its record steps are judged by that account's permissions and its writes attributed to it. A run started by hand still acts as the person who started it; a run whose account is missing or banned fails before its next step.",
        examples: ['ops-bot@acme.example'],
      }),
      Schema.check(
        Schema.makeFilter((v: string) =>
          isRunAsAddress(v)
            ? undefined
            : "an automation's runAs must be a literal account email address, never a template: who a run acts as is not chosen by its trigger data"
        )
      )
    )
  ),

  /**
   * Marks an automation serving every organisation of the app rather than one
   * of them: a nightly reminder, a billing job, a deletion after closure.
   */
  organizations: Schema.optional(
    Schema.Literal('all').pipe(
      Schema.annotate({
        defaultNote: 'the organisation the run started in',
        description:
          "Write 'all' for an automation the operator runs over every organisation of an app declaring `auth.organizations`. Its reads cover them all, and each write names one through `props.organization`. It can start on a schedule, a record event, a webhook checking a secret, or by an administrator, never directly by a customer. Without it, a run stays inside the organisation of whoever or whatever started it.",
        howTo:
          "Remind every customer of an unpaid invoice each morning: declare `organizations: all` with a `cron` trigger, list the unpaid `invoices`, loop over them, and update each with `organization: '{{loop.item.organization}}'`.",
      })
    )
  ),

  /**
   * Timeout for the entire automation run in milliseconds. Counts only the
   * active execution window: the time a run waits in the concurrency queue or
   * for a human approval is excluded.
   */
  timeout: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description:
          'Total automation timeout in ms (1000–3600000). Default: 900000 ms of active execution (queue wait and approval suspension are excluded); `SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS` changes the default',
        defaultNote: '900000 (15 minutes), or SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS',
      }),
      Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1000, maximum: 3_600_000 }))
    )
  ),

  /**
   * Per-automation concurrency control.
   *
   * When set, the scheduler enforces a FIFO cap on simultaneously-running
   * runs of this automation: incoming triggers beyond `limit` are persisted
   * as `'queued'` and promoted to `'running'` as in-flight slots free.
   *
   * Omitted ⇒ the runs of this automation are governed by the global default
   * (`AUTOMATION_CONCURRENCY_DEFAULT` env, falling back to 5). Each automation
   * has an independent semaphore so unrelated workflows never block each
   * other.
   *
   * Single-process scheduler: queueing is in-memory, no DB-coordinated lock
   * across hosts. Designed for Sovrium's single-tenant deployment model.
   */
  concurrency: Schema.optional(
    Schema.Struct({
      limit: Schema.optional(
        Schema.Finite.pipe(
          Schema.annotate({
            description: 'Max simultaneous runs of this automation (1-50)',
          }),
          Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 50 }))
        )
      ),
      /**
       * Flood protection: once `runs` runs have started within the last
       * `withinSeconds`, a further start is recorded `held` and does nothing
       * until an operator releases or discards it from the CLI. A run started
       * by hand is never held.
       */
      floodProtection: Schema.optional(
        Schema.Struct({
          runs: Schema.Finite.pipe(
            Schema.annotate({
              description:
                'How many runs may start within the window before the next one is held, 2 to 10000',
            }),
            Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 2, maximum: 10_000 }))
          ),
          withinSeconds: Schema.optional(
            Schema.Finite.pipe(
              Schema.annotate({
                defaultNote: '60',
                description: 'The length of the window, in seconds, 10 to 86400 (default 60)',
              }),
              Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 10, maximum: 86_400 }))
            )
          ),
          approvers: Schema.optional(
            Schema.Union([
              Schema.Literal('all-admins'),
              Schema.Array(Schema.String.pipe(Schema.check(Schema.isPattern(/^[^{}\s]+$/)))).pipe(
                Schema.check(Schema.isMinLength(1))
              ),
            ]).pipe(
              Schema.annotate({
                description:
                  'Who is asked, by an approval request opened when a burst starts, to release its held runs (approve) or discard them (reject): "all-admins" or a list of email addresses and role names, written literally. Omitted, no request is opened and the held runs wait for the CLI.',
              })
            )
          ),
        }).pipe(
          Schema.annotate({
            identifier: 'AutomationFloodProtection',
            description:
              'Hold a burst of runs for review: once `runs` runs have started within the last `withinSeconds`, each further start is recorded as held and does nothing until an operator releases or discards it with `sovrium automations held`. A run started by hand is never held and still counts.',
          })
        )
      ),
    }).pipe(
      Schema.annotate({
        identifier: 'AutomationConcurrency',
        description:
          'Per-automation concurrency limits. Without this block, the global default applies.',
      })
    )
  ),

  /**
   * What a failed run does to the record writes it made: `keep` (the default)
   * leaves them, `rollback` undoes every record step's write since the start
   * or the last `flow/commit` step, newest first.
   */
  onFailure: Schema.optional(
    Schema.Literals(['keep', 'rollback']).pipe(
      Schema.annotate({
        defaultNote: 'keep',
        description:
          "What a run that ends failed, timed out or exhausted does to the records its record steps wrote: 'keep' leaves them (default); 'rollback' undoes them, newest first, back to the start of the run or its last `flow/commit` step. Before a retry attempt, the failed attempt's writes are undone too. Emails, requests and other effects outside the app's tables are never undone.",
      })
    )
  ),

  /** Tags for organization and filtering */
  tags: Schema.optional(
    Schema.Array(Schema.String).pipe(
      Schema.annotate({ description: 'Tags for organizing automations' })
    )
  ),

  /** Per-automation permission configuration */
  permissions: Schema.optional(
    Schema.Struct({
      /** Who may start this automation, on any road (narrows `requiredRole`, never widens) */
      trigger: Schema.optional(
        PermissionValueSchema.pipe(
          Schema.annotate({
            description:
              "Who may start this automation, on any road (a page button, a table's button field, the trigger endpoint, the MCP tool and the AI chat): 'all' (on a page, signed-out visitors too), 'authenticated', or a role array. It narrows the manual trigger's requiredRole and never widens it.",
          })
        )
      ),
    }).pipe(
      Schema.annotate({
        identifier: 'AutomationPermissions',
        description: 'Per-automation permission configuration',
      })
    )
  ),
}

const automationAnnotations = {
  title: 'Automation',
  description:
    'A workflow started by one trigger (or by any of a `triggers` list) that runs a sequence of actions. Data flows between steps via template variables.',
} as const

/**
 * Single Automation Schema — the shape an author writes.
 *
 * An automation declares EITHER `trigger` (one) OR `triggers` (1 to 10), and a
 * sequence of actions. Actions execute sequentially unless a PathAction
 * branches execution.
 *
 * Data flows between steps via template variables:
 * - {{trigger.data.fieldName}} — access trigger payload
 * - {{trigger.type}} / {{trigger.name}} — the trigger that started the run
 * - {{stepName.result}} — access previous step output
 * - $env.VAR_NAME — access environment variable (never logged)
 */
export const AutomationInputSchema = Schema.Struct({
  ...automationHeadFields,
  /** The one trigger that starts this automation — or use `triggers` */
  trigger: Schema.optional(
    TriggerSchema.pipe(
      Schema.annotate({
        description:
          'The one trigger that starts this automation. Declare either `trigger` or `triggers`, never both; `trigger: {…}` means exactly `triggers: [{…}]`.',
      })
    )
  ),
  triggers: Schema.optional(TriggerListSchema),
  ...automationTailFields,
}).pipe(
  Schema.annotate({
    identifier: 'Automation',
    ...automationAnnotations,
    examples: [
      {
        name: 'welcome-email',
        label: 'Send Welcome Email',
        trigger: { type: 'auth' as const, events: ['signUp' as const] },
        actions: [
          {
            name: 'sendEmail',
            type: 'email' as const,
            operator: 'send' as const,
            props: {
              to: '{{trigger.data.user.email}}',
              subject: 'Welcome to our platform!',
              body: '<h1>Welcome, {{trigger.data.user.name}}!</h1>',
            },
          },
        ],
      },
    ],
  }),
  Schema.check(
    Schema.makeFilter((automation) => {
      const actionNames = collectActionNames(automation.actions as ReadonlyArray<Action>)
      const uniqueNames = new Set(actionNames)
      if (actionNames.length !== uniqueNames.size) {
        return `Automation '${automation.name}' has duplicate action names`
      }
      // `loop` and `loops` are the template roots of loop items: one issue per
      // step so named, at any depth, each at its own path.
      return findReservedStepNames(automation.actions)
    })
  ),
  Schema.check(Schema.makeFilter((automation) => validateTriggerList(automation))),
  // An automation switched on may not keep a `{{todo.*}}` placeholder the
  // import left: one issue per name per step, at its own path.
  Schema.check(Schema.makeFilter((automation) => findTodoPlaceholders(automation))),
  // `matches` cannot run in a record step's filter: one issue per condition.
  Schema.check(Schema.makeFilter((automation) => findRecordFilterRefusals(automation.actions))),
  // A `matches` pattern written in the config must be one the pattern matcher reads.
  Schema.check(Schema.makeFilter((automation) => findPatternRefusals(automation))),
  // A `flow/goto` jumps back to an earlier step of its own sequence only.
  Schema.check(Schema.makeFilter((automation) => findGotoTargetIssues(automation.actions))),
  // An approval's email links need an email to travel in.
  Schema.check(Schema.makeFilter((automation) => findApprovalEmailIssues(automation.actions))),
  // A held run keeps its trigger data, which a confidential automation never does.
  Schema.check(Schema.makeFilter((automation) => floodProtectionConfidentialRefusal(automation))),
  // A `flow/commit` step means something only with `onFailure: rollback`.
  Schema.check(Schema.makeFilter((automation) => findCommitStepIssues(automation)))
)

/**
 * The decoded automation: `triggers` lists every trigger, whichever form the
 * author wrote — the single `trigger` becomes a one-entry list. There is no
 * decoded `trigger`: a consumer that read only it would see the first entry
 * and miss every other, so every consumer reads the list. An entry's name is
 * `triggerEntryName(entry)` (its own `name`, else its type).
 *
 * The manual documents the authored shape ({@link AutomationInputSchema}),
 * where both keys exist.
 */
const AutomationDecodedSchema = Schema.Struct({
  ...automationHeadFields,
  triggers: TriggerListSchema,
  ...automationTailFields,
}).pipe(Schema.annotate(automationAnnotations))

type AutomationDecoded = Schema.Schema.Type<typeof AutomationDecodedSchema>

/** One list, whichever form the author wrote; `validateTriggerList` guarantees one exists. */
const normaliseTriggers = (
  automation: Schema.Schema.Type<typeof AutomationInputSchema>
): AutomationDecoded => {
  const { trigger, triggers, ...rest } = automation
  const list: ReadonlyArray<Trigger> = triggers ?? (trigger === undefined ? [] : [trigger])
  return { ...rest, triggers: list }
}

/** Back to the authored form: one entry is written as `trigger`, more as `triggers`. */
const denormaliseTriggers = (
  automation: AutomationDecoded
): Schema.Schema.Type<typeof AutomationInputSchema> => {
  const { triggers, ...rest } = automation
  const [only] = triggers
  return triggers.length === 1 && only !== undefined
    ? { ...rest, trigger: only }
    : { ...rest, triggers }
}

/** Every load-time rule one trigger can be judged on alone: signature schemes, then telemetry protocols. */
const validateWebhookTrigger = (
  automationName: string,
  trigger: AutomationDecoded['triggers'][number]
): true | string => {
  const signatureVerdict = validateWebhookSignatureScheme(automationName, trigger)
  return signatureVerdict === true
    ? validateWebhookTelemetryTrigger(automationName, trigger)
    : signatureVerdict
}

/**
 * Single Automation Schema — decodes the authored shape
 * ({@link AutomationInputSchema}) into one where `triggers` always lists every
 * trigger.
 */
export const AutomationSchema = AutomationInputSchema.pipe(
  Schema.decodeTo(Schema.toType(AutomationDecodedSchema), {
    decode: SchemaGetter.transform(normaliseTriggers),
    encode: SchemaGetter.transform(denormaliseTriggers),
  }),
  Schema.check(
    Schema.makeFilter((automation) =>
      automation.triggers.reduce<true | string>(
        (verdict, trigger) =>
          verdict === true ? validateWebhookTrigger(automation.name, trigger) : verdict,
        true
      )
    )
  )
)

export type Automation = Schema.Schema.Type<typeof AutomationSchema>
/** @public */
export type AutomationEncoded = Schema.Codec.Encoded<typeof AutomationSchema>

/**
 * Automations Array Schema
 *
 * Top-level array of automations with unique name validation.
 */
export const AutomationsSchema = Schema.Array(AutomationSchema).pipe(
  Schema.annotate({
    identifier: 'Automations',
    title: 'Automations',
    description: 'List of workflow automations with triggers and actions',
  }),
  Schema.check(
    Schema.makeFilter((automations) => {
      const names = automations.map((a) => a.name)
      const uniqueNames = new Set(names)
      return names.length === uniqueNames.size || 'Automation names must be unique'
    })
  )
)

/** @public */
export type Automations = Schema.Schema.Type<typeof AutomationsSchema>

// Re-export all sub-modules
