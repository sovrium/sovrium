/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterEach, describe, expect, test } from 'bun:test'
import { openSqliteReader, sqliteSidecarsPresent } from './sqlite-reader'

const dirs: string[] = []

/** A WAL database holding one row, closed cleanly so its sidecars are gone. */
const closedWalDatabase = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-sqlite-reader-'))
  dirs.splice(0, 0, dir)
  const path = join(dir, 'app.db')
  const db = new Database(path, { create: true })
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)')
  db.exec("INSERT INTO notes (body) VALUES ('kept')")
  db.close()
  // Some builds keep the sidecars after a close (persistent WAL); others delete
  // them. Remove them, as the second kind does.
  rmSync(`${path}-wal`, { force: true })
  rmSync(`${path}-shm`, { force: true })
  expect(sqliteSidecarsPresent(path)).toBe(false)
  return path
}

afterEach(() => {
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
})

describe('sqliteSidecarsPresent', () => {
  test('needs both the -wal and the -shm file', () => {
    const present = new Set(['/d/app.db-wal'])
    expect(sqliteSidecarsPresent('/d/app.db', (file) => present.has(file))).toBe(false)
    present.add('/d/app.db-shm')
    expect(sqliteSidecarsPresent('/d/app.db', (file) => present.has(file))).toBe(true)
  })
})

describe('openSqliteReader', () => {
  test('reads a WAL database whose sidecars a clean close removed', () => {
    const path = closedWalDatabase()
    const client = openSqliteReader(path)
    try {
      expect(client.query('SELECT body FROM notes').all()).toEqual([{ body: 'kept' }])
    } finally {
      client.close()
    }
  })

  test('refuses every write', () => {
    const path = closedWalDatabase()
    const client = openSqliteReader(path)
    try {
      expect(() => client.exec("INSERT INTO notes (body) VALUES ('new')")).toThrow()
    } finally {
      client.close()
    }
  })

  test('never creates a database that does not exist', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-sqlite-reader-'))
    dirs.splice(0, 0, dir)
    const path = join(dir, 'absent.db')
    expect(() => openSqliteReader(path)).toThrow()
    expect(existsSync(path)).toBe(false)
  })
})
