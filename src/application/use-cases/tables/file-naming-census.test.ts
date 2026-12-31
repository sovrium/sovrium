/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every writer that can store the name of a file in a row, listed from the
 * code. One question stands before all of them: may whoever makes this write
 * name this file here?
 *
 * - A record is written through two repositories ({@link WRITER_CALLERS}),
 *   whose writes take `AdmittedReferences` and nothing else. One function
 *   answers with it (`admittedReferences`).
 * - {@link ROADS} lists each road to it, with who names the files it stores.
 * - A form's answers reach the submissions list as `JudgedAnswers`, which one
 *   module gives ({@link LEDGER_ROADS} lists who asks it).
 * - {@link STATEMENTS} lists every SQL statement that stores values in a table
 *   of the app, so a write that goes round the repositories is seen too. The
 *   engine's own tables keeping a file name, and any write made with Drizzle, are
 *   listed in `infrastructure/database/engine-table-writers-census.test.ts`.
 *
 * A new writer of any kind fails here until it is added with its reason.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'

const BY_REPOSITORY = 'a write of the record repositories, which takes only admitted files'
const ROW_BACK = 'brings a deleted row back as it was: no value is sent'
const DELETION = 'marks a row deleted, or empties a link to it'
const MOVE = 'a migration, which moves or converts what the rows already hold'
const OTHER_TABLE = 'a table of the engine, not one of the app'
const DDL = 'a trigger or a computed column, made of the row’s own values'

/** file → why each statement in it that stores values in an app's table names no unjudged file. */
const STATEMENTS: Readonly<Record<string, string>> = {
  'infrastructure/database/table-queries/mutation-helpers/create-record-helpers.ts': BY_REPOSITORY,
  'infrastructure/database/table-queries/mutation-helpers/update-helpers.ts': BY_REPOSITORY,
  'infrastructure/database/table-queries/batch/batch-insert.ts': BY_REPOSITORY,
  'infrastructure/database/table-queries/batch/batch-update.ts': BY_REPOSITORY,
  'infrastructure/database/table-queries/batch/batch-upsert.ts': BY_REPOSITORY,
  'infrastructure/database/table-queries/mutation-helpers/many-to-many-helpers.ts':
    'links between records, which name no file',
  'infrastructure/database/table-queries/crud/crud-restore.ts': ROW_BACK,
  'infrastructure/database/table-queries/batch/batch-restore.ts': ROW_BACK,
  'infrastructure/database/table-queries/mutation-helpers/delete-helpers.ts': DELETION,
  'infrastructure/database/table-queries/batch/batch-delete.ts': DELETION,
  'infrastructure/database/automation-run-index-place.ts': OTHER_TABLE,
  'infrastructure/database/automation-run-participant-removal.ts':
    'the rows of a run, less one address: a table of the engine, not one of the app',
  'infrastructure/database/automation-run-write-undo.ts':
    'gives a record back the values a run replaced, its files held first',
  'infrastructure/database/dropped-data-copy.ts': 'puts back the values an undone change dropped',
  'infrastructure/database/ai-compute-writeback.ts':
    'the value of an AI field, which holds no file',
  'infrastructure/database/signature-request-queries.ts':
    'the status of a signature request, in a select field',
  'infrastructure/database/signature-evidence-queries.ts':
    'takes a person out of a signature: it only removes',
  'infrastructure/database/repositories/tables/cell-colors-repository-live.ts':
    'the colours of a record’s cells',
  'infrastructure/connections/sql-source/postgres-statements.ts':
    'a table of an outside database, which can declare no file field',
  'infrastructure/database/account-purge-authorship.ts': 'an erasure: it only removes',
  'infrastructure/database/account-purge-legal-keep.ts':
    'an erasure: it takes her name off a record the law keeps, and empties links',
  'infrastructure/database/account-purge-signatures.ts': 'an erasure: it only removes',
  'infrastructure/database/account-purge-user-lists.ts': 'an erasure: it only removes',
  'infrastructure/database/account-purge-verification.ts': OTHER_TABLE,
  'infrastructure/database/organizations/organization-erasure-records.ts':
    'an organisation’s erasure: it empties links, and only removes',
  'infrastructure/database/organizations/organization-unassigned-records.ts':
    'the organisation an older record belongs to: no value of the app changes',
  'infrastructure/database/organizations/organization-unassigned-grants.ts': OTHER_TABLE,
  'infrastructure/database/record-translation-memory-sql.ts': OTHER_TABLE,
  'infrastructure/database/repositories/automations/automation-run-write-journal-repository-live.ts':
    OTHER_TABLE,
  'infrastructure/database/repositories/tables/record-share-repository-live.ts': OTHER_TABLE,
  'infrastructure/database/samples/sample-accounts-sql.ts':
    'the removal of the sample accounts: it empties what names one',
  'infrastructure/database/samples/sample-notes-sql.ts': OTHER_TABLE,
  'infrastructure/database/samples/sample-removal.ts':
    'the removal of the sample records: it empties the links between them',
  'infrastructure/database/seed-reset-organisation.ts': OTHER_TABLE,
  'infrastructure/database/schema-migration/field-activity-entries.ts': OTHER_TABLE,
  'infrastructure/database/schema-migration/frozen-carrier-drops.ts': OTHER_TABLE,
  'infrastructure/database/schema-migration/table-name-carriers.ts': OTHER_TABLE,
  'infrastructure/database/attachment-url-backfill.ts': MOVE,
  'infrastructure/database/schema-migration/column-detection.ts': MOVE,
  'infrastructure/database/schema-migration/link-table-renames.ts': MOVE,
  'infrastructure/database/schema-migration/link-table-splits.ts': MOVE,
  'infrastructure/database/schema/user-list-column-reconciler.ts': MOVE,
  'infrastructure/database/sqlite-to-postgres-copy-statements.ts': MOVE,
  'infrastructure/database/sqlite-to-postgres-uuid-references.ts': MOVE,
  'infrastructure/database/table-operations/migration-utils.ts': MOVE,
  'infrastructure/database/table-operations/sqlite-date-normalisation.ts': MOVE,
  'infrastructure/database/table-queries/encrypted-field-migration.ts': MOVE,
  'infrastructure/database/formula/formula-trigger-generators.ts': DDL,
  'infrastructure/database/generators/trigger-generators.ts': DDL,
  'infrastructure/database/lookup/lookup-view-triggers.ts': DDL,
}

