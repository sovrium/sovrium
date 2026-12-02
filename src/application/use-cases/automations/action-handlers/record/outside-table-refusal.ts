/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { isOutsideTable } from '@/domain/models/app/tables/source-service'
import { readingCallerOncePerRun } from './run-caller-facts'
import type { ActionHandler } from '../shared'

/**
 * A step that reads or writes a table this version serves only through the
 * records API and the page components: one whose rows live in an outside
 * database. `sovrium validate` refuses a step naming such a table in the
 * config; this refuses the one that names it only when it runs (a template,
 * a code step's `context.actions.record.*`), before anything reaches a
 * database, so neither the run, the operators' failure email nor any answer
 * carries a database's words.
 */

/** The refusal of a step naming `table`, word for word. */
export const outsideTableStepRefusal = (table: string): string =>
  `table '${table}' reads its rows from an outside database, which this step cannot reach`

/**
 * `handler`, refusing a step whose rendered `table` names an outside table of
 * the app, and reading the run's caller once per run (`run-caller-facts.ts`).
 */
export const servingOwnTablesOnly =
  (handler: ActionHandler): ActionHandler =>
  (action, app, automation, runContext) => {
    const { props } = action
    const { table } =
      typeof props === 'object' && props !== null
        ? (props as Readonly<Record<string, unknown>>)
        : { table: undefined }
    const outside =
      typeof table === 'string' &&
      (app.tables ?? []).some((candidate) => candidate.name === table && isOutsideTable(candidate))
    return outside
      ? Effect.succeed({
          status: 'failure',
          error: outsideTableStepRefusal(String(table)),
          retryable: false,
        })
      : readingCallerOncePerRun(handler)(action, app, automation, runContext)
  }
