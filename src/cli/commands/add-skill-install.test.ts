/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  downloadArchive,
  nodeSkillFileSystem,
  planSkillFiles,
  writeSkillFiles,
  type PlannedFile,
  type SkillFileSystem,
} from './add-skill-install'
import type { FetchLike } from '@/infrastructure/egress/with-fetch-timeout'

interface Entry {
  readonly name: string
  readonly content?: string
  /** The POSIX mode a Unix zip tool records; regular file 0o100644 when absent. */
  readonly mode?: number
}

/** A stored (uncompressed) zip whose entries carry Unix modes, as `zip` on macOS writes them. */
const buildZip = (entries: readonly Entry[]): Uint8Array<ArrayBuffer> => {
  const parts = entries.map((entry) => {
    const name = Buffer.from(entry.name)
    const data = Buffer.from(entry.content ?? '')
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04_03_4b_50, 0)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    return { entry, name, data, local: Buffer.concat([local, name, data]) }
  })
  const offsets = parts.map((_, index) =>
    parts.slice(0, index).reduce((sum, part) => sum + part.local.length, 0)
  )
  const central = Buffer.concat(
    parts.map((part, index) => {
      const record = Buffer.alloc(46)
      record.writeUInt32LE(0x02_01_4b_50, 0)
      record.writeUInt8(3, 5)
      record.writeUInt32LE(part.data.length, 20)
      record.writeUInt32LE(part.data.length, 24)
      record.writeUInt16LE(part.name.length, 28)
      record.writeUInt32LE(((part.entry.mode ?? 0o10_0644) << 16) >>> 0, 38)
      record.writeUInt32LE(offsets[index] ?? 0, 42)
      return Buffer.concat([record, part.name])
    })
  )
  const body = Buffer.concat(parts.map((part) => part.local))
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06_05_4b_50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(central.length, 12)
  end.writeUInt32LE(body.length, 16)
  return Uint8Array.from(Buffer.concat([body, central, end]))
}

const SOURCES = { '.agents/skills': 'pkg/skill', '.claude/skills': 'pkg/skill' } as const

const ARCHIVE = buildZip([
  { name: 'pkg/', mode: 0o04_0755 },
  { name: 'pkg/README.md', content: 'not the skill' },
  { name: 'pkg/skill/SKILL.md', content: '---\nname: demo\n---\n' },
  { name: 'pkg/skill/reference/one.md', content: 'one' },
  { name: 'pkg/skill/scripts/run', content: '#!/bin/sh\n', mode: 0o10_0755 },
])

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

const servedBy =
  (respond: () => Promise<Response>): FetchLike =>
  async () =>
    respond()

let project = ''
beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'sovrium-add-skill-'))
})
afterEach(async () => {
  await rm(project, { recursive: true, force: true })
})

/** Every path under the project, relative and sorted. */
const tree = (root: string): readonly string[] => {
  const walk = (dir: string): readonly string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name)
      return entry.isDirectory() && !entry.isSymbolicLink()
        ? [`${relative(root, path)}/`, ...walk(path)]
        : [relative(root, path)]
    })
  return walk(root).toSorted()
}

const planned = (): readonly PlannedFile[] => {
  const plan = planSkillFiles(ARCHIVE, { sources: SOURCES })
  if (plan.kind !== 'planned') throw new Error(plan.reason)
  return plan.files
}

describe('downloading the pinned archive', () => {
  test('returns the bytes when their sha256 is the pinned one', async () => {
    const outcome = await downloadArchive(
      { url: 'https://example.test/a.zip', sha256: sha256(ARCHIVE) },
      servedBy(async () => new Response(ARCHIVE))
    )
    expect(outcome.kind).toBe('downloaded')
  })

  test('refuses bytes whose sha256 differs, naming the one it got', async () => {
    const outcome = await downloadArchive(
      { url: 'https://example.test/a.zip', sha256: '0'.repeat(64) },
      servedBy(async () => new Response(ARCHIVE))
    )
    expect(outcome).toEqual({ kind: 'checksum-mismatch', actual: sha256(ARCHIVE) })
  })

  test('reports no network as unreachable, and an error status as refused', async () => {
    const offline = await downloadArchive(
      { url: 'https://example.test/a.zip', sha256: sha256(ARCHIVE) },
      servedBy(async () => {
        throw new TypeError('Unable to connect')
      })
    )
    expect(offline).toEqual({ kind: 'unreachable', detail: 'Unable to connect' })
    const missing = await downloadArchive(
      { url: 'https://example.test/a.zip', sha256: sha256(ARCHIVE) },
      servedBy(async () => new Response('gone', { status: 404 }))
    )
    expect(missing).toEqual({ kind: 'refused', status: 404 })
  })
})

