/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every road that can remove a stored file, reviewed once.
 *
 * - An update of a record says what becomes of the file it replaced
 *   (`replacedFiles`, which every caller has to pass): kept, or removed for a
 *   person who may delete it. {@link UPDATES} lists each caller and whose right
 *   it asks.
 * - Any other act that removes a file goes through `removeFilesLetGo`, which
 *   asks that right and what still names the file. {@link DIRECT} lists every
 *   place that calls the storage's own `delete` instead, with its reason.
 *
 * A new caller of either kind fails here until it is added with its reason.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'

/** file → what each update it makes passes as `replacedFiles`, in source order. */
const UPDATES: Readonly<Record<string, readonly string[]>> = {
  // The person whose request it is.
  'presentation/api/tables/record-update-handler.ts': ['session.userId'],
  'application/use-cases/tables/sheet-operations-program.ts': ['session.userId'],
  // The person the AI client or the agent acts for.
  'presentation/api/mcp/write-calls.ts': ['input.session.userId'],
  'application/use-cases/agents/chat-write-gate.ts': ['callerOf(caller).session.userId'],
  // Whoever sends the edit, not the person the submission is written as.
  'application/use-cases/forms/edit-form-submission.ts': ['input.editor?.userId'],
  // A step's record write does not remove the file it replaced.
  'application/use-cases/automations/action-handlers/record/events.ts': ['keep'],
  // Writes of dates and signatures, which hold no attachment field.
  'application/use-cases/tables/date-dependency-moves.ts': ['keep'],
  'application/use-cases/forms/booking-link-programs.ts': ['keep'],
  'application/use-cases/signatures/capture-signature.ts': ['keep'],
  'application/use-cases/signatures/road-record-writer.ts': ['keep'],
  'application/use-cases/signatures/sign-signature-request.ts': ['keep'],
}

/** The one place the update functions pass `replacedFiles` on, whatever it says. */
const UPDATE_ITSELF = 'application/use-cases/tables/record-update-orchestration.ts'

/** The functions that update a record, and the files that wrap one in another. */
const UPDATE_CALL =
  /\b(?:updateRecordWithSideEffects|updateRecordVia|updateRecordWithDependencies)\b(?:\)|<\w+>)?\(/
const UPDATE_WRAPPERS: ReadonlySet<string> = new Set([
  UPDATE_ITSELF,
  'application/use-cases/tables/record-write-roads.ts',
])

/** file → why each direct delete in it is not a removal another act caused. */
const DIRECT: Readonly<Record<string, readonly string[]>> = {
  'application/use-cases/buckets/bucket-file-programs.ts': [
    'the files API itself, once its own gate admitted the caller',
  ],
  'application/use-cases/buckets/remove-files-of-stopped-write.ts': [
    'files a write stored itself, when that write is not kept',
  ],
  'application/use-cases/buckets/sweep-temp-storage.ts': ['files under the temporary prefix'],
  'application/use-cases/automations/action-handlers/file/ops.ts': [
    'the source of a `file/move` step, as the configuration asks',
    'a `file/delete` step, as the configuration asks',
  ],
  'application/use-cases/automations/action-handlers/document/output.ts': [
    'a file the step just stored, which it could not attach',
  ],
  'application/use-cases/automations/sweep-browser-artifacts.ts': [
    'the engine’s own screenshots, past their retention',
  ],
  'application/use-cases/automations/inbound-email-ledger.ts': [
    'an erasure someone asked for, which removes the file whatever names it',
  ],
  'application/use-cases/signatures/forget-record-signatures.ts': [
    'the marks of a record deleted for good',
  ],
  'application/use-cases/signatures/erase-signature-signer.ts': ['the erasure of a signer'],
  'application/use-cases/signatures/marks-signed-document.ts': [
    'the file found at the key of a completion’s own document, which takes its place',
  ],
  'application/use-cases/signatures/sweep-signature-evidence.ts': [
    'signing evidence past its retention',
  ],
  'application/use-cases/ai/chat-attachments.ts': ['a chat’s own upload, which no record may name'],
  'application/use-cases/tables/comment-attachment-programs.ts': [
    'a comment’s own files, which no record names, with the comment',
  ],
  'presentation/api/admin/console-upload-store.ts': [
    'an upload stopped before it was answered, by the request that stored it',
  ],
  'presentation/api/auth/account-avatar-routes.ts': ['the signed-in person’s own portrait'],
  'infrastructure/database/account-purge-objects.ts': ['the portrait of an erased account'],
  'infrastructure/database/seed-reset-clear.ts': [
    'an operator’s reset, for files nothing left in the database names',
  ],
  'infrastructure/storage/organization-files.ts': [
    'the same call passed on, once the file is one the caller’s organisation may change',
  ],
  'infrastructure/storage/storage-service-live.ts': ['the storage service passing the call on'],
}

/** A call of the storage service's `delete`, dotted or bracketed, on one line or two. */
const STORAGE_DELETE = /\b\w*[sS]torage(?:Service)?\)?\s*(?:\.delete|\['delete'\])\(/g

const withoutComments = (source: string): string =>
  source
    .split('\n')
    .filter((line) => !/^\s*(?:\/\/|\/?\*)/.test(line))
    .join('\n')

const directDeletesIn = (source: string): number =>
  [...withoutComments(source).matchAll(STORAGE_DELETE)].length

const REPLACED = /\breplacedFiles: (?:'(keep)'|\{ asks: 'person', userId: ([^}]+?) \})/g