/** The only files that run the functions behind a record write: the two repositories. */
const WRITER_CALLERS: readonly string[] = [
  'infrastructure/database/repositories/tables/batch-repository-live.ts',
  'infrastructure/database/repositories/tables/table-repository-live.ts',
]

const REQUESTER = 'namedByPerson(session.userId, userRole)'

/** file → who names the files each write it makes stores, in source order. */
const ROADS: Readonly<Record<string, readonly string[]>> = {
  // The person whose request it is, or whoever is signed out.
  'presentation/api/tables/record-write-handlers.ts': [REQUESTER],
  'presentation/api/tables/record-update-handler.ts': [REQUESTER],
  'presentation/api/tables/batch-routes.ts': [REQUESTER, REQUESTER],
  'presentation/api/tables/upsert-route.ts': [REQUESTER],
  'presentation/api/tables/record-import-handlers.ts': [REQUESTER],
  'presentation/api/tables/bulk-form-handlers.ts': [REQUESTER],
  'presentation/api/tables/record-template-create.ts': [
    'namedByPerson(request.session.userId, request.userRole)',
  ],
  'application/use-cases/tables/record-duplicate-programs.ts': [
    'namedByPerson(input.caller.session.userId, input.caller.userRole)',
  ],
  // The person the AI client or the agent acts for.
  'presentation/api/mcp/write-calls.ts': [
    'namedByPerson(input.session.userId, input.userRole)',
    'namedByPerson(input.session.userId, input.userRole)',
  ],
  'application/use-cases/agents/chat-write-gate.ts': [
    'namedByPerson(session.userId, caller.userRole)',
  ],
  // Whoever sends the form or its edit, not the person the submission is written as.
  'application/use-cases/forms/submit-form-persist.ts': [
    "{ asks: 'writer', writer: input.sender }",
  ],
  'application/use-cases/forms/submit-form-repeat-write.ts': [
    "{ asks: 'writer', writer: input.sender }",
  ],
  'application/use-cases/forms/edit-form-submission.ts': [
    "{ asks: 'writer', writer: signedInWriter(input.editor) }",
  ],
  // The person a run acts for, or the app itself: the gate every record step passes.
  'application/use-cases/automations/action-handlers/record/attachment-gate.ts': [
    "{ asks: 'writer', writer: judgedAs }",
  ],
  // The file the engine has just stored for this very field, and no other.
  'application/use-cases/automations/action-handlers/document/attach.ts': ['stored-by-the-engine'],
  'application/use-cases/signatures/signature-request-effects.ts': ['stored-by-the-engine'],
  // Dates and signatures, which hold no attachment field: any file is refused.
  'application/use-cases/tables/date-dependency-moves.ts': ['NAMES_NO_FILE'],
  'application/use-cases/tables/sheet-operations-program.ts': ['NAMES_NO_FILE'],
  // The records an import adds so that its rows can link to them: a name, and nothing else.
  'application/use-cases/tables/import/write-import.ts': ['NAMES_NO_FILE'],
  'application/use-cases/forms/booking-link-programs.ts': ['NAMES_NO_FILE'],
  'application/use-cases/signatures/capture-signature.ts': ['NAMES_NO_FILE'],
  'application/use-cases/signatures/sign-signature-request.ts': ['NAMES_NO_FILE'],
  // The app's own configuration wrote the child records of a template.
  'application/use-cases/tables/record-template-programs.ts': [
    "{ asks: 'nobody', because: 'configured' }",
  ],
  // An organisation's own record: what the configuration sets, and the files its
  // opening has already judged for whoever sent them, and those alone.
  'application/use-cases/auth/open-organization.ts': [
    "{ asks: 'nobody', because: 'configured' }",
    'onlyFilesGiven',
  ],
  // The operator's own seed: its rows, then the links between them.
  'cli/commands/seed/create-rows.ts': ['NAMED_BY_THE_SEED', 'NAMES_NO_FILE'],
  'cli/commands/seed/upsert-rows.ts': ['NAMED_BY_THE_SEED'],
  'cli/commands/seed/write.ts': ['NAMES_NO_FILE', 'NAMED_BY_THE_SEED'],
}

