/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Erase a closed customer organisation for good. Links other organisations'
 * records still hold to its own are emptied first, and a required one stops it
 * before anything goes. The long part runs in batches,
 * each its own transaction: its records, the files, the signing requests, then
 * every engine row naming it, what the runs of other automations read of it,
 * and the browser sessions the desktop app keeps
 * on disk for it. The last transaction, under the lock every change
 * of its people takes, removes who belonged to it and the organisation itself,
 * and only there is it said to be erased, with its line in the audit log: an
 * erasure that stops halfway, whose store keeps a file, or that finds one still
 * being stored or replaced, leaves it closed, and running it again finishes it.
 */

import { and, eq, isNull } from 'drizzle-orm'
import { parseDataDir } from '@/domain/models/process-env/data-dir'
import { appendAuditEntryOrFail } from '@/infrastructure/audit-log/drizzle-store'
import {
  invitations as invitationsPg,
  teamMembers as teamMembersPg,
  teams as teamsPg,
} from '@/infrastructure/auth/better-auth/schema'
import { removeWebkitSessionsOf } from '@/infrastructure/browser/webkit-session-store'
import { announceErasedTableNames } from '../account-purge-generations'
import {
  authMembersTable,
  authOrganizationsTable,
  organizationClosuresTable,
  resolveDialectSchema,
} from '../drizzle/dialect-schema'
import {
  invitations as invitationsSqlite,
  teamMembers as teamMembersSqlite,
  teams as teamsSqlite,
} from '../drizzle/schema-sqlite/auth-tables'
import { endAccessTo } from './organization-access-end'
import { eraseFilesOf, eraseSignaturesOf } from './organization-erasure-files'
import { emptyLinksTo, eraseRecordsOf, requiredLinksTo } from './organization-erasure-records'
import { asErasure, eraseRowsNaming } from './organization-erasure-rows'
import { forgetRunsThatRead } from './organization-erasure-runs'
import { runsBeingWrittenEnded } from './organization-erasure-wait'
import { filesLeftOf, retryOwedFilesOf, storesOutOfReachOf } from './organization-file-stores'
import { markErasing } from './organization-hold'
import { holdOrganizationPeople } from './organization-people-lock'
import type { PortableTx } from '../drizzle/db'
import type { DatabaseService } from '../drizzle/layer'
import type { OrganizationErased } from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'
import type { App } from '@/domain/models/app'

/** Which one, when its erasure begins, and the line it writes. */
interface Erasure {
  readonly organizationId: string
  readonly at: Date
  readonly line: Readonly<AuditLogEntry>
}

/** Delete who belonged to it and the organisation itself. */
const removeIdentity = async (tx: Readonly<PortableTx>, organizationId: string): Promise<void> => {
  const invitations = resolveDialectSchema(invitationsPg, invitationsSqlite)
  await tx.delete(invitations).where(eq(invitations.organizationId, organizationId))
  const teams = resolveDialectSchema(teamsPg, teamsSqlite)
  const teamMembers = resolveDialectSchema(teamMembersPg, teamMembersSqlite)
  const held = await tx
    .select({ id: teams.id })
    .from(teams)
    .where(eq(teams.organizationId, organizationId))
  for (const { id } of held) {
    await tx.delete(teamMembers).where(eq(teamMembers.teamId, id))
  }
  await tx.delete(teams).where(eq(teams.organizationId, organizationId))
  const members = authMembersTable()
  await tx.delete(members).where(eq(members.organizationId, organizationId))
  const organizations = authOrganizationsTable()
  await tx.delete(organizations).where(eq(organizations.id, organizationId))
}

/** The last word: nobody belongs to it, it is erased, and the line of it is written. */
const markErased = (
  database: DatabaseService,
  { organizationId, line }: Erasure
): Promise<boolean> =>
  asErasure(database, async ({ tx, dialect }) => {
    await holdOrganizationPeople(dialect, tx, organizationId)
    await endAccessTo(tx, organizationId)
    await removeIdentity(tx, organizationId)
    const closures = organizationClosuresTable()
    const marked = await tx
      .update(closures)
      // Its end, not its beginning: a run that began before it may hold what went (`everyOrganizationSince`).
      .set({ erasedAt: new Date() })
      .where(and(eq(closures.organizationId, organizationId), isNull(closures.erasedAt)))
      .returning({ id: closures.organizationId })
    // Another erasure that ended meanwhile wrote its own.
    if (marked.length > 0) await appendAuditEntryOrFail({ tx, dialect }, line)
    return marked.length > 0
  })

/**
 * Erase everything of `organizationId`, which the caller has checked is closed.
 * Nothing goes while a file of it, or a replacement of one, is in a store out of reach, or a record of
 * another organisation must link to one of its own; and it is not erased while
 * a store still keeps a file of it, or a server is still storing or replacing one.
 */
export const eraseOrganizationData = async (
  database: DatabaseService,
  app: App,
  erasure: Erasure
): Promise<OrganizationErased> => {
  const { organizationId } = erasure
  const stores = await storesOutOfReachOf(database, organizationId, { replacements: true })
  if (stores.length > 0) return { kind: 'out-of-reach', stores }
  const links = await requiredLinksTo(database, app, organizationId)
  if (links.length > 0) return { kind: 'held', links }
  // From here on nothing more is filed in it: what was on its way is in, the rest is refused.
  await markErasing(database, organizationId, erasure.at)
  await runsBeingWrittenEnded(database)
  await retryOwedFilesOf(database, organizationId)
  await emptyLinksTo(database, app, organizationId)
  // The signing requests before the records they were raised on, the files
  // after them: which files stay is read from the kept records.
  await eraseSignaturesOf(database, organizationId)
  const tables = await eraseRecordsOf(database, app, organizationId)
  const arriving = await eraseFilesOf(database, app, organizationId)
  await eraseRowsNaming(database, organizationId)
  await forgetRunsThatRead(database, app, organizationId)
  removeWebkitSessionsOf(parseDataDir(process.env), organizationId)
  announceErasedTableNames(app.name, tables)
  const files = await filesLeftOf(database, organizationId, arriving)
  if (files > 0) return { kind: 'unfinished', files }
  return { kind: 'erased', first: await markErased(database, erasure) }
}
