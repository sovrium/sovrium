/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The census of the readers of an account's address.
 *
 * The store keeps the engine's placeholder in the address column of an account
 * without one (a guest's, one made by a texted code). Every place that reads
 * that column for output goes through the one domain function,
 * `readableAddress` (or, for a search, `searchableAddress`, which never matches
 * the placeholder). This census finds every file that reads the column (a
 * Drizzle `users.email`-style column, an aliased join such as
 * `created_by_user.email`, or a raw `SELECT … email … FROM` the user table)
 * and fails on one that neither calls the function nor is classified below
 * with the reason it needs none.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'bun:test'

const SRC = join(import.meta.dir, '..', '..', '..')

/** Readers that need no reading, each with why. Paths are relative to `src/`. */
const CLASSIFIED: Readonly<Record<string, string>> = {
  'cli/commands/seed/account-reads.ts':
    'matches the addresses a seed file names against the store; nothing is output',
  'infrastructure/database/live-record-counts.ts':
    'counts the accounts signing in with an address a change names; outputs a count, never an address',
  'infrastructure/database/seed-reset-accounts.ts':
    'keeps the accounts a seed file names on a reset; nothing is output',
  'infrastructure/auth/better-auth/invitation-account-queries.ts':
    'looks an account up by the address an invitation names, and hands the invitation road its own invitee; an invitee always holds a reachable address',
  'infrastructure/database/repositories/tables/users-overview-repository-live.ts':
    'counts accounts; reads the column only to leave agent accounts out',
  'infrastructure/database/repositories/auth/user-directory-repository-live.ts':
    'selects no address; reads the column only to leave agent accounts out',
  'infrastructure/database/table-queries/query-helpers/activity-queries.ts':
    'selects the joined address into rows mapped by extractUserFromRow, which reads it',
  'infrastructure/database/table-queries/query-helpers/comment-row-transform.ts':
    'selects the joined address into rows mapped by extractUserFromRow, which reads it',
  'infrastructure/database/repositories/auth/account-repository-live.ts':
    "loads the account's own row for the export, whose profile the account use-case reads, and the stored address for the lookups the export makes by it",
  'infrastructure/database/repositories/auth/user-access-repository-live.ts':
    'selects the address of the accounts a grant names, which the grant list reads through readableAddress (list-readable-grants.ts); the grant minting reads no address',
  'infrastructure/database/repositories/automations/admin-automations-repository-live.ts':
    'selects the address of the account a run acted as into rows the run item maps, which reads it through readableAddress (automations-run-item.ts)',
  'infrastructure/database/account-hold.ts':
    'matches the addresses a journal entry names against the accounts still there; answers yes or no, never an address',
  'infrastructure/database/account-address-change.ts':
    'reads the stored address a change replaces, to move the activity written under it; nothing is output',
  'infrastructure/database/account-purge-rail.ts':
    'erases an account by its stored address; nothing is output',
  'infrastructure/database/samples/sample-notes-sql.ts':
    'matches the addresses a seed noted against the store; nothing is output',
  'infrastructure/database/samples/sample-accounts-sql.ts':
    "compares an account's address with the one its seed file gave it; the removal prints it only while the two are the same, so never the placeholder",
  'infrastructure/database/repositories/auth/organization-invitation-repository-live.ts':
    "reads the inviter's address beside her name, only for shownInviterName to compare the two and keep a name holding it unsaid; no page, message or answer carries it",
  'infrastructure/auth/identity-stamp-live.ts':
    "reads the account's address with the session and the stamp, into the read a page's reader is drawn from through readableAddress (page-stamped-session.ts)",
}

/**
 * The mappers that hand on an account row read elsewhere (the auth library's
 * answers, a session, an event, a row a repository selected): groups (a) to
 * (g) of the reading rule, each reading the address through the function.
 */
const ACCOUNT_ROW_MAPPERS: readonly string[] = [
  'infrastructure/auth/better-auth/guest-address-answers.ts',
  'infrastructure/server/page-stamped-session.ts',
  'application/use-cases/admin/users-directory.ts',
  'application/use-cases/auth/account.ts',
  'presentation/api/auth/scim-resources.ts',
  'infrastructure/database/table-queries/query-helpers/user-join-helpers.ts',
  'infrastructure/audit-log/entry-rows.ts',
  'infrastructure/auth/better-auth/auth-event-hooks.ts',
  'infrastructure/auth/better-auth/security-event-hooks.ts',
  'infrastructure/database/repositories/admin-search-fixed-sources.ts',
  'application/use-cases/tables/permissions/row-level-enforcement.ts',
  'application/use-cases/tables/list-readable-grants.ts',
]

/** A read of the account address column, in any of the shapes the code base writes it. */
const COLUMN_READ =
  /\b(?:users|usersTable|u|authUsers|created_by_user|updated_by_user|deleted_by_user)\.email\b|\bauthUsersTable\(\)\.email\b/
const RAW_USER_TABLE = /authTableRef\('user'\)|auth\."user"|\bauth\.user\b|\bauth_user\b/
const RAW_EMAIL_SELECT = /SELECT[^`]{0,400}\bemail\b/
const READS_THROUGH_THE_FUNCTION = /\breadableAddress\b|\bsearchableAddress\b/

const sourceFiles = (dir: string): readonly string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    const isSource = /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)
    return isSource && !name.endsWith('.generated.ts') ? [path] : []
  })

const readers = (): readonly { readonly file: string; readonly text: string }[] =>
  sourceFiles(SRC)
    .map((path) => ({ file: relative(SRC, path), text: readFileSync(path, 'utf8') }))
    .filter(
      ({ file, text }) =>
        !file.startsWith('domain/models/api/') &&
        (COLUMN_READ.test(text) || (RAW_USER_TABLE.test(text) && RAW_EMAIL_SELECT.test(text)))
    )

describe('the readers of an account address', () => {
  test('every reader goes through readableAddress, or is classified with its reason', () => {
    const unclassified = readers()
      .filter(({ file, text }) => !READS_THROUGH_THE_FUNCTION.test(text) && !(file in CLASSIFIED))
      .map(({ file }) => file)
    expect(unclassified).toEqual([])
  })

  test('every classified reader still reads the column, so the list holds no stale entry', () => {
    const found = new Set(readers().map(({ file }) => file))
    expect(Object.keys(CLASSIFIED).filter((file) => !found.has(file))).toEqual([])
  })

  test('the census sees the readers it was written against', () => {
    const found = readers().map(({ file }) => file)
    expect(found).toContain('infrastructure/database/table-queries/crud/crud-authorship.ts')
    expect(found).toContain(
      'infrastructure/database/repositories/auth/user-contact-repository-live.ts'
    )
  })

  test('every mapper that hands an account row on reads its address through the function', () => {
    const unread = ACCOUNT_ROW_MAPPERS.filter(
      (file) => !READS_THROUGH_THE_FUNCTION.test(readFileSync(join(SRC, file), 'utf8'))
    )
    expect(unread).toEqual([])
  })
})
