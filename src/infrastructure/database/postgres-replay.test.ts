/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { BackupWorkspace } from '@/application/ports/services/backup-workspace'
import { backupWorkspaceFor } from '@/infrastructure/filesystem/backup-workspace-live'
import { isLeftAsItWas, startReplay } from './postgres-replay'

const PROJECT = '/srv/atelier'

/** Nothing listens there: the database never says how a transaction ended. */
const ADDRESS = 'POSTGRES://atelier:hunter2SECRET@127.0.0.1:1/atelier'

describe('a client tool that fails, the database out of reach', () => {
  let tools: string
  const path = process.env['PATH']

  beforeAll(async () => {
    tools = await mkdtemp(join(tmpdir(), 'sovrium-replay-'))
    process.env['PATH'] = `${tools}:${path}`
  })

  afterAll(async () => {
    process.env['PATH'] = path
    await rm(tools, { recursive: true, force: true })
  })

  const toolSays = (name: string, script: string) =>
    writeFile(join(tools, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 })

  const replayed = async (
    script: string,
    { dump = 'SELECT 1;', databaseUrl = ADDRESS }: { dump?: string; databaseUrl?: string } = {}
  ) => {
    await toolSays('psql', script)
    const database = { databaseUrl, project: PROJECT }
    return startReplay(database, new TextEncoder().encode(dump), false).ended
  }

  test('left the database as it was when it never named its transaction', async () => {
    expect(await replayed('echo "no server" >&2; exit 2')).toMatchObject({
      kind: 'stopped',
      leftAsItWas: true,
    })
  })

  test('is never said to have left it as it was without the word of the database', async () => {
    const named = 'echo "sovrium-replay 742"'
    for (const script of [`${named}; exit 3`, `${named}; echo COMMIT; exit 3`, 'echo x; exit 3']) {
      expect(await replayed(script)).toMatchObject({ kind: 'stopped', leftAsItWas: false })
    }
  })

  test('refuses a dump larger than a pipe holds early, on what the program itself said', async () => {
    const dump = "INSERT INTO clients VALUES ('Boulangerie Marceau');\n".repeat(100_000)
    expect(dump.length).toBeGreaterThan(4 * 1024 * 1024)
    const end = await replayed('echo "FATAL: too many connections" >&2; exit 2', { dump })
    expect(end).toMatchObject({ kind: 'stopped', leftAsItWas: true })
    expect(end.kind === 'stopped' ? String(end.cause) : '').toBe(
      'Error: psql exited with code 2: FATAL: too many connections'
    )
  })

  test('is given the password by its environment, never by its arguments', async () => {
    const end = await replayed('echo "arguments: $*" >&2; echo "given: $PGPASSWORD" >&2; exit 2')
    const said = end.kind === 'stopped' ? String(end.cause) : ''
    expect(said).toContain('--dbname=postgres://atelier@127.0.0.1:1/atelier')
    expect(said).toContain('given: ***')
    expect(said).not.toContain('hunter2')
  })

  test('says nothing of a password the environment completed the address with', async () => {
    process.env['PGPASSWORD'] = 'fromTheEnvironment42'
    try {
      const end = await replayed(
        'echo "arguments: $*" >&2; echo "given: $PGPASSWORD" >&2; exit 2',
        {
          databaseUrl: 'postgres://atelier@127.0.0.1:1/atelier',
        }
      )
      const said = end.kind === 'stopped' ? String(end.cause) : ''
      expect(said).toContain('--dbname=postgres://atelier@127.0.0.1:1/atelier')
      expect(said).toContain('given: ***')
      expect(said).not.toContain('fromTheEnvironment42')
    } finally {
      delete process.env['PGPASSWORD']
    }
  })

  test('the same holds for the dump a backup asks for', async () => {
    await toolSays('pg_dump', 'echo "cannot use $*" >&2; echo "given: $PGPASSWORD" >&2; exit 1')
    const dump = Effect.flatMap(BackupWorkspace, (workspace) =>
      Effect.flip(workspace.dumpPostgresToFile(ADDRESS, join(tools, 'dump.sql')))
    )
    const { cause } = await Effect.runPromise(
      dump.pipe(Effect.provide(backupWorkspaceFor(PROJECT)))
    )
    expect(String(cause)).toContain('--dbname=postgres://atelier@127.0.0.1:1/atelier')
    expect(String(cause)).toContain('given: ***')
    expect(String(cause)).not.toContain('hunter2')
  })
})

/** The answer after `output`, on a database that did undo the transaction, or did not. */
const said = (output: string, isUndone = true) =>
  isLeftAsItWas(ADDRESS, output, '1', () => Promise.resolve(isUndone))

describe('isLeftAsItWas', () => {
  test('when nothing was printed, or the database undid the one transaction', async () => {
    expect(await said('', false)).toBe(true)
    expect(await said('sovrium-replay 742\nCREATE TABLE\n')).toBe(true)
  })

  test.each([
    ['the database did not undo it', 'sovrium-replay 742\nCREATE TABLE\n', false],
    ['something was printed before its number', 'CREATE TABLE\n', true],
    ['the dump kept a part', 'sovrium-replay 742\nCOMMIT\nCREATE TABLE\n', true],
    ['the dump undid a part', 'sovrium-replay 742\nROLLBACK\n', true],
    ['the dump put a part aside', 'sovrium-replay 742\nPREPARE TRANSACTION\n', true],
    ['the dump printed on the same line', 'sovrium-replay 742\n a clientCOMMIT\n', true],
    ['more was printed after it on the line', 'sovrium-replay 742\nCOMMIT 1\n', true],
  ])('never when %s', async (_, output, isUndone) => {
    expect(await said(output, isUndone)).toBe(false)
  })
})
