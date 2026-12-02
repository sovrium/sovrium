/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * API contract for the automation operational-pause surface:
 *
 *   - `GET  /api/admin/automations`               — the catalog the console binds to
 *   - `POST /api/admin/automations/:name/pause`   — stop new runs
 *   - `POST /api/admin/automations/:name/resume`  — allow new runs again
 *
 * Source story: [internal ref]
 *
 * These are the FIRST audited automation mutations — the sibling
 * `POST /runs/:runId/retry` emits no audit event today, so there is no
 * in-file precedent; the closest is `BUCKET_FILE_UPLOADED` in
 * `presentation/api/routes/admin/buckets.ts`.
 *
 * NOTE: nothing here is an `AppSchema` config option. A pause is OPERATIONAL
 * data (a row in `system.automation_pauses`), never config — [internal ref] D2 keeps
 * the Admin Space out of the configuration entirely. That is also why pausing
 * does not write `automations[].enabled`.
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/**
 * The operator-visible state of one automation.
 *
 * MUST stay identical to the domain type `AutomationOperationalState`
 * (`@/domain/models/app/automations/automation-operational-state`), which is the same value the
 * twelve-gate predicate derives its verdict from. The console's Pause/Resume
 * row actions gate on this field via `visibleWhen`, so a fourth value added
 * here without a matching `visibleWhen` clause would render a row with no
 * controls at all.
 */
export const automationOperationalStateSchema = Schema.Literals([
  'active',
  'paused',
  'disabled',
]).annotate({
  description:
    "Operator-visible state. 'active' runs normally; 'paused' is an operational pause held in system.automation_pauses and clearable from the console; 'disabled' is enabled:false in the app config and can only be changed by editing config.",
})

/** @public */
export type AutomationOperationalStateResponse = typeof automationOperationalStateSchema.Type

/**
 * Why a paused automation is paused.
 *
 * `null` is a pause an operator set from the console. `'consecutive-failures'`
 * is a pause the platform set itself, after the automation's last N final
 * failures in a row (`SOVRIUM_AUTOMATION_AUTOPAUSE=<n>`).
 *
 * A separate field rather than a null `pausedBy`: `pausedBy` is already null
 * when the operator who paused it has since been deleted, so it cannot also
 * mean "nobody paused it".
 */
const automationPauseReasonSchema = Schema.NullOr(Schema.Literal('consecutive-failures')).annotate({
  description:
    "Why the automation is paused: null for a pause set by an operator, 'consecutive-failures' for a pause the platform set after repeated final failures. Absent unless state is paused.",
})

/** @public */
export type AutomationPauseReason = typeof automationPauseReasonSchema.Type

/**
 * One trigger entry of a catalogued automation.
 *
 * `name` is the entry's own `name`, else its `type` — the same word a run of
 * that entry records as `triggerName` and the run history filters on, so the
 * catalog and the history name a trigger identically.
 */
const automationCatalogTriggerSchema = Schema.Struct({
  type: Schema.String.annotate({
    description: "Trigger type discriminator, e.g. 'webhook', 'cron', 'record', 'manual'",
  }),
  name: Schema.String.annotate({
    description:
      "The trigger's name: its own `name`, else its type. The word a run started by it records as `triggerName`",
  }),
  label: Schema.String.annotate({
    description:
      "What the trigger reads as, in the operator's console language: the same words a run it started reads as in the history (`triggerLabel`): `Schedule · daily 06:00`, `Quotes · status → Signed`, `Form · Quote request`, and for an entry its author named, that name after the description (`Manual · on-demand`). Display text only; `name` stays what a filter takes.",
  }),
}).annotate({ identifier: 'AutomationCatalogTrigger' })

/** @public */
export type AutomationCatalogTrigger = typeof automationCatalogTriggerSchema.Type

/**
 * One row of the automations catalog.
 *
 * `pausedBy` / `pausedAt` are present ONLY when `state === 'paused'`. They are
 * omitted for active and config-disabled rows so the console's Paused column
 * renders blank without a client-side conditional.
 *
 * `pausedBy` is nullable, not merely optional: `automation_pauses.paused_by_user_id`
 * is `ON DELETE SET NULL`, so erasing the operator who paused an automation
 * sheds the identifier while the pause itself survives (GDPR Art. 17). A pause
 * whose author was erased renders with an unknown actor, never as un-paused.
 */
