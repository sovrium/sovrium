/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  classifyPermissionRung,
  toPermissionValue,
} from '@/domain/models/app/auth/permission-evaluation'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles/role'
import {
  buildReadAccessPlan,
  CANONICAL_READ_POLICY,
  type ReadPrincipal,
} from '@/domain/models/app/tables/read-access-plan-service'
import { isWriteOnlyField } from '@/domain/models/app/tables/write-only-field-service'
import {
  answerNameOf,
  questionShapeOf,
  type SummarisedColumn,
  type SummarisedField,
} from './forms/form-results-service'
import type { App, Table } from '@/domain/models/app'

/**
 * What a form's `results` may publish, checked when the config is read, each
 * refusal naming the form and the question:
 *
 * - a question of the form, after its `question-ref` fields are expanded;
 * - one the summary can count: a choice, a number, a rating, a scale or a
 *   text, never an email, a link, a phone number, an address, a file, a
 *   signature, a grid, a ranking or a calculation;
 * - never a write-only column, nor a column whose readers do not include
 *   everyone the `audience` admits, nor one masked (`dataProtection` `mask`)
 *   for any of them, whether the question is bound to the column or a
 *   standalone answer `submitTo.mapping` writes into it;
 * - `latest` only on a text question;
 * - on a table read row by row (`rowLevelPermissions.read`), never `latest`,
 *   and no question at all unless everyone the `audience` admits reads every
 *   row: the summary counts every answer, and a reader who sees only some
 *   rows through the records API would read the others' answers in it.
 */

interface ResultsForm {
  readonly name: string
  readonly fields: readonly SummarisedField[]
  readonly submitTo?: {
    readonly table?: string | undefined
    readonly mapping?: Readonly<Record<string, string>> | undefined
  }
  readonly results?:
    | {
        readonly audience: unknown
        readonly questions: readonly { readonly name: string; readonly latest?: number }[]
      }
    | undefined
}

/** The readers an audience admits, as the read plan judges a principal. */
const audiencePrincipals = (app: App, audience: unknown): readonly ReadPrincipal[] => {
  const rung = classifyPermissionRung(toPermissionValue(audience))
  const signedIn = (role: string): ReadPrincipal => ({
    role,
    effectiveRoles: [role],
    isAuthenticated: true,
  })
  if (rung === 'roles') return (audience as readonly string[]).map(signedIn)
  const declared = (app.auth?.roles ?? []).map((role) => role.name)
  const everyRole = [...new Set(['admin', 'member', 'viewer', ...declared])].map(signedIn)
  return rung === 'any-session'
    ? everyRole
    : [{ role: '', effectiveRoles: [], isAuthenticated: false }, ...everyRole]
}

/** Whether every reader the audience admits may read `column`, by the records API's own plan. */
const audienceReads = (app: App, table: Table, column: string, audience: unknown): boolean =>
  audiencePrincipals(app, audience).every((principal) => {
    const plan = buildReadAccessPlan({ app, table, principal, policy: CANONICAL_READ_POLICY })
    return plan.allowed && (plan.columnWhitelist?.includes(column) ?? true)
  })

/** Whether any reader the audience admits reads `column` masked, by the records API's own plan. */
export const audienceMasked = (
  app: App,
  table: Table,
  column: string,
  audience: unknown
): boolean =>
  audiencePrincipals(app, audience).some(
    (principal) =>
      buildReadAccessPlan({
        app,
        table,
        principal,
        policy: CANONICAL_READ_POLICY,
      }).maskedColumns?.has(column) === true
  )

/**
 * Whether every reader the audience admits reads every row of a table read
 * row by row: an administrator, or a role the read rule exempts. A signed-out
 * visitor holds no role and is never exempt.
 */
const audienceReadsEveryRow = (app: App, table: Table, audience: unknown): boolean => {
  const exempt: readonly string[] = table.rowLevelPermissions?.read?.exemptRoles ?? []
  return audiencePrincipals(app, audience).every(
    (principal) =>
      principal.isAuthenticated &&
      principal.effectiveRoles.some((role) => isAdminEquivalent(role, app) || exempt.includes(role))
  )
}

