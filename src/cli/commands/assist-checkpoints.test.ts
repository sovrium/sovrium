/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { openCheckpointStore } from './assist-checkpoints'

const LINE = 'c1d2e3f4-a5b6-4c7d-8e9f-a0b1c2d3e4f5'
const PHONES = {
  table: 'clients',
  column: 'phone',
  rows: [{ id: 1, value: '01' }],
}

describe('the checkpoints kept beside the conversation', () => {
  test('one is still saved after their folder went away, readable by the person alone', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-assist-checkpoints-'))
    try {
      const now = Date.parse('2026-12-27T10:00:00Z')
      const store = await openCheckpointStore(dir, now)
      await rm(join(dir, 'checkpoints'), { recursive: true })
      const checkpoint = {
        id: 'c1d2e3f4-a5b6-4c7d-8e9f-a0b1c2d3e4f5',
        at: '2026-12-26T10:00:00Z',
        text: 'Add a due date to the invoices',
        configText: 'name: atelier\n',
        counts: { invoices: 2 },
      }
      await store.save(checkpoint)
      const files = { 'app.yaml': 'name: atelier\n', 'config/invoices.yaml': 'id: 1\n' }
      const whole = {
        ...checkpoint,
        id: `${checkpoint.id.slice(0, -1)}6`,
        at: '2026-12-27',
        kind: 'change' as const,
        files,
      }
      await store.save(whole)
      // One older than the conversation is kept is not read again.
      const old = { ...whole, id: `${checkpoint.id.slice(0, -1)}7`, at: '2026-09-01T10:00:00Z' }
      await store.save(old)
      // One an earlier version saved holds the root file alone, and is still read.
      expect(await store.load()).toEqual([checkpoint, whole])
      if (process.platform !== 'win32')
        expect((await stat(join(dir, 'checkpoints'))).mode & 0o777).toBe(0o700)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('the values a change took are kept beside its line, and go with it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-assist-values-'))
    const held = join(dir, 'checkpoints', `${LINE}.values.json`)
    try {
      const store = await openCheckpointStore(dir, Date.parse('2026-12-27T10:00:00Z'))
      expect(await store.values(LINE)).toEqual([])
      const took = [
        {
          table: 'clients',
          column: 'phone',
          what: 'phone of clients',
          count: 1,
          shape: {},
          goes: true,
        },
      ]
      const line = {
        id: LINE,
        at: '2026-12-26T10:00:00Z',
        text: '',
        configText: '',
        counts: {},
        took,
      }
      await store.save(line)
      await store.saveValues(LINE, [PHONES, { ...PHONES, column: 'fax', rows: [] }])
      expect(await store.values(LINE)).toEqual([PHONES])
      expect(await store.load()).toEqual([line])
      if (process.platform !== 'win32') expect((await stat(held)).mode & 0o777).toBe(0o600)

      await store.keepOnly(new Set([LINE]))
      expect(await store.values(LINE)).toEqual([PHONES])
      await store.saveValues(LINE, [])
      expect(await Bun.file(held).exists()).toBe(false)
      await store.saveValues(LINE, [PHONES])
      await store.keepOnly(new Set())
      expect(await Bun.file(held).exists()).toBe(false)
      expect(await store.load()).toEqual([])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('a values file that is not one is read as none', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-assist-values-'))
    try {
      const store = await openCheckpointStore(dir, Date.now())
      await Bun.write(join(dir, 'checkpoints', `${LINE}.values.json`), '[{"table":1}, "x"]')
      expect(await store.values(LINE)).toEqual([])
      expect(await store.values('../elsewhere')).toEqual([])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('one ended while it was being written is still what it was, and leaves no part behind', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-assist-part-'))
    const folder = join(dir, 'checkpoints')
    const line = {
      ...{ id: LINE, at: '2026-12-26T10:00:00Z', text: '', kind: 'change' as const },
      ...{ configText: 'name: atelier\n', counts: {}, unfinished: true as const },
    }
    try {
      const store = await openCheckpointStore(dir, Date.parse('2026-12-27T10:00:00Z'))
      await store.save(line)
      await store.saveValues(LINE, [PHONES])
      await writeFile(join(folder, `${LINE}.json.part`), '{"id":')
      await writeFile(join(folder, `${LINE}.values.json.part`), '[{')
      expect(await store.load()).toEqual([line])
      expect(await store.values(LINE)).toEqual([PHONES])
      await store.keepOnly(new Set([LINE]))
      expect((await readdir(folder)).toSorted()).toEqual([`${LINE}.json`, `${LINE}.values.json`])
      await store.drop(LINE)
      expect(await readdir(folder)).toEqual([])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