/** file → how many times it passes on, unsaid, who names the files: each takes it from a road. */
const PASSED_ON: Readonly<Record<string, number>> = {
  // Another function of that name: the files an export takes with it. It writes no record.
  'application/use-cases/auth/export-organization.ts': 1,
  // The record steps: the gate's own answer, handed to each write of the step.
  'application/use-cases/automations/action-handlers/record/attachment-gate.ts': 1,
  'application/use-cases/automations/action-handlers/record/batch-upsert-row.ts': 2,
  'application/use-cases/automations/action-handlers/record/batch.ts': 4,
  'application/use-cases/automations/action-handlers/record/events.ts': 2,
  'application/use-cases/automations/action-handlers/record/record.ts': 2,
  'application/use-cases/automations/action-handlers/record/upsert.ts': 7,
  // The write programs: what their caller said, handed to the judge.
  'application/use-cases/tables/admitted-references.ts': 2,
  'application/use-cases/tables/record-batch-orchestration.ts': 4,
  'application/use-cases/tables/write-record-programs.ts': 4,
  // The links of a row, or a row an import changes: said by each of its two callers.
  'cli/commands/seed/write.ts': 2,
}

/** The one module that answers for a form. */
const JUDGE = 'application/use-cases/forms/judge-form-files.ts'

