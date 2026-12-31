/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { pageFileWarnings } from './validate-markdown-files'
import type { App } from '@/domain/models/app'

let dir = ''

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-page-file-warnings-')))
  const files = {
    '.env': 'SOVRIUM_DATA_DIR=runtime\n',
    'content/about.md': '# About',
    'content/.draft.md': '# Draft',
    'runtime/letter.md': '# Letter',
    '.widgets/hours.html': '<p>Hours</p>',
  }
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true })
    await writeFile(join(dir, path), text)
  }
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

const warningsOf = (page: Readonly<Record<string, unknown>>) =>
  pageFileWarnings(
    { name: 'workshop', pages: [{ name: 'visit', path: '/visit', ...page }] } as unknown as App,
    dir,
    {}
  )

describe('pageFileWarnings', () => {
  test('names what holds a hidden file or runtime data, for each of the four keys, once', async () => {
    for (const [page, location] of [
      [{ markdown: { file: 'content/.draft.md' } }, '.draft.md'],
      [{ source: { file: 'runtime/letter.md' } }, 'runtime'],
      [{ contentDir: { directory: 'runtime' } }, 'runtime'],
      [{ components: [{ type: 'customHTML', htmlSrc: '.widgets/hours.html' }] }, '.widgets'],
    ] as const) {
      const warnings = await warningsOf(page)
      expect(warnings, location).toHaveLength(1)
      expect(warnings[0]).toContain(`which is inside ${location}.`)
    }
  })

  test('says nothing of an ordinary file, and still tells a missing one', async () => {
    expect(await warningsOf({ markdown: { file: 'content/about.md' } })).toEqual([])
    expect(await warningsOf({ components: [] })).toEqual([])
    const [missing] = await warningsOf({ markdown: { file: 'content/none.md' } })
    expect(missing).toContain('does not exist')
  })
})
