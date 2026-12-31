/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  ITEMS,
  SHADCN_REGISTRY_DIR,
  buildManifest,
  freshnessReport,
  liveUrlOf,
  pinnedUrl,
  unlistedRows,
  type Manifest,
} from './pull-shadcn-registry'

const ROOT = join(import.meta.dir, '..', '..')
const digest = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

const manifestOf = (...files: Manifest['files']): Manifest => ({
  shadcn: '0.0.0',
  pulledOn: '2026-01-01',
  files,
})

describe('the pull covers every pinned file', () => {
  test('the committed manifest names no file the pull would drop', () => {
    const committed = JSON.parse(
      readFileSync(join(ROOT, SHADCN_REGISTRY_DIR, 'manifest.json'), 'utf8')
    ) as Manifest
    expect(unlistedRows(committed)).toEqual([])
  })

  test('Typeset is pulled from the upstream commit it is pinned to, never the live site', () => {
    const typeset = ITEMS.find((item) => item.file === 'typeset.css')
    expect(typeset?.kind).toBe('commit')
    if (typeset?.kind !== 'commit') return
    expect(pinnedUrl(typeset, '9.9.9')).toBe(
      `https://raw.githubusercontent.com/shadcn-ui/ui/${typeset.commit}/apps/v4/app/(app)/(typeset)/typeset.css`
    )
  })

  test('the committed manifest pins Typeset to the commit the pull fetches', () => {
    const committed = JSON.parse(
      readFileSync(join(ROOT, SHADCN_REGISTRY_DIR, 'manifest.json'), 'utf8')
    ) as Manifest
    const typeset = ITEMS.find((item) => item.file === 'typeset.css')
    const row = committed.files.find((file) => file.file === 'typeset.css')
    expect(typeset?.kind === 'commit' && row?.source.includes(typeset.commit)).toBe(true)
  })

  test('a tag item is addressed by the release tag of the pinned version', () => {
    const neutral = ITEMS.find((item) => item.file === 'colors/neutral.json')
    expect(neutral?.kind).toBe('tag')
    if (neutral?.kind !== 'tag') return
    expect(pinnedUrl(neutral, '4.21.5')).toBe(
      'https://raw.githubusercontent.com/shadcn-ui/ui/shadcn@4.21.5/apps/v4/public/r/colors/neutral.json'
    )
  })

  test('base-nova and new-york-v4 stay live: upstream commits neither (build outputs)', () => {
    const live = ITEMS.filter((item) => item.kind === 'live').map((item) => item.file)
    expect(live).toEqual([
      'index.json',
      'font-geist.json',
      'registry.json',
      'new-york-v4/registry.json',
    ])
  })

  test('every fetched item has a live URL for the freshness report; the package file has none', () => {
    for (const item of ITEMS) {
      expect(liveUrlOf(item) === undefined).toBe(item.kind === 'package')
    }
  })

  test('a row the script does not know is reported, in manifest order', () => {
    const previous = manifestOf(
      { file: 'b.css', source: 'x', sha256: '0', bytes: 0 },
      { file: 'a.json', source: 'x', sha256: '0', bytes: 0 },
      { file: 'c.css', source: 'x', sha256: '0', bytes: 0 }
    )
    expect(unlistedRows(previous, [{ file: 'a.json' }])).toEqual(['b.css', 'c.css'])
  })

  test('a first pull has nothing to drop', () => {
    expect(unlistedRows(undefined)).toEqual([])
  })
})

describe('freshnessReport', () => {
  const manifest = manifestOf(
    { file: 'a.json', source: 'x', sha256: 'aaa', bytes: 1 },
    { file: 'b.json', source: 'x', sha256: 'bbb', bytes: 1 },
    { file: 'c.json', source: 'x', sha256: 'ccc', bytes: 1 }
  )

  test('classifies each observed file against the pinned hash, in observed order', () => {
    expect(
      freshnessReport(manifest, [
        { file: 'b.json', sha256: 'bbb' },
        { file: 'a.json', sha256: 'zzz' },
        { file: 'c.json', sha256: null },
        { file: 'd.css', sha256: undefined },
        { file: 'e.json', sha256: 'eee' },
      ])
    ).toEqual([
      { file: 'b.json', status: 'current' },
      { file: 'a.json', status: 'moved' },
      { file: 'c.json', status: 'unreachable' },
      { file: 'd.css', status: 'not-served' },
      { file: 'e.json', status: 'unpinned' },
    ])
  })

  test('before a first pull every served file is unpinned', () => {
    expect(freshnessReport(undefined, [{ file: 'a.json', sha256: 'aaa' }])).toEqual([
      { file: 'a.json', status: 'unpinned' },
    ])
  })
})

describe('buildManifest', () => {
  const url = 'https://example.test/typeset.css'
  const text = '.typeset { color: inherit; }\n'
  const pulled = [{ file: 'typeset.css', source: url, text }]
  const annotated = `${url} (upstream commit abc123)`

  test('records the version, the date and each file once, in pull order', () => {
    const manifest = buildManifest({ version: '4.21.4', pulledOn: '2026-10-16', pulled })
    expect(manifest).toEqual({
      shadcn: '4.21.4',
      pulledOn: '2026-10-16',
      files: [{ file: 'typeset.css', source: url, sha256: digest(text), bytes: 29 }],
    })
  })

  test('keeps an annotated source when the bytes did not move', () => {
    const previous = manifestOf({
      file: 'typeset.css',
      source: annotated,
      sha256: digest(text),
      bytes: 29,
    })
    const [row] = buildManifest({ version: '1', pulledOn: 'd', pulled, previous }).files
    expect(row?.source).toBe(annotated)
  })

  test('drops the annotation once the bytes change — it described other bytes', () => {
    const previous = manifestOf({
      file: 'typeset.css',
      source: annotated,
      sha256: 'stale',
      bytes: 1,
    })
    const [row] = buildManifest({ version: '1', pulledOn: 'd', pulled, previous }).files
    expect(row?.source).toBe(url)
  })

  test('never keeps a recorded source from another origin', () => {
    const previous = manifestOf({
      file: 'typeset.css',
      source: 'https://elsewhere.test/typeset.css',
      sha256: digest(text),
      bytes: 29,
    })
    const [row] = buildManifest({ version: '1', pulledOn: 'd', pulled, previous }).files
    expect(row?.source).toBe(url)
  })
})
