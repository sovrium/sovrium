/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { isInsideFolder, leadsInsideFolder, openTranscript, redact } from './assist-transcript'

const KEY = 'sk-proj-EXAMPLE-NOT-A-REAL-KEY'

const dirs: string[] = []
const scratch = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-assist-transcript-'))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })))
})

describe('isInsideFolder', () => {
  test('the folder itself and anything under it are inside', () => {
    expect(isInsideFolder('/a/b', '/a/b')).toBe(true)
    expect(isInsideFolder('/a/b/c/d', '/a/b')).toBe(true)
  })

  test('a sibling and a parent are outside, even one sharing a prefix', () => {
    expect(isInsideFolder('/a/bc', '/a/b')).toBe(false)
    expect(isInsideFolder('/a', '/a/b')).toBe(false)
  })
})

describe('openTranscript', () => {
  test('writes every text redacted', async () => {
    const dir = await scratch()
    const transcript = await openTranscript(dir, Date.now())
    await transcript.append({ type: 'message', turnId: 't', text: `my key is ${KEY}` })
    const written = await readFile(join(dir, 'transcript.jsonl'), 'utf-8')
    expect(written).not.toContain(KEY)
    expect(redact(`key ${KEY}`)).not.toContain(KEY)
  })

  test('drops lines older than 90 days when it opens', async () => {
    const dir = await scratch()
    const old = new Date(Date.now() - 91 * 24 * 60 * 60 * 1000).toISOString()
    const recent = new Date().toISOString()
    await writeFile(
      join(dir, 'transcript.jsonl'),
      `${JSON.stringify({ at: old, type: 'message', text: 'old' })}\n${JSON.stringify({ at: recent, type: 'message', text: 'recent' })}\n`,
      'utf-8'
    )
    await openTranscript(dir, Date.now())
    const kept = await readFile(join(dir, 'transcript.jsonl'), 'utf-8')
    expect(kept).toContain('recent')
    expect(kept).not.toContain('"old"')
  })

  test('lists a request left mid-way once, then never again', async () => {
    const dir = await scratch()
    const first = await openTranscript(dir, Date.now())
    await first.append({ type: 'interrupted', turnId: 't1', done: ['A'], notDone: ['B'] })
    const second = await openTranscript(dir, Date.now())
    expect(await second.takeInterrupted()).toEqual([{ turnId: 't1', done: ['A'], notDone: ['B'] }])
    expect(await second.takeInterrupted()).toEqual([])
  })
})

describe('leadsInsideFolder', () => {
  test('a link outside the folder that leads inside it is inside', async () => {
    const root = await scratch()
    const app = join(root, 'app')
    await mkdir(join(app, 'conversations'), { recursive: true })
    await symlink(join(app, 'conversations'), join(root, 'linked'))
    expect(await leadsInsideFolder(join(root, 'linked'), app)).toBe(true)
    expect(await leadsInsideFolder(join(root, 'linked', 'not-yet'), app)).toBe(true)
    expect(await leadsInsideFolder(join(root, 'elsewhere'), app)).toBe(false)
  })
})

describe("the transcript is the person's alone", () => {
  test('the folder becomes 0700 and the file 0600, whatever they were made with', async () => {
    const dir = join(await scratch(), 'apps', 'atelier')
    await mkdir(dir, { recursive: true })
    await chmod(dir, 0o755)
    const transcript = await openTranscript(dir, Date.now())
    await transcript.append({ type: 'message', text: 'Hello' })
    expect((await stat(dir)).mode & 0o777).toBe(0o700)
    expect((await stat(join(dir, 'transcript.jsonl'))).mode & 0o777).toBe(0o600)
  })
})
