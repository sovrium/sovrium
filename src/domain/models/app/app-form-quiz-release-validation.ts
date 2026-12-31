/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isWriteOnlyField } from '@/domain/models/app/tables/write-only-field-service'
import { audienceMasked, columnRefusal } from './app-form-results-validation'
import type { App, Table } from '@/domain/models/app'

/**
 * A quiz released to its respondents (`quiz.release`) shows each of them a
 * page that reads her row outside the records API. So every column that page
 * shows (`scoreColumn`, each `pointsColumn`, `releasedColumn`,
 * `feedbackColumn`, and the column of each graded question, bound directly or
 * written through `submitTo.mapping`) is refused when the config is read if
 * it is write-only, masked for anyone the form admits, or not readable by
 * everyone the form admits, exactly as the results summary judges its
 * columns; a table declaring no `permissions` has no read rule to judge, its
 * write-only columns and masks still are. A table read row by row (`rowLevelPermissions.read`) is refused
 * too: the page would show a row the records API may not.
 */

interface ReleasedForm {
  readonly name: string
  readonly fields: readonly {
    readonly kind: string
    readonly name?: string
    readonly column?: string
  }[]
  readonly access?: { readonly require?: unknown } | undefined
  readonly submitTo?: {
    readonly table?: string | undefined
    readonly mapping?: Readonly<Record<string, string>> | undefined
  }
  readonly quiz?:
    | {
        readonly questions: readonly { readonly name: string; readonly pointsColumn?: string }[]
        readonly scoreColumn?: string | undefined
        readonly explanations?: Readonly<Record<ExplanationKey | 'table', string>> | undefined
        readonly release?:
          | {
              readonly releasedColumn?: string | undefined
              readonly feedbackColumn?: string | undefined
            }
          | undefined
      }
    | undefined
}

/** The three columns explanations are read from. */
type ExplanationKey = 'questionColumn' | 'textColumn' | 'keptColumn'
const EXPLANATION_KEYS: readonly ExplanationKey[] = ['questionColumn', 'textColumn', 'keptColumn']

/**
 * The refusal of explanations the quiz may not publish. Keeping a row is what
 * publishes its question name and text to the quiz's respondents, through the
 * result page and the check only; the table's own `permissions` decide every
 * other reader, so a table only the trainer reads is accepted. None of the
 * three columns may be write-only or masked for anyone the form admits (data
 * the developer protects is not published through a quiz), and a table read
 * row by row is refused. The shape of `explanations` is
 * `form-quiz-validation.ts`'s.
 */
const explanationsRefusal = (app: App, form: ReleasedForm): string | undefined => {
  const explanations = form.quiz?.explanations
  const table = app.tables?.find((candidate) => candidate.name === explanations?.['table'])
  if (explanations === undefined || table === undefined) return undefined
  const where = `Form '${form.name}': quiz.explanations`
  const audience = form.access?.require ?? 'all'
  const hidden = EXPLANATION_KEYS.find(
    (key) =>
      isWriteOnlyField(app, table.name, explanations[key]) ||
      audienceMasked(app, table, explanations[key], audience)
  )
  if (hidden !== undefined) {
    return `${where}.${hidden} '${explanations[hidden]}' is write-only or masked, so the respondents of the form could not read it`
  }
  return table.rowLevelPermissions?.read === undefined
    ? undefined
    : `${where}.table '${table.name}' is read row by row (rowLevelPermissions.read); the result page would show a row the records API may not`
}

const READER = {
  subject: 'quiz.release shows',
  page: 'her result page',
  audience: 'the form',
}

/** Each column the result page shows, with the question or key naming it. */
const shownColumns = (form: ReleasedForm): readonly (readonly [string, string])[] => {
  const { quiz } = form
  if (quiz?.release === undefined) return []
  const mapping = form.submitTo?.mapping ?? {}
  const questionColumns = quiz.questions.flatMap((question) => {
    const field = form.fields.find(
      (candidate) =>
        (candidate.kind === 'table-field' ? candidate.column : candidate.name) === question.name
    )
    if (field === undefined) return []
    const column = field.kind === 'table-field' ? question.name : mapping[question.name]
    const points =
      question.pointsColumn === undefined
        ? []
        : [[question.pointsColumn, question.pointsColumn] as const]
    return [...(column === undefined ? [] : [[question.name, column] as const]), ...points]
  })
  const own = [quiz.scoreColumn, quiz.release.releasedColumn, quiz.release.feedbackColumn].flatMap(
    (column) => (column === undefined ? [] : [[column, column] as const])
  )
  return [...own, ...questionColumns]
}

const formRefusal = (app: App, form: ReleasedForm, table: Table): string | undefined => {
  const columns = shownColumns(form)
  if (columns.length === 0) return undefined
  if (table.rowLevelPermissions?.read !== undefined) {
    return `Form "${form.name}": quiz.release shows rows of table "${table.name}", which is read row by row (rowLevelPermissions.read): her result page would show a row the records API may not`
  }
  const audience = form.access?.require ?? 'all'
  // A table that declares no `permissions` is read by the form's own authority
  // only: no read rule to judge, still its write-only columns and its masks.
  const judgeReaders = table.permissions !== undefined
  return columns
    .map(([question, column]) =>
      columnRefusal(form, question, column, { app, table, audience, reader: READER, judgeReaders })
    )
    .find((refusal) => refusal !== undefined)
}

/** Every refusal of a released quiz's columns and of its explanations, one per form at most, in form order. */
export const validateFormQuizReleases = (app: App): readonly string[] =>
  ((app.forms ?? []) as readonly ReleasedForm[]).flatMap((form) => {
    const table = app.tables?.find((candidate) => candidate.name === form.submitTo?.table)
    const refusal =
      (table === undefined ? undefined : formRefusal(app, form, table)) ??
      explanationsRefusal(app, form)
    return refusal === undefined ? [] : [refusal]
  })