/** file → how each road obtains the answers it files. */
const LEDGER_ROADS: Readonly<Record<string, readonly string[]>> = {
  // Every file the answers name is judged for the sender.
  'application/use-cases/forms/submit-form.ts': ['judgeFormFiles'],
  'application/use-cases/forms/submit-form-ledger.ts': ['judgedLedgerData', 'judgedLedgerData'],
  'application/use-cases/forms/edit-form-submission.ts': ['judgedLedgerData', 'judgeFormFiles'],
  // Asked as the files are attached, before anything is stored.
  'presentation/api/forms/attachment-reference-guard.ts': ['judgeFormFiles'],
  // A draft keeps no answer to a file question, and is judged once sent.
  'application/use-cases/forms/save-form-draft.ts': ['draftLedgerData'],
  'application/use-cases/forms/autosave-form-draft.ts': ['draftLedgerData'],
  // A post refused as spam keeps only the files a check admitted.
  'application/use-cases/forms/submit-form-honeypot.ts': ['spamLedgerData'],
  'application/use-cases/forms/submit-form-rate-limit.ts': ['spamLedgerData'],
}

const withoutComments = (source: string): string =>
  source
    .split('\n')
    .filter((line) => !/^\s*(?:\/\/|\/?\*)/.test(line))
    .join('\n')

/** A statement storing values in a table the code names by an expression. */
const STATEMENT = /\b(?:INSERT INTO|UPDATE|MERGE INTO)\s+"?\$\{([^}]*)\}/g

/** An expression naming one of the engine's own tables, never one of the app's. */
const ENGINE_TABLE =
  /[sS]ystemTable|evidenceTable|statusTable|authTable|refOf|^[A-Z][A-Z_]*$|^(?:outbox|subjects|tombstones|requestsTable|requestTablesTable|tables|adminSearchContentTableRef)\(|^(?:runs|requests|users?|codes|sends|teams|ledger|memory|fts|keys)$/

const storesInAnAppTable = (source: string): boolean =>
  [...withoutComments(source).matchAll(STATEMENT)].some(
    ([, target = '']) => !ENGINE_TABLE.test(target)
  )

/** An import of a function that builds and runs a record write. */
const importsAWriter = (source: string): boolean =>
  /import\s+(?!type)\{[^}]*\b(?:createRecord|updateRecord|updateRecordCAS|batchCreateRecords|batchUpdateRecords|upsertRecords)\b[^}]*\}\s+from\s+'[^']*(?:table-queries|crud|batch|mutation-helpers)[^']*'/.test(
    withoutComments(source)
  )

/** What a write says of who names its files: an object, one level deep, or one expression. */
const NAMED_BY =
  /\bfilesNamedBy(?::\s*|\s*=\s*)(\{(?:[^{}]|\{[^{}]*\})*\}|namedByPerson\([^)]*\)|[\w.$]+)/g

const namedByIn = (source: string): readonly string[] =>
  [...withoutComments(source).matchAll(NAMED_BY)]
    .map(([, said = '']) => said.replaceAll(/\s+/g, ' '))
    // A type, or an answer passed on from the road that gave it.
    .filter((said) => !/(?:^F|\.f)ilesNamedBy$/.test(said))
    .map((said) => (said.includes("'stored-by-the-engine'") ? 'stored-by-the-engine' : said))

/** `filesNamedBy` as a shorthand: taken from what a road gave, or passed on to the write. */
const passedOnIn = (source: string): number =>
  [...withoutComments(source).matchAll(/[{,]\s*filesNamedBy(?=\s*[,}])/g)].length

