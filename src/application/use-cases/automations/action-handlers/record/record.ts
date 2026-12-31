/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { removingFilesOfRefusedWrite } from '@/application/use-cases/buckets/remove-files-of-stopped-write'
import { buildUpdateAuthorshipOverrides } from '@/domain/models/app/tables/authorship-fields'
import { buildSyntheticSession } from '../../build-guest-session'
import {
  actionAttributes,
  findOptionViolationMessage,
  recordProp,
  stringProp,
  tableProp,
} from '../shared'
import { admitAttachments } from './attachment-gate'
import {
  callerRefusal,
  deletesOf,
  runLinkReader,
  updatesOf,
  writeRefusal,
  writerActorOf,
} from './caller-gate'
import { automationCreateFields } from './create-fields'
import { createAndAnnounce, deleteAndAnnounce, updateAndAnnounce } from './events'
import { extractIdFromFilter, toQueryFilter } from './filter-shape'
import { failureFromError } from './filters'
import { resolveRunTargetIds } from './starter-targets'
import { recordUpdatePrecheck } from './update-precheck'
import { writeFailureOutcome } from './write-failure'
import type { StepRequirements } from '../../run/types'
import type { ActionHandler, ActionOutcome, ActionRunContext, AutomationContext } from '../shared'
import type { FilesNamedBy } from '@/application/use-cases/buckets/files-named-by'
import type { LinkReader } from '@/application/use-cases/tables/linked-row-visibility'
import type { App } from '@/domain/models/app'

/**
 * Resolve the actor id a record write should be attributed to.
 *
 * A run someone started by hand is always attributed to them (the rule that a manual run writes as the person who started it, which
 * subsumes `runAs` there). Otherwise, when the action opts into
 * `runAs: 'triggering-user'` AND the automation carries a triggering user
 * (form submitter, record-event actor, authenticated webhook caller), the
 * write — both its session and its authorship overrides — is attributed to
 * that user. An absent/`'system'` `runAs`, or a user-less trigger (cron,
 * `automation:call`), falls back to the durable system actor. `actorId` is only ever a runtime
 * trigger actor, never author-supplied config, so there is no spoofing surface.
 */
export const resolveRunAsActor = (
  props: Readonly<Record<string, unknown>>,
  automation: AutomationContext
): string =>
  props['runAs'] === 'triggering-user' && automation.userId
    ? automation.userId
    : writerActorOf(automation)

/**
 * `record/create` handler — creates a row in the named table using the
 * automation's guest session. Accepts `data` or `fields` as the payload key
 * (the spec uses `data`; older shapes use `fields`).
 */
export const handleRecordCreate: ActionHandler = (action, app, automation, runContext) =>
  Effect.gen(function* () {
    const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
    const tableName = tableProp(props)
    const fields = recordProp(props, 'data') ?? recordProp(props, 'fields') ?? {}

    if (!tableName) {
      return { status: 'failure', error: 'record.create requires a table name' } as const
    }

    // Select-option rules on the raw payload, HERE: the records API judges them
    // at its own routes, which a step never passes through, and the create road
    // below does not repeat them.
    const multiSelectError = findOptionViolationMessage(app, tableName, fields)
    if (multiSelectError) return { status: 'failure', error: multiSelectError } as const
    const requests = [{ op: 'create', tableName, fields }] as const
    const refused = yield* writeRefusal({
      ...{ app, automation, runContext, tableName, event: 'create', requests },
    })
    if (refused !== undefined) return refused
    const actorId = resolveRunAsActor(props, automation)
    const admitted = yield* admitAttachments({
      ...{ app, actorId, tableName, values: fields, requests, written: automation.writtenFiles },
    })
    if (admitted.status === 'failure') return admitted

    // Actor authority: a durable, non-null actor id (`actorId`, above) so NOT-NULL
    // authorship columns hold. The synthetic session drives the literal
    // `created_by` injection; custom-named `created-by` fields are stamped by
    // name via the override map.
    // The records API's create road: the new record fires its table's webhooks,
    // and starts its record automations through the run's channel.
    const result = yield* Effect.result(
      createAndAnnounce({
        session: buildSyntheticSession(actorId),
        app,
        tableName,
        fields: automationCreateFields(app, tableName, admitted.values, actorId),
        automation,
        filesNamedBy: admitted.filesNamedBy,
        runContext,
      })
    )
    // The column the database refused and its reason, for the run history.
    if (result._tag === 'Failure') return writeFailureOutcome(result.failure, fields)
    // A later step reads its id as `{{<step>.result.id}}`.
    return { status: 'success', output: { id: result.success.id } } as const
  }).pipe(
    // An inline file stored for a write that was refused goes with it (here and below).
    removingFilesOfRefusedWrite,
    Effect.withSpan('automations.handle-record-create', { attributes: actionAttributes(action) })
  )

