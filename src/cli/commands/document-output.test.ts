/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, writeFileSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { resolveDocumentFormat, writeDocument, writeStdout } from './document-output'
import type { StdoutSink } from './document-output'

// The refusal path exits the process, so it is pinned end to end by the specs
// of each verb: `specs/cli/docs-command.spec.ts`, `specs/cli/design-system.spec.ts`
// and `specs/cli/commands/changelog.spec.ts`.
describe('resolveDocumentFormat', () => {
  test('defaults to markdown when --format is absent', () => {
    expect(resolveDocumentFormat(undefined, ['json'], 'markdown.')).toBe('md')
  })

  test('accepts markdown under both spellings, case- and space-insensitively', () => {
    expect(resolveDocumentFormat('md', ['json'], 'markdown.')).toBe('md')
    expect(resolveDocumentFormat(' Markdown ', ['json'], 'markdown.')).toBe('md')
  })

  test('accepts each format the verb declares besides markdown', () => {
    expect(resolveDocumentFormat('JSON', ['json', 'llms'], 'markdown.')).toBe('json')
    expect(resolveDocumentFormat('llms', ['json', 'llms'], 'markdown.')).toBe('llms')
  })
})

describe('writeDocument', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-document-output-'))
  afterAll(() => rm(dir, { recursive: true, force: true }))

  test('writes to --output, creating the parent directories', async () => {
    const target = join(dir, 'nested', 'deeper', 'NOTES.md')
    await writeDocument('# Notes\n', target, 'Release notes')
    expect(await readFile(target, 'utf8')).toBe('# Notes\n')
  })

  test('a failing --output write still rejects, loudly', async () => {
    const blocker = join(dir, 'a-file')
    writeFileSync(blocker, '')
    await expect(writeDocument('# Notes\n', join(blocker, 'NOTES.md'), 'Notes')).rejects.toThrow()
  })
})

/** A stdout stand-in whose write answers with `error`, recording its listeners. */
const fakeSink = (error: Error | undefined) => {
  const listeners = new Set<(error: Error) => void>()
  const written: string[] = []
  const sink: StdoutSink = {
    write: (chunk, callback) => {
      written.push(chunk)
      callback(error)
      return true
    },
    on: (_event, listener) => listeners.add(listener),
    off: (_event, listener) => listeners.delete(listener),
  }
  return { sink, listeners, written }
}

const errnoError = (code: string): Error =>
  Object.assign(new Error(`${code}: write failed`), { code })

describe('writeStdout', () => {
  test('resolves once the stream has taken the content, and detaches its listener', async () => {
    const { sink, listeners, written } = fakeSink(undefined)
    await writeStdout('# Notes\n', sink)
    expect(written).toEqual(['# Notes\n'])
    expect(listeners.size).toBe(0)
  })

  test('treats EPIPE (the reader closed the pipe) as a normal end', async () => {
    const { sink, listeners } = fakeSink(errnoError('EPIPE'))
    await expect(writeStdout('# Notes\n', sink)).resolves.toBeUndefined()
    // The stream emits `error` after the callback; a listener must catch it,
    // or it becomes an uncaught exception and a stack trace.
    expect(listeners.size).toBe(1)
    expect(() => [...listeners].forEach((listener) => listener(errnoError('EPIPE')))).not.toThrow()
  })

  test('rejects any other write error', async () => {
    const { sink, listeners } = fakeSink(errnoError('EIO'))
    await expect(writeStdout('# Notes\n', sink)).rejects.toThrow('EIO')
    expect(listeners.size).toBe(0)
  })
})