/** A cast to one of the two answers, or one hiding what a write names behind `never` or `any`. */
const CASTS = {
  records:
    /\bas\s+[^;,\n]*\b(?:AdmittedReferences|RecordWriteExtras)\b|<AdmittedReferences>\s*[\w([{]|\breferences\b[^,;\n]*\bas\s+(?:never|any)\b/,
  forms:
    /\bas\s+[^;,\n]*\bJudgedAnswers\b|<JudgedAnswers>\s*[\w([{]|\b(?:mapped|data)\b[^,;\n]*\bas\s+(?:never|any)\b/,
} as const

const castsFor = (answer: keyof typeof CASTS, source: string): boolean =>
  CASTS[answer].test(withoutComments(source))

const LEDGER_CALL = /\b(judgeFormFiles|judgedLedgerData|draftLedgerData|spamLedgerData)\(/g

const ledgerCallsIn = (source: string): readonly string[] =>
  [...withoutComments(source).matchAll(LEDGER_CALL)].map(([, name = '']) => name)

const SRC = join(import.meta.dir, '..', '..', '..')
const sources = new Map(
  [...new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: SRC })]
    .filter((path) => !/\.(?:test|generated)\.tsx?$/.test(path))
    .map((path) => [path, readFileSync(join(SRC, path), 'utf8')] as const)
)

const filesWhere = (holds: (source: string) => boolean): readonly string[] =>
  [...sources]
    .filter(([, source]) => holds(source))
    .map(([path]) => path)
    .toSorted()

const eachFile = (
  read: (source: string) => readonly string[]
): Readonly<Record<string, readonly string[]>> =>
  Object.fromEntries(
    [...sources]
      .map(([path, source]) => [path, read(source)] as const)
      .filter(([, found]) => found.length > 0)
  )

describe('the census of what stores a file name in a row', () => {
  test('every statement storing values in an app table is reviewed', () => {
    expect(filesWhere(storesInAnAppTable)).toEqual(Object.keys(STATEMENTS).toSorted())
  })

  test('only the two repositories run a record write', () => {
    expect(filesWhere(importsAWriter)).toEqual([...WRITER_CALLERS])
  })

  test('every road to a record write says who names its files', () => {
    expect(eachFile(namedByIn)).toEqual(ROADS)
  })

  test('one function answers for records, and one module for forms', () => {
    expect(filesWhere((source) => castsFor('records', source))).toEqual([
      'application/use-cases/tables/admitted-references.ts',
    ])
    expect(filesWhere((source) => castsFor('forms', source))).toEqual([JUDGE])
  })

  test('every file passing on who names the files is reviewed, each time it does', () => {
    const passing = [...sources].map(([path, source]) => [path, passedOnIn(source)] as const)
    expect(Object.fromEntries(passing.filter(([, times]) => times > 0))).toEqual(PASSED_ON)
  })

  test('every road to the submissions list obtains its answers from that module', () => {
    const { [JUDGE]: _own, ...roads } = eachFile(ledgerCallsIn)
    expect(roads).toEqual(LEDGER_ROADS)
  })

  // Canaries: an instrument that no longer reads the code would pass on an empty list.
  test('the instrument sees an unlisted writer', () => {
    expect(storesInAnAppTable('sql`UPDATE ${tableIdentifier(name)} SET a = 1`')).toBe(true)
    expect(storesInAnAppTable('sql`UPDATE ${evidenceTable(dialect, "x")} SET a = 1`')).toBe(false)
    expect(storesInAnAppTable(' * `UPDATE ${tableIdentifier(name)}`')).toBe(false)
    expect(importsAWriter("import { updateRecord } from '../table-queries/crud'")).toBe(true)
    expect(importsAWriter("import { updateRecord } from './apply-write'")).toBe(false)
    expect(namedByIn('write({ filesNamedBy: whoever, app })')).toEqual(['whoever'])
    expect(namedByIn('write({ filesNamedBy: input.filesNamedBy })')).toEqual([])
    expect(ledgerCallsIn('data: draftLedgerData(answers)')).toEqual(['draftLedgerData'])
    expect(passedOnIn('write({ app, filesNamedBy, rows })')).toBe(1)
    expect(passedOnIn('write({ app, filesNamedBy: input.filesNamedBy })')).toBe(0)
    expect(castsFor('records', 'const held = [] as unknown as AdmittedReferences')).toBe(true)
    expect(castsFor('records', 'write({ references: [] as never, links })')).toBe(true)
    expect(castsFor('records', 'readonly references: AdmittedReferences')).toBe(false)
    expect(castsFor('forms', 'store({ data: answers as Readonly<JudgedAnswers> })')).toBe(true)
    expect(castsFor('forms', 'store({ data: answers as any })')).toBe(true)
  })
})