describe('planning the files', () => {
  test('takes only the source folder, for both destinations, keeping a program executable', () => {
    const files = planned()
    expect(
      files.map((file) => `${file.destination}:${file.relative}:${file.mode.toString(8)}`)
    ).toEqual([
      '.agents/skills:SKILL.md:644',
      '.agents/skills:reference/one.md:644',
      '.agents/skills:scripts/run:755',
      '.claude/skills:SKILL.md:644',
      '.claude/skills:reference/one.md:644',
      '.claude/skills:scripts/run:755',
    ])
  })

  test('takes only the listed files when the row lists them, and refuses a missing one', () => {
    const plan = planSkillFiles(ARCHIVE, { sources: SOURCES, files: ['SKILL.md'] })
    expect(plan.kind === 'planned' && plan.files.map((file) => file.relative)).toEqual([
      'SKILL.md',
      'SKILL.md',
    ])
    expect(planSkillFiles(ARCHIVE, { sources: SOURCES, files: ['NOPE.md'] }).kind).toBe(
      'bad-archive'
    )
  })

  test('refuses a link, a path leaving the folder, a missing folder and a file that is no zip', () => {
    const link = buildZip([{ name: 'pkg/skill/evil', content: '/etc/passwd', mode: 0o12_0777 }])
    expect(planSkillFiles(link, { sources: SOURCES }).kind).toBe('bad-archive')
    const escape = buildZip([{ name: 'pkg/skill/../../evil', content: 'x' }])
    expect(planSkillFiles(escape, { sources: SOURCES }).kind).toBe('bad-archive')
    expect(
      planSkillFiles(ARCHIVE, { sources: { ...SOURCES, '.claude/skills': 'nope' } }).kind
    ).toBe('bad-archive')
    expect(planSkillFiles(new Uint8Array([1, 2, 3]), { sources: SOURCES }).kind).toBe('bad-archive')
  })
})

describe('writing the files', () => {
  test('writes both folders, then says already there and writes nothing more', async () => {
    const first = await writeSkillFiles(project, 'demo', planned())
    expect(first.kind).toBe('installed')
    expect(statSync(join(project, '.claude/skills/demo/scripts/run')).mode & 0o777).toBe(0o755)
    const before = tree(project)
    expect(await writeSkillFiles(project, 'demo', planned())).toEqual({ kind: 'already-there' })
    expect(tree(project)).toEqual(before)
  })

  test('keeps a file the person changed, writing none of the others', async () => {
    await mkdir(join(project, '.claude/skills/demo'), { recursive: true })
    await writeFile(join(project, '.claude/skills/demo/SKILL.md'), 'my own')
    const outcome = await writeSkillFiles(project, 'demo', planned())
    expect(outcome).toEqual({ kind: 'kept', paths: ['.claude/skills/demo/SKILL.md'] })
    expect(existsSync(join(project, '.agents'))).toBe(false)
    expect(tree(project)).toEqual([
      '.claude/',
      '.claude/skills/',
      '.claude/skills/demo/',
      '.claude/skills/demo/SKILL.md',
    ])
  })

  test('follows no link out of the project', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'sovrium-add-outside-'))
    try {
      await mkdir(join(project, '.claude'))
      await symlink(outside, join(project, '.claude/skills'))
      const outcome = await writeSkillFiles(project, 'demo', planned())
      expect(outcome).toEqual({ kind: 'unsafe-path', path: '.claude/skills' })
      expect(readdirSync(outside)).toEqual([])
      expect(existsSync(join(project, '.agents'))).toBe(false)
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  test('removes every file and folder it created when a write fails part-way', async () => {
    const calls = { files: 0 }
    const failingThird: SkillFileSystem = {
      ...nodeSkillFileSystem,
      createFile: async (path, bytes, mode) => {
        calls.files += 1
        if (calls.files === 3) throw new Error('disk full')
        return nodeSkillFileSystem.createFile(path, bytes, mode)
      },
    }
    const outcome = await writeSkillFiles(project, 'demo', planned(), failingThird)
    expect(outcome.kind).toBe('failed')
    expect(calls.files).toBe(3)
    expect(tree(project)).toEqual([])
  })

  test('leaves folders the person already had when it undoes a failed run', async () => {
    await mkdir(join(project, '.claude/skills/other'), { recursive: true })
    const failingFirst: SkillFileSystem = {
      ...nodeSkillFileSystem,
      createFile: async () => {
        throw new Error('read-only')
      },
    }
    expect((await writeSkillFiles(project, 'demo', planned(), failingFirst)).kind).toBe('failed')
    expect(tree(project)).toEqual(['.claude/', '.claude/skills/', '.claude/skills/other/'])
  })
})
