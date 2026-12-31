/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The judgement of a press that names the record it was made on: a button
 * field, a row action, a record-bound button.
 *
 * The press NAMES a record and a control; the control is found in the config,
 * and its `visibleWhen` and `disabledWhen` are judged on the whole stored row —
 * a column the presser may not read included — so nothing the browser sends
 * decides the verdict. In order:
 *
 *   1. the control must exist on that table and start this automation;
 *   2. the row must exist, and the records API admit it to the presser (her
 *      row-level read rule, and on a scope table a grant naming it);
 *   3. a `visibleWhen` that does not hold on the row as the presser reads it,
 *      or that names a field she may not read, hides the control;
 *   4. a `disabledWhen` that holds disables it.
 *
 * The first three answer as an automation nobody declared does (the road may
 * have no session gate, so a refusal must not tell which records exist); the
 * fourth answers with the control's reason, its `$record.*` read from the
 * fields the presser may read and its `$t:` key in the app's default language.
 *
 * A control with neither condition still takes steps 1 and 2: a press naming a
 * record is never run on one that does not exist or that the presser may not
 * list, whichever control it names.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { callerReadScope } from '@/application/use-cases/tables/permissions/caller-read-authority'
import { readerRowsOf } from '@/application/use-cases/tables/row-read-admission'
import {
  rowsAsReaderReads,
  type ReaderRow,
} from '@/application/use-cases/tables/rows-as-reader-reads'
import {
  anonymousGrant,
  servesMountedOperator,
} from '@/domain/models/app/auth/anonymous-grant-service'
import {
  defaultLanguageTranslator,
  resolveInterpreterString,
} from '@/domain/models/app/languages/translation-resolver'
import {
  controlStateOn,
  findTableControl,
  sheetPressInput,
  type RecordControl,
} from '@/domain/models/app/pages/record-control-service'
import { substituteRecordVars } from '@/domain/models/app/pages/substitute-record-vars'
import { offeredOn } from '@/domain/models/app/tables/condition-match-service'
import { admitsRow } from '@/domain/models/app/tables/row-read-admission-service'
import { readStoredValues } from '@/domain/models/app/tables/stored-value-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { logError } from '@/infrastructure/logging/logger'
import { callerLinkReader } from './action-handlers/record/run-starter'
import { buildGuestSession, buildSyntheticSession, buildSystemSession } from './build-guest-session'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { PressReference } from '@/domain/models/api/automations/automations'
import type { App } from '@/domain/models/app'

type Row = Readonly<Record<string, unknown>>

/** The input a judged press runs with when the server builds it, else `undefined`. */
export type PressInput = Readonly<Record<string, unknown>> | undefined

/** Why a press was refused: as an unknown automation, or disabled with its reason. */
export type PressRefusal =
  | { readonly _tag: 'AutomationNotFound'; readonly name: string }
  | { readonly _tag: 'AutomationPressDisabled'; readonly name: string; readonly message: string }

/** The pressed row, or `undefined` when it does not exist or could not be read. */
const readPressedRow = (press: PressReference) =>
  Effect.gen(function* () {
    const repo = yield* TableRepository
    return yield* repo.getRecord(buildSystemSession(), press.table, press.recordId)
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[automations] pressed record not read', cause))
    ),
    // effect-swallow: a row that could not be read fails closed — the press is
    // refused as an unknown automation rather than run unjudged.
    Effect.orElseSucceed(() => null)
  )

/**
 * How the presser reads the pressed table: her read scope, or `undefined` when
 * she may not read the table at all. In an app without sign-in every presser
 * is a visitor with no session, who reads only a table that opens `read` to
 * everyone, under its row-level rule and field read grants; the operator
 * console mounted into an app reads it `'whole'` (every row, every column).
 */
const readerScopeOf = (app: App, press: PressReference, presser: string | undefined) =>
  Effect.gen(function* () {
    const noAuth = app.auth === undefined
    if (noAuth) {
      if (servesMountedOperator(app)) return 'whole' as const
      const table = app.tables?.find((candidate) => candidate.name === press.table)
      if (!anonymousGrant(table, 'read', app)) return undefined
    }
    // No `auth`: every presser is the visitor, whatever id her request carries.
    const userId = noAuth ? undefined : presser
    const session = userId === undefined ? buildGuestSession() : buildSyntheticSession(userId)
    const scope = yield* callerReadScope(app, session, press.table)
    // The rows the records API admits her: on a scope table, only those a grant names.
    const reader = yield* callerLinkReader(app, userId)
    const { admission, grants } = yield* readerRowsOf(app, press.table, reader)
    return scope === undefined ? undefined : { scope, admission, grants, reader }
  })

