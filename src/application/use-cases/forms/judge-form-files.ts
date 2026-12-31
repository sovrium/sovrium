/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The files a form's answers name, judged as they will be stored.
 *
 * An answer names a file as a record does, so it is held to the column it
 * fills (`submitTo.mapping` and the form's defaults applied): the file is in
 * the column's bucket, the sender may download it, and the column takes its
 * type and its size. A row of a repeating group is a record of the group's own
 * table. A file question that fills no column is held to the bucket its files
 * go to. A file this submission sent, and one the submission already holds in
 * the same answer when it is edited, are not asked about.
 *
 * It is asked twice: on the answers as they arrive, before any file is stored,
 * so a refusal leaves nothing behind, and on the final ones, just before the
 * transaction that stores them. What the first admitted the second does not
 * ask again. A refusal names the question, never the column behind it.
 *
 * The submissions list takes {@link JudgedAnswers} alone, and this module is
 * the only one that makes them.
 */

import { Effect } from 'effect'
import { FilesStoredForWrite } from '@/application/ports/services/files-stored-for-write'
import { attachmentFieldsOf } from '@/application/use-cases/buckets/attachment-fields'
import { validateAttachmentConstraints } from '@/application/use-cases/buckets/validate-attachment-constraints'
import {
  judgeAttachmentReferences,
  newReferencesOf,
  writerIdentity,
  type AttachmentWriter,
  type AttachmentWriteRow,
} from '@/application/use-cases/buckets/validate-attachment-references'
import { resolveFormBucket } from '@/domain/models/app/app-form-bucket-service'
import { ledgerAnswersOf } from '@/domain/models/app/app-form-ledger-answers-service'
import { extractAttachmentReferences } from '@/domain/models/app/buckets/attachment-reference-service'
import { fileFieldNames } from '@/domain/models/app/forms/form-access-link-service'
import {
  fileColumnOf,
  questionStoredAs,
  storedAnswerName,
  unfiledFileQuestions,
} from '@/domain/models/app/forms/form-file-column-service'
import {
  foldRepeatRows,
  maxRowsOf,
  repeatAnswerName,
  repeatGroupsOf,
  rowsOf,
} from '@/domain/models/app/forms/form-repeat-service'
import {
  applyMapping,
  filterDeclaredFields,
  filterTableBoundFields,
} from './submit-form-field-shaping'
import { FormFieldFormatError } from './submit-form-format-validation'
import { rowFormOf } from './submit-form-repeat-rows'
import type { JudgedAnswers } from '@/application/ports/repositories/forms/judged-answers'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

type Answers = Readonly<Record<string, unknown>>

/** One record or entry the answers would store, and the question each of its fields answers. */
interface StoredRow {
  readonly row: AttachmentWriteRow
  readonly questionOf: (field: string) => string
}

/** The answers whose files are asked about, each under the name it is stored by. */
export interface FormFilesToJudge {
  readonly app: App
  readonly form: Readonly<Form>
  readonly answers: Answers
  readonly sender: AttachmentWriter
  /** The answers the submission already holds, under their stored names; an edit's alone. */
  readonly held?: Answers | undefined
  /** The questions whose files this very request sends. */
  readonly sent?: ReadonlySet<string>
}

/**
 * Each group's rows as a body lists them. A row stores text, numbers and lists
 * alone, but an answer it would leave out is judged too when it names a file.
 */
const rowsAsPosted = (form: Readonly<Form>, body: Answers): Answers =>
  Object.fromEntries(
    repeatGroupsOf(form).flatMap((group) => {
      const posted = body[group.name]
      if (!Array.isArray(posted)) return []
      // Bounded as the fold is; an entry that is no row stays one, so the others keep their place.
      const rows = posted.slice(0, maxRowsOf(group) + 1).map((row) => rowsOf([row])[0] ?? {})
      return [[group.name, rows]]
    })
  )

/** A body's answers to the questions `form` asks, each under the name it is stored by. */
export const answersAsStored = (form: Readonly<Form>, body: Answers): Answers =>
  applyMapping(
    filterDeclaredFields({ ...foldRepeatRows(form, body), ...rowsAsPosted(form, body) }, form),
    form.submitTo.mapping
  )

/** The form's own record, when it writes one, and the answers filling none of its columns. */
const ownRows = ({ app, form, answers, held, sent }: FormFilesToJudge): readonly StoredRow[] => {
  const questionOf = (field: string) => questionStoredAs(form, field)
  const exemptFields = new Set([...(sent ?? [])].map((name) => storedAnswerName(form, name)))
  const { table } = form.submitTo
  const unfiled = unfiledFileQuestions(form, app.tables).map((question) => ({
    name: storedAnswerName(form, question),
    bucket: resolveFormBucket(app, form, question),
  }))
  const columnsOf = (values: Answers) => filterTableBoundFields(values, form, app.tables)
  const record: readonly AttachmentWriteRow[] =
    table === undefined
      ? []
      : [
          {
            ...{ tableName: table, fields: columnsOf(answers), exemptFields },
            held: held === undefined ? undefined : [columnsOf(held)],
          },
        ]
  const entry: AttachmentWriteRow = {
    ...{ tableName: `form:${form.name}`, fields: answers, answers: unfiled, exemptFields },
    held: held === undefined ? undefined : [held],
  }
  return [...record, entry].map((row) => ({ row, questionOf }))
}

/** One record per row of each repeating group. An edit writes no row. */
const groupRows = ({ form, answers, held }: FormFilesToJudge): readonly StoredRow[] =>
  held !== undefined
    ? []
    : repeatGroupsOf(form).flatMap((group) =>
        rowsOf(answers[group.name]).map((fields, index) => ({
          row: {
            tableName: group.table,
            fields: filterTableBoundFields(fields, rowFormOf(form, group)),
          },
          questionOf: (column: string) => repeatAnswerName(group.name, index, column),
        }))
      )

/** The files the write in scope sent, or that `sender` was already admitted to name in a field. */
const knownTo = (sender: AttachmentWriter) =>
  Effect.gen(function* () {
    const notes = yield* FilesStoredForWrite
    const by = writerIdentity(sender)
    const sent = (yield* notes.noted).map(({ key }) => key)
    const admitted = (yield* notes.admitted).filter((file) => file.by === by)
    return (tableName: string, field: string): readonly string[] => [
      ...sent,
      ...admitted
        .filter((file) => file.tableName === tableName && file.field === field)
        .map(({ key }) => key),
    ]
  })

/** Hold the files a record newly names to the types and the size its columns take. */
const checkColumnRules = (app: App, { row, questionOf }: StoredRow) => {
  const scope = { app, tableName: row.tableName }
  return Effect.forEach(
    attachmentFieldsOf(scope).filter(({ name }) => row.exemptFields?.has(name) !== true),
    ({ name, type }) => {
      // Each file is asked as its bare key, whatever shape named it.
      const keys = newReferencesOf(row, name)
      const values = type === 'multiple-attachments' ? [keys] : keys
      return Effect.forEach(
        values,
        (value) => validateAttachmentConstraints({ scope, fields: { [name]: value } }),
        { discard: true }
      )
    },
    { discard: true }
  ).pipe(
    Effect.catchTag('AttachmentRuleViolation', ({ field, message }) =>
      Effect.fail(new FormFieldFormatError({ fieldName: questionOf(field), message }))
    )
  )
}

/**
 * The answers, once every file they name is one their sender may name and
 * their columns take; the first refusal otherwise, under its question. The
 * types and the size come last, so a refusal about a file the sender may not
 * reach says nothing of it. A catalogue that cannot be read is no verdict
 * about the file and fails as itself.
 */
export const judgeFormFiles = Effect.fn('forms.judge-form-files')(function* (
  input: FormFilesToJudge
) {
  const { app, sender, answers } = input
  const known = yield* knownTo(sender)
  const stored = [...ownRows(input), ...groupRows(input)].map(({ row, questionOf }): StoredRow => ({
    row: { ...row, known: (field) => known(row.tableName, field) },
    questionOf,
  }))
  const verdicts = yield* judgeAttachmentReferences({
    app,
    writer: sender,
    rows: stored.map(({ row }) => row),
  })
  const at = verdicts.findIndex((verdict) => verdict !== undefined)
  const refused = verdicts[at]
  if (refused !== undefined) {
    return yield* refused._tag === 'AttachmentReferenceRefused'
      ? new FormFieldFormatError({
          fieldName: stored[at]!.questionOf(refused.field),
          message: refused.message,
        })
      : refused
  }
  yield* Effect.forEach(stored, (row) => checkColumnRules(app, row), { discard: true })
  return answers as JudgedAnswers
})

/**
 * Judged answers as the submissions list keeps them (`ledgerAnswersOf`), with
 * what the engine itself writes beside them: `under` an answer (the mark of a
 * password left as it was) or `over` it (a quiz's grade).
 */
export const judgedLedgerData = (
  app: { readonly tables?: App['tables'] },
  form: Readonly<Form>,
  answers: JudgedAnswers,
  engine: { readonly under?: Answers; readonly over?: Answers | undefined } = {}
): JudgedAnswers =>
  ({
    ...engine.under,
    ...ledgerAnswersOf({ tables: app.tables }, form, answers),
    ...engine.over,
  }) as JudgedAnswers

/** Judged answers less those to `names`: leaving an answer out names no other file. */
export const withoutAnswers = (answers: JudgedAnswers, names: ReadonlySet<string>): JudgedAnswers =>
  Object.fromEntries(Object.entries(answers).filter(([name]) => !names.has(name))) as JudgedAnswers

/**
 * What a draft keeps: no answer to a file question, and text that names a file
 * once the form is sent, which is when it is judged.
 */
export const draftLedgerData = (answers: Answers): JudgedAnswers => answers as JudgedAnswers

/**
 * What the submissions list keeps of a post it refused as spam: the answers as
 * sent, less any file no check of this post admitted.
 */
export const spamLedgerData = Effect.fn('forms.spam-ledger-data')(function* (
  app: { readonly tables?: App['tables'] },
  form: Readonly<Form>,
  body: Answers
) {
  const notes = yield* FilesStoredForWrite
  const admitted = new Set([...(yield* notes.noted), ...(yield* notes.admitted)].map((f) => f.key))
  const kept = (asked: Readonly<Form>, answers: Answers): Answers => {
    const fileQuestions = fileFieldNames(asked, app.tables)
    return Object.fromEntries(
      Object.entries(answers).filter(
        ([name, value]) =>
          (!fileQuestions.has(name) && fileColumnOf(asked, app.tables, name) === undefined) ||
          extractAttachmentReferences(value).every((key) => admitted.has(key))
      )
    )
  }
  const folded = foldRepeatRows(form, body)
  const rows = repeatGroupsOf(form)
    .filter(({ name }) => folded[name] !== undefined)
    .map(
      (group) =>
        [
          group.name,
          rowsOf(folded[group.name]).map((row) => kept(rowFormOf(form, group), row)),
        ] as const
    )
  return ledgerAnswersOf({ tables: app.tables }, form, {
    ...kept(form, folded),
    ...Object.fromEntries(rows),
  }) as JudgedAnswers
})
