/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  ensurePrivateDirectory,
  openPrivateSqlite,
  restrictSqliteFiles,
  tightenOwnedDataDirectory,
} from './private-modes'

const modeOf = (path: string): number => statSync(path).mode & 0o777

const posix = process.platform !== 'win32'

describe.if(posix)('private modes', () => {
  let root = ''

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'sovrium-private-modes-'))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  test('a directory this call creates is 0700, its missing parents too', () => {
    const leaf = join(root, 'data', '.sovrium')
    ensurePrivateDirectory(leaf)
    expect(modeOf(leaf)).toBe(0o700)
    expect(modeOf(join(root, 'data'))).toBe(0o700)
  })

  test('a directory that already existed keeps its mode', () => {
    const shared = join(root, 'shared')
    mkdirSync(shared)
    chmodSync(shared, 0o755)
    ensurePrivateDirectory(shared)
    expect(modeOf(shared)).toBe(0o755)
  })

  test('the database and the journal SQLite creates after it are 0600', () => {
    const path = join(root, 'database.db')
    const db = new Database(path, { create: true })
    restrictSqliteFiles(path)
    db.run('PRAGMA journal_mode = WAL')
    db.run('CREATE TABLE notes (id INTEGER PRIMARY KEY)')
    db.run('INSERT INTO notes DEFAULT VALUES')
    try {
      expect(modeOf(path)).toBe(0o600)
      expect(modeOf(`${path}-wal`)).toBe(0o600)
      expect(modeOf(`${path}-shm`)).toBe(0o600)
    } finally {
      db.close()
    }
  })

  test('a journal left readable by an earlier run is made private', () => {
    const path = join(root, 'database.db')
    const db = new Database(path, { create: true })
    db.run('PRAGMA journal_mode = WAL')
    db.run('CREATE TABLE notes (id INTEGER PRIMARY KEY)')
    chmodSync(path, 0o644)
    chmodSync(`${path}-wal`, 0o644)
    try {
      restrictSqliteFiles(path)
      expect(modeOf(path)).toBe(0o600)
      expect(modeOf(`${path}-wal`)).toBe(0o600)
    } finally {
      db.close()
    }
  })

  test('first boot: the key creates the data directory 0700, the database keeps it', () => {
    const dataDir = join(root, 'project', '.sovrium')
    ensurePrivateDirectory(dataDir)
    writeFileSync(join(dataDir, 'encryption-key'), 'k\n', { mode: 0o600 })
    expect(modeOf(dataDir)).toBe(0o700)
    const path = join(dataDir, 'database.db')
    const db = openPrivateSqlite(path, () => new Database(path, { create: true }))
    try {
      expect(modeOf(dataDir)).toBe(0o700)
      expect(modeOf(path)).toBe(0o600)
    } finally {
      db.close()
    }
  })

  test('a data directory an earlier version left 0755 is tightened when it holds the key', () => {
    const dataDir = join(root, '.sovrium')
    mkdirSync(dataDir)
    chmodSync(dataDir, 0o755)
    writeFileSync(join(dataDir, 'encryption-key'), 'k\n')
    expect(tightenOwnedDataDirectory(dataDir, root)).toBe(true)
    expect(modeOf(dataDir)).toBe(0o700)
  })

  test('a data directory holding the database is tightened too', () => {
    const dataDir = join(root, '.sovrium')
    mkdirSync(dataDir)
    chmodSync(dataDir, 0o755)
    writeFileSync(join(dataDir, 'database.db'), '')
    expect(tightenOwnedDataDirectory(dataDir, root)).toBe(true)
    expect(modeOf(dataDir)).toBe(0o700)
  })

  test('a directory holding neither the database nor the key keeps its mode', () => {
    const chosen = join(root, 'shared')
    mkdirSync(chosen)
    chmodSync(chosen, 0o755)
    writeFileSync(join(chosen, 'notes.txt'), '')
    expect(tightenOwnedDataDirectory(chosen, root)).toBe(false)
    expect(modeOf(chosen)).toBe(0o755)
  })

  test('the working directory is never tightened, even holding the database', () => {
    chmodSync(root, 0o755)
    writeFileSync(join(root, 'database.db'), '')
    expect(tightenOwnedDataDirectory(root, root)).toBe(false)
    expect(modeOf(root)).toBe(0o755)
  })
})