/**
 * The pressed row as the records API serves it to the presser
 * (`rowsAsReaderReads`: a lookup through a link to a row she may not read
 * dropped, then her fields, widened by every role a grant gives her on it):
 * `stored` judges a `disabledWhen`, `readable` a `visibleWhen`, a reason's
 * `$record.*` and a sheet action's input. `undefined` when her row-level read
 * rule refuses the row, or she may not read the table; a read that fails
 * fails closed the same way.
 */
const readerRowOf = (
  app: App,
  press: PressReference,
  scope: Effect.Success<ReturnType<typeof readerScopeOf>>,
  row: Row
) =>
  Effect.gen(function* () {
    if (scope === 'whole') return { stored: row, readable: row } satisfies ReaderRow
    if (scope === undefined || !admitsRow(scope.admission, String(row['id']))) return undefined
    if (!scope.scope.admits(row)) return undefined
    const { reader, grants } = scope
    const [judged] = yield* rowsAsReaderReads({ app, tableName: press.table, reader, grants }, [
      row,
    ])
    return judged
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[automations] pressed record not judged', cause))
    ),
    // effect-swallow: a row whose lookups could not be judged fails closed — the
    // press is refused as an unknown automation rather than run unjudged.
    Effect.orElseSucceed(() => undefined)
  )

/** A disabled control's message: its reason, read from what the presser reads, or the generic one. */
const disabledMessage = (app: App, control: RecordControl, readable: Row): string => {
  const { languages } = app
  if (control.disabledReason === undefined) {
    return resolveInterpreterString('action.disabled', languages?.default, languages)
  }
  return substituteRecordVars(
    defaultLanguageTranslator(languages)(control.disabledReason),
    readable
  )
}

/**
 * Judge a press of automation `name` that names its record. Succeeds when the
 * press may run — with the input a record sheet's footer action runs with,
 * built from the server's own read of the row ({@link sheetPressInput}), or
 * `undefined` for any other control, which runs with what its press sent —
 * and fails with the {@link PressRefusal} it is answered with.
 */
export const judgePress = Effect.fn('automations.judge-press')(function* (input: {
  readonly app: App
  readonly name: string
  readonly press: PressReference
  readonly userId: string | undefined
}): Effect.fn.Return<
  PressInput,
  PressRefusal,
  TableRepository | AuthRepository | DataSourceRepository | OrganizationBoundary
> {
  const { app, name, press, userId } = input
  const unknown = { _tag: 'AutomationNotFound' as const, name }
  const control = findTableControl(app, press.table, press.control)
  if (control === undefined || control.automation !== name) return yield* Effect.fail(unknown)
  // The scope first, then the row, whatever either answers and whatever the
  // control declares: an unknown row and an unreadable one take the same reads,
  // so their 404s cannot be told apart, and nothing runs on either.
  const scope = yield* readerScopeOf(app, press, userId)
  const row = yield* readPressedRow(press)
  const judged = row === null ? undefined : yield* readerRowOf(app, press, scope, row)
  if (judged === undefined) return yield* Effect.fail(unknown)
  const { stored, readable } = judged
  // Offered as the page offers it: a visibleWhen read on the row as she reads
  // it, never on a field she is not given (`offeredOn`). Each row is read through
  // its fields' types first, so a ticked box is `true` on both engines, as the
  // records API's own verdict reads it.
  const table = findTableByName(app.tables, press.table)
  if (!offeredOn(control.visibleWhen, readStoredValues(table, readable)))
    return yield* Effect.fail(unknown)
  const serverInput =
    control.sheetInput === undefined ? undefined : sheetPressInput(control, readable)
  // A disabledWhen is judged on the stored row the page's verdict is judged on.
  const state = controlStateOn(control, readStoredValues(table, stored))
  if (state === 'hidden') return yield* Effect.fail(unknown)
  if (state === 'disabled') {
    const message = disabledMessage(app, control, readable)
    return yield* Effect.fail({ _tag: 'AutomationPressDisabled' as const, name, message })
  }
  return serverInput
})