/**
 * `record/update` handler — resolve the rows to change, then update each one
 * via `updateRecordProgram` (the table repository's permission + audit
 * pipeline). The rows are named by `props.id` (a code call's shorthand; the
 * declarative schema requires a `filter`) or by any ConditionGroup the
 * records-API accepts, an `id equals` filter taking the fast path that skips
 * the list query. The output is `{ updated, ids }`, the same `updated` key
 * `record/batchUpdate` reports; a filter matching nothing is `{ updated: 0,
 * ids: [] }`, consistent with SQL UPDATE. A call naming no row at all — only a
 * code call can — fails rather than reporting a success that changed nothing.
 */
export const handleRecordUpdate: ActionHandler = (action, app, automation, runContext) =>
  Effect.gen(function* () {
    const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
    const tableName = tableProp(props)
    const data = recordProp(props, 'data') ?? recordProp(props, 'fields') ?? {}
    const id = stringProp(props, 'id')

    if (!tableName) {
      return { status: 'failure', error: 'record.update requires a table name' } as const
    }
    const precheck = recordUpdatePrecheck({ app, props, id, tableName, data, runContext })
    if (precheck !== undefined) return precheck

    // Lenient lookup — a failed query reads as "matched nothing" (see
    // `resolveIdsByFilterLenient`); a filter naming a missing column is refused,
    // and a hand-started run's filter reaches only what its starter may read.
    const targets = yield* resolveRunTargetIds({
      ...{ operator: 'record.update', app, automation, tableName },
      ...{ filter: props['filter'], idFastPath: id },
    })
    if (!targets.resolved) return targets.outcome
    const idsToUpdate: readonly string[] = targets.ids

    if (idsToUpdate.length === 0) {
      return { status: 'success', output: { updated: 0, ids: [] } } as const
    }
    const requests = updatesOf(tableName, idsToUpdate, data)
    const refused = yield* callerRefusal(app, automation, requests)
    if (refused !== undefined) return refused
    const actorId = resolveRunAsActor(props, automation)
    const admitted = yield* admitAttachments({
      ...{ app, actorId, tableName, values: data, requests, written: automation.writtenFiles },
    })
    if (admitted.status === 'failure') return admitted

    return yield* applyRecordUpdates({
      actorId,
      tableName,
      idsToUpdate,
      data: admitted.values,
      filesNamedBy: admitted.filesNamedBy,
      app,
      linkReader: yield* runLinkReader(app, automation),
      automation,
      runContext,
    })
  }).pipe(
    removingFilesOfRefusedWrite,
    Effect.withSpan('automations.handle-record-update', { attributes: actionAttributes(action) })
  )

/**
 * Write branch of `record/update` — stamp authorship, then update each matched
 * row (extracted to keep the handler within its `max-statements` budget).
 *
 * Actor authority: stamp `updated-by`-typed columns (literal + custom) with the
 * durable actor so the update records WHO changed the row instead of silently
 * wiping authorship to NULL under the guest id. `runAs: 'triggering-user'`
 * re-stamps `updated_by` with the triggering user when one exists;
 * otherwise the system actor (unchanged default).
 */
const applyRecordUpdates = (config: {
  readonly actorId: string
  readonly tableName: string
  readonly idsToUpdate: readonly string[]
  readonly data: Readonly<Record<string, unknown>>
  readonly filesNamedBy: FilesNamedBy
  readonly app: App
  readonly linkReader: LinkReader | undefined
  readonly automation: AutomationContext
  readonly runContext: ActionRunContext | undefined
}): Effect.Effect<ActionOutcome, never, StepRequirements> =>
  Effect.gen(function* () {
    const { actorId, tableName, idsToUpdate, data, filesNamedBy, app } = config
    const { linkReader, automation, runContext } = config
    const session = buildSyntheticSession(actorId)
    const fieldsWithAuthorship = {
      ...data,
      ...buildUpdateAuthorshipOverrides(app.tables, tableName, actorId),
    }
    const updates = yield* Effect.result(
      Effect.forEach(
        idsToUpdate,
        (recordId) =>
          updateAndAnnounce({
            session,
            tableName,
            recordId,
            fields: fieldsWithAuthorship,
            automation,
            filesNamedBy,
            runContext,
            app,
            linkReader,
          }),
        { discard: true }
      )
    )
    return updates._tag === 'Failure'
      ? failureFromError(updates.failure, data)
      : ({
          status: 'success',
          output: { updated: idsToUpdate.length, ids: idsToUpdate.map(String) },
        } as const)
  })