export const automationCatalogItemSchema = Schema.Struct({
  name: Schema.String.annotate({
    description: 'The config automation name (kebab-case), the stable identity',
  }),
  label: Schema.String.annotate({
    description:
      'What a person reads for the automation: its declared `label`, else its `name` made readable: hyphens and underscores read as spaces, a camelCase boundary as a space, the first letter capitalised (`weekly-digest` reads `Weekly digest`). Always present. Display text only; filters and addresses use `name`.',
  }).pipe(Schema.check(Schema.isMinLength(1))),
  trigger: Schema.String.annotate({
    description:
      "The FIRST trigger's type, e.g. 'webhook', 'cron', 'record', 'form'. Kept for existing readers; `triggers` lists every entry",
  }),
  triggers: Schema.Array(automationCatalogTriggerSchema).annotate({
    description:
      'Every trigger the automation starts on, in declaration order. A single `trigger` reads as a one-entry list',
  }),
  state: automationOperationalStateSchema,
  pausedBy: optionalField(
    Schema.NullOr(
      Schema.String.annotate({
        description:
          'Display name of the operator who paused it. Null when that account has since been deleted. Absent unless state is paused.',
      })
    )
  ),
  pausedAt: optionalField(
    looseIsoDateTime({
      description: 'ISO 8601 timestamp of the pause. Absent unless state is paused.',
    })
  ),
  reason: optionalField(automationPauseReasonSchema),
  pausedLabel: optionalField(
    Schema.NullOr(
      Schema.String.annotate({
        description:
          "The pause as one reading in the operator's console language: who, then when, on the operator's clock: `Camille Martin · Oct 9, 10:12`, or `System · Oct 13, 16:40` for a pause the platform set itself after repeated failures. Null unless state is paused. Display text only.",
      })
    )
  ),
  // ─── WHAT IS LEFT TO SET UP ──────────────────────────────────────────────
  //
  // An automation `sovrium import` wrote carries a `{{todo.<name>}}` for every
  // parameter its source did not give, and stays switched off until each is
  // replaced. Both fields are ABSENT on an automation holding none, so such a
  // row reads exactly as it did before they existed.
  placeholderCount: optionalField(
    Schema.Int.annotate({
      description:
        'How many distinct `{{todo.<name>}}` placeholders the automation still holds, across its triggers, its steps at any depth and the action templates its steps call: what is left to set up before it can be switched on. ABSENT when it holds none, never `0`.',
      examples: [2],
    }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1)))
  ),
  placeholders: optionalField(
    Schema.Array(
      Schema.Struct({
        name: Schema.String.annotate({
          description:
            'The placeholder’s name, without `todo.`: `recipient` for `{{todo.recipient}}`',
          examples: ['recipient'],
        }),
        path: Schema.String.annotate({
          description:
            'Where it sits in the automation, as a config address from the automation: `trigger` or `triggers[1]` for a trigger, `actions[2]` for a step (`actions[2].props.actions[0]` for a nested one), the calling step for a placeholder inside an action template.',
          examples: ['actions[1]', 'trigger'],
        }),
        label: Schema.String.annotate({
          description:
            'The entry as one reading, in identifiers only: `<step> · <name>` when a step holds it (`notifyChannel · webhookUrl`), `trigger · <name>` when a trigger does. Display text, never localised.',
          examples: ['notifyChannel · webhookUrl', 'trigger · channel'],
        }),
        step: optionalField(
          Schema.String.annotate({
            description:
              'The name of the step holding it, as declared. ABSENT when a trigger holds it.',
            examples: ['notifyChannel'],
          })
        ),
      }).annotate({ identifier: 'AutomationCatalogPlaceholder' })
    ).annotate({
      description:
        'Each placeholder left to set up and where it sits: one entry per distinct name per step or trigger, in config order. ABSENT when the automation holds none.',
    })
  ),
  // ─── RUNS COUNTED, NOT KEPT ──────────────────────────────────────────────
  //
  // A run that succeeds without being kept (a read-only webhook run, or any
  // run of a trigger declaring `history: none`) leaves no row in the run
  // history; it is counted here instead, per hour, so the operator still sees
  // how often it ran and how long it took. ABSENT when there was none.
  unkeptRuns24h: optionalField(
    Schema.Struct({
      count: Schema.Int.annotate({
        description:
          'Runs of the last 24 hours that ended successfully and were counted rather than kept in the run history.',
        examples: [412],
      }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
      clientErrors: Schema.Int.annotate({
        description:
          'Of `count`, the runs whose webhook answer had a 4xx status (an answer chosen by the automation, such as a 404 for an unknown record). A run answering 5xx is a failure and is kept, never counted here.',
        examples: [3],
      }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
      averageMs: Schema.Finite.annotate({
        description: 'Mean duration of those runs, in milliseconds.',
        examples: [184.5],
      }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
      slowestMs: Schema.Finite.annotate({
        description: 'Duration of the slowest of those runs, in milliseconds.',
        examples: [1210],
      }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
    })
      .annotate({
        identifier: 'AutomationUnkeptRuns',
        description:
          'Successful runs of the last 24 hours that were counted but not kept in the run history. ABSENT when there were none.',
      })
      .pipe(
        Schema.check(
          Schema.makeFilter((tally) =>
            tally.clientErrors <= tally.count ? undefined : 'clientErrors is part of count'
          ),
          Schema.makeFilter((tally) =>
            tally.averageMs <= tally.slowestMs
              ? undefined
              : 'the average cannot be slower than the slowest run'
          )
        )
      )
  ),
}).annotate({ identifier: 'AutomationCatalogItem' })

/** @public */
export type AutomationCatalogItem = typeof automationCatalogItemSchema.Type

/**
 * `GET /api/admin/automations` response.
 *
 * `items` (not a bare array) because the console's `table` binds via
 * `dataSource.system` with `rowsKey: 'items'`, matching every sibling admin
 * list endpoint. Uncursored by design: the catalog enumerates CONFIG, which is
 * bounded by the app file — unlike run history, it cannot grow unboundedly at
 * runtime.
 */
export const automationsCatalogResponseSchema = Schema.Struct({
  items: Schema.Array(automationCatalogItemSchema).annotate({
    description: 'Every automation declared in config, in config order',
  }),
  triggerNames: Schema.Array(
    Schema.Struct({
      name: Schema.String.annotate({
        description: 'A trigger name, as a run records it and `?triggerName=` filters on it',
      }),
      label: Schema.String.annotate({
        description:
          "What the choice reads as, in the operator's console language: the description every entry of that name shares (`Quotes · status → Signed`); when they differ, the kind of trigger in words (`Schedule`), followed by the name when the author gave the entries one; when their kinds differ too, the name as written. Display text only; `name` stays the value the filter sends.",
      }),
    })
  ).annotate({
    description:
      'Every distinct trigger name across the catalog, in config order of first appearance: the choices of a run filter by trigger',
  }),
}).annotate({ identifier: 'AutomationsCatalogResponse' })

/** @public */
export type AutomationsCatalogResponse = typeof automationsCatalogResponseSchema.Type

/**
 * Path parameters for the pause/resume mutations.
 *
 * Keyed on NAME, not id, because `system.automation_definitions` rows are
 * seeded lazily on an automation's FIRST RUN — an automation that has never
 * run has no id to address, and pausing exactly such an automation (one that
 * is about to misbehave) is the primary incident use case.
 */
export const automationPauseParamsSchema = Schema.Struct({
  name: Schema.String.annotate({ description: 'The config automation name' }).pipe(
    Schema.check(Schema.isMinLength(1))
  ),
}).annotate({ identifier: 'AutomationPauseParams' })

/** @public */
export type AutomationPauseParams = typeof automationPauseParamsSchema.Type

/**
 * `POST /api/admin/automations/:name/{pause,resume}` success response.
 *
 * The automation's whole catalog row in its resulting state, so the console can
 * reconcile without a second round-trip, though the shipped surface refetches
 * the grid instead.
 *
 * STATUS CODES (the whole contract):
 *   - `200` — state changed, OR was already in the requested state. Pause and
 *     resume are IDEMPOTENT: an operator hammering Pause during an incident
 *     must not be handed an error for succeeding twice.
 *   - `404` — no automation of that name in config. Also the response for a
 *     non-admin or unauthenticated caller (anti-enumeration, S1).
 *   - `409` — the automation is `disabled` in config. The caller is an
 *     authenticated admin who can SEE the row, so hiding it behind a 404 would
 *     be a lie; but neither pausing nor resuming can change a config-disabled
 *     automation's behaviour, so the request cannot be honoured. 409 says
 *     precisely that: understood, addressed to a real resource, incoherent
 *     with its current state.
 *
 * @public
 */
export type AutomationPauseResponse = AutomationCatalogItem