/** The refusal a table read row by row gives a question, if any. */
const rowRuleRefusal = (
  form: ResultsForm,
  question: { readonly name: string; readonly latest?: number },
  context: { readonly app: App; readonly table: Table | undefined; readonly audience: unknown }
): string | undefined => {
  const { app, table, audience } = context
  if (table?.rowLevelPermissions?.read === undefined) return undefined
  if (question.latest !== undefined) {
    return `Form "${form.name}": results gives "${question.name}" latest on table "${table.name}", which is read row by row (rowLevelPermissions.read): the newest answers would show rows a reader may not read`
  }
  return audienceReadsEveryRow(app, table, audience)
    ? undefined
    : `Form "${form.name}": results names "${question.name}" on table "${table.name}", which is read row by row (rowLevelPermissions.read), and not everyone its audience admits reads every row: name an audience of administrators or of roles the rule exempts`
}

/**
 * The refusal the column a question is stored in gives it, if any. `column`
 * is the question's own name for a table-bound field, and the column
 * `submitTo.mapping` writes a standalone answer into.
 */
export const columnRefusal = (
  form: Pick<ResultsForm, 'name'>,
  question: string,
  column: string,
  context: {
    readonly app: App
    readonly table: Table | undefined
    readonly audience: unknown
    /** Who shows the column, and to whom: the results summary when absent. */
    readonly reader?: { readonly subject: string; readonly page: string; readonly audience: string }
    /** Whether the table's read rules are judged; only write-only and masks when `false`. */
    readonly judgeReaders?: boolean
  }
): string | undefined => {
  const { app, table, audience } = context
  const reader = context.reader ?? {
    subject: 'results names',
    page: 'the summary',
    audience: 'its audience',
  }
  if (table === undefined || !table.fields.some((candidate) => candidate.name === column)) {
    return undefined
  }
  const named =
    column === question
      ? `"${question}"`
      : `"${question}", which submitTo.mapping writes into column "${column}",`
  if (isWriteOnlyField(app, table.name, column)) {
    return `Form "${form.name}": ${reader.subject} ${named} a write-only column, which ${reader.page} may never show`
  }
  if (audienceMasked(app, table, column, audience)) {
    return `Form "${form.name}": ${reader.subject} ${named} which table "${table.name}" masks (dataProtection mask) for someone ${reader.audience} admits`
  }
  return context.judgeReaders === false || audienceReads(app, table, column, audience)
    ? undefined
    : `Form "${form.name}": ${reader.subject} ${named} which not everyone ${reader.audience} admits may read in table "${table.name}"`
}

/** The column a question's answer is written into, if any. */
const columnOf = (
  form: ResultsForm,
  field: SummarisedField,
  question: string
): string | undefined =>
  field.kind === 'table-field'
    ? question
    : field.name === undefined
      ? undefined
      : form.submitTo?.mapping?.[field.name]

const questionRefusal = (
  form: ResultsForm,
  question: { readonly name: string; readonly latest?: number },
  context: { readonly app: App; readonly table: Table | undefined; readonly audience: unknown }
): string | undefined => {
  const field = form.fields.find((candidate) => answerNameOf(candidate) === question.name)
  if (field === undefined) {
    return `Form "${form.name}": results names "${question.name}", which is not a question of this form`
  }
  const shape = questionShapeOf(field, (context.table?.fields ?? []) as readonly SummarisedColumn[])
  if (shape === undefined) {
    return `Form "${form.name}": results names "${question.name}", which a summary cannot count: name a choice, number, rating, scale or text question`
  }
  if (question.latest !== undefined && shape.kind !== 'words') {
    return `Form "${form.name}": results gives "${question.name}" latest, which only a text question takes`
  }
  const column = columnOf(form, field, question.name)
  return (
    (column === undefined ? undefined : columnRefusal(form, question.name, column, context)) ??
    rowRuleRefusal(form, question, context)
  )
}

/** Every refusal of a form's `results`, in form order; empty when every one may be published. */
export const validateFormResults = (app: App): readonly string[] =>
  ((app.forms ?? []) as readonly ResultsForm[]).flatMap((form) => {
    const { results } = form
    if (results === undefined) return []
    const table = app.tables?.find((candidate) => candidate.name === form.submitTo?.table)
    return results.questions.flatMap((question) => {
      const refusal = questionRefusal(form, question, { app, table, audience: results.audience })
      return refusal === undefined ? [] : [refusal]
    })
  })