/**
 * `record/upsert` handler — atomic create-or-update on a single record.
 * Looks up an existing row by `props.id` (primary-key fast path) or by an
 * `id equals` filter / arbitrary ConditionGroup. If exactly one match is
 * found it is updated in place (preserving its id); otherwise a new row is
 * created. `data` is required (the schema enforces it); a missing table is a
 * runtime failure.
 *
 * Reuses `extractIdFromFilter` + `resolveIdsByFilter` so the lookup
 * semantics are identical to `record/update`. When the filter matches >1
 * row, all matches are updated (consistent with update's multi-row
 * behaviour) — but the canonical upsert case is the single-row business-key
 * match the specs exercise (upsert by email).
 */
/**
 * `record/delete` handler — apply a filter, then soft-delete each matched
 * row via the existing `deleteRecordProgram` (which goes through the table
 * repository's permission + cascade pipeline, so `deleted_at` is set rather
 * than a hard row removal).
 *
 * Mirrors `handleRecordUpdate`: an `id equals` filter takes the fast path,
 * any other ConditionGroup is resolved to ids via a list query. A filter
 * that compiles to zero usable conditions is a runtime FAILURE (not a
 * silent no-op) — deleting with an empty/all-matching filter would risk a
 * mass-delete, so the handler refuses rather than degrade. The schema
 * already requires a non-empty `filter` at decode time; this guard defends
 * the code-action invoker path that bypasses schema validation.
 */
/**
 * Whether a delete names what it deletes: an explicit `id` (one record, as for
 * `record.update`: what an agent's call and a code step's call hand over), or
 * a filter with at least one condition.
 */
const namesDeleteTargets = (
  props: Readonly<Record<string, unknown>>,
  id: string | undefined
): boolean =>
  id !== undefined ||
  toQueryFilter(props['filter']) !== undefined ||
  extractIdFromFilter(props['filter']) !== undefined

export const handleRecordDelete: ActionHandler = (action, app, automation, runContext) =>
  Effect.gen(function* () {
    const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
    const tableName = tableProp(props)
    if (!tableName) {
      return { status: 'failure', error: 'record.delete requires a table name' } as const
    }
    if (!namesDeleteTargets(props, stringProp(props, 'id'))) {
      return {
        status: 'failure',
        error: 'record.delete requires a filter with at least one condition',
      } as const
    }

    // Lenient lookup. Unlike `record/batchDelete` (which fails on a failed lookup)
    // this reports `deletedCount: 0` and succeeds. See `resolveIdsByFilterLenient`.
    // A filter naming a column that does not exist is refused instead: on SQLite the
    // degraded form of that predicate matches the WHOLE table. A hand-started run's
    // filter reaches only what its starter may read.
    const targets = yield* resolveRunTargetIds({
      ...{ operator: 'record.delete', app, automation, tableName, filter: props['filter'] },
      idFastPath: stringProp(props, 'id'),
    })
    if (!targets.resolved) return targets.outcome
    const idsToDelete: readonly string[] = targets.ids

    if (idsToDelete.length === 0) {
      // Filter matched no live rows — succeed silently (consistent with SQL
      // DELETE semantics: zero rows affected is not an error).
      return { status: 'success', output: { deletedCount: 0 } } as const
    }
    const refused = yield* writeRefusal({
      ...{ app, automation, runContext, tableName, event: 'delete' },
      requests: deletesOf(tableName, idsToDelete),
    })
    if (refused !== undefined) return refused

    // Soft-delete stamps `deleted_by` with the caller of a hand-started run,
    // else the durable system actor — never NULL under the guest id.
    const session = buildSyntheticSession(writerActorOf(automation))
    const deletes = yield* Effect.result(
      Effect.forEach(
        idsToDelete,
        (recordId) =>
          deleteAndAnnounce({ session, app, tableName, recordId, automation, runContext }),
        { discard: true }
      )
    )
    if (deletes._tag === 'Failure') {
      const err = deletes.failure
      const message = err instanceof Error ? err.message : String(err)
      return { status: 'failure', error: message } as const
    }
    return { status: 'success', output: { deletedCount: idsToDelete.length } } as const
  }).pipe(
    Effect.withSpan('automations.handle-record-delete', { attributes: actionAttributes(action) })
  )