const rightsIn = (source: string): readonly string[] =>
  [...withoutComments(source).matchAll(REPLACED)].map((match) => match[1] ?? String(match[2]))

const SRC = join(import.meta.dir, '..', '..', '..')
const sources = new Map(
  [...new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: SRC })]
    .filter((path) => !/\.test\.tsx?$/.test(path))
    .map((path) => [path, readFileSync(join(SRC, path), 'utf8')] as const)
)

const found = <T>(
  read: (source: string) => T,
  isThere: (value: T) => boolean
): Readonly<Record<string, T>> =>
  Object.fromEntries(
    [...sources]
      .map(([path, source]) => [path, read(source)] as const)
      .filter(([, v]) => isThere(v))
  )

describe('the census of what removes a stored file', () => {
  test('every update of a record says whose right the removal of a replaced file asks', () => {
    const { [UPDATE_ITSELF]: _own, ...callers } = found(rightsIn, (rights) => rights.length > 0)
    expect(callers).toEqual(UPDATES)
  })

  test('every file that calls an update function is one of them', () => {
    const calling = Object.keys(
      found((source) => UPDATE_CALL.test(withoutComments(source)), Boolean)
    ).filter((path) => !UPDATE_WRAPPERS.has(path))
    expect(calling.toSorted()).toEqual(Object.keys(UPDATES).toSorted())
  })

  test('every direct delete of the storage is reviewed', () => {
    const reviewed = Object.fromEntries(
      Object.entries(DIRECT).map(([path, reasons]) => [path, reasons.length])
    )
    expect(found(directDeletesIn, (count) => count > 0)).toEqual(reviewed)
  })

  test('canary: the reader sees each spelling of a call, and no comment', () => {
    expect(directDeletesIn("yield* storage.delete(key, bucket)\nstorage['delete'](key)")).toBe(2)
    expect(directDeletesIn('storage\n  .delete(key, bucket)')).toBe(1)
    expect(directDeletesIn('(yield* StorageService).delete(key, bucket)')).toBe(1)
    expect(directDeletesIn(' * handed to `storage.delete()`\n// storage.delete(key)')).toBe(0)
    expect(directDeletesIn('entries.delete(key)')).toBe(0)
    expect(rightsIn("replacedFiles: { asks: 'person', userId: session.userId },")).toEqual([
      'session.userId',
    ])
    expect(rightsIn("replacedFiles: 'keep',")).toEqual(['keep'])
    expect(UPDATE_CALL.test('forgettingImageVariants(updateRecordWithSideEffects)({')).toBe(true)
    expect(UPDATE_CALL.test('return updateRecordVia(input, dispatch)')).toBe(true)
  })
})
