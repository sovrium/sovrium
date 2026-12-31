/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a backup and a restore say when the PostgreSQL programs cannot do their
 * work: the machine has none they may start, or the address of the database cannot
 * be given to them.
 */

import { Effect } from 'effect'
import { BackupWorkspace } from '@/application/ports/services/backup-workspace'

/** The programs of PostgreSQL cannot be given `databaseUrl`: why, and the way out. */
export const unusablePostgresAddress = Effect.fn('server.check-postgres-address')(function* (
  command: 'backup' | 'restore',
  databaseUrl: string
) {
  const workspace = yield* BackupWorkspace
  const problem = yield* workspace.postgresAddressProblem(databaseUrl)
  if (problem === undefined) return undefined
  const cannot = 'The PostgreSQL programs cannot open the address in DATABASE_URL:'
  const again = `then run 'sovrium ${command}' again.`
  return problem.kind === 'socket-name'
    ? {
        reason: `${cannot} its socket file ${problem.file} is not named .s.PGSQL.<port>`,
        guidance: `Name the server by its host and port, or by the folder of a socket with that name, ${again}`,
      }
    : {
        reason: `${cannot} it holds sslpassword, which Sovrium gives to no other program`,
        guidance: `Use a key file with no passphrase, readable by you alone, ${again}`,
      }
})

/** Each command's program, and what it cannot do without it. */
const TOOLS = {
  backup: { tool: 'pg_dump', so: 'so the database cannot be dumped' },
  restore: { tool: 'psql', so: 'so the dump cannot be replayed' },
} as const

/** Why `command` cannot work, and the way out; `undefined` when its program is there. */
export const missingPostgresTool = Effect.fn('server.find-postgres-tool')(function* (
  command: keyof typeof TOOLS
) {
  const { tool, so } = TOOLS[command]
  const workspace = yield* BackupWorkspace
  const found = yield* workspace.findProgram(tool)
  const again = `then run 'sovrium ${command}' again.`
  switch (found) {
    case 'found':
      return undefined
    case 'only-in-project':
      return {
        reason: `${tool} was found only in the project folder, in the folder this command runs in or through a relative entry of PATH, where no program is started from, ${so}`,
        guidance: `Install the PostgreSQL client tools in a folder outside the project, or keep the project in a folder of its own, ${again}`,
      }
    case 'missing':
      return {
        reason: `The PostgreSQL client tool ${tool} is not on PATH, ${so}`,
        guidance: `Install the PostgreSQL client tools (pg_dump and psql), ${again}`,
      }
  }
})
