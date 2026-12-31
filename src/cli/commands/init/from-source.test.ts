/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fetchRequestOf } from '@/cli/commands/import/request'
import {
  conflictingFlagOf,
  convertRequestOf,
  resumeCommandsOf,
  snapshotFolderOf,
} from '@/cli/commands/init/from-source'

const airtable = fetchRequestOf('airtable:appX9kQ2vLmN7', {})

describe('snapshotFolderOf', () => {
  test('keeps the snapshot under .sovrium/import/<scheme>', () => {
    expect(snapshotFolderOf(airtable.source)).toBe('.sovrium/import/airtable')
  })
})

describe('resumeCommandsOf', () => {
  test('prints the fetch into the same folder, then the conversion init was about to run', () => {
    expect(resumeCommandsOf(airtable, true)).toEqual([
      'sovrium import fetch airtable:appX9kQ2vLmN7 --out .sovrium/import/airtable',
      'sovrium import .sovrium/import/airtable --write --apply --pages',
    ])
  })

  test('names a variable other than the default again, and never adds --pages for forms', () => {
    const typeform = fetchRequestOf('typeform:abc123', { tokenEnv: 'MY_TYPEFORM' })
    expect(resumeCommandsOf(typeform, false)).toEqual([
      'sovrium import fetch typeform:abc123 --out .sovrium/import/typeform --token-env MY_TYPEFORM',
      'sovrium import .sovrium/import/typeform --write --apply',
    ])
  })

  test('adds the prefix that lets an import stopped on a name already taken finish', () => {
    expect(resumeCommandsOf(airtable, false, 'imported_')[1]).toBe(
      'sovrium import .sovrium/import/airtable --write --apply --prefix imported_'
    )
  })

  test('a database source names its variable in the URI, never twice', () => {
    const supabase = fetchRequestOf('supabase:$env.PROD_DB', {})
    expect(resumeCommandsOf(supabase, true)[0]).toBe(
      'sovrium import fetch supabase:$env.PROD_DB --out .sovrium/import/supabase'
    )
  })
})

describe('convertRequestOf', () => {
  test('writes and applies the snapshot, from the tool it was fetched from', () => {
    expect(convertRequestOf(airtable, { slug: 'crm', pages: true })).toMatchObject({
      input: '.sovrium/import/airtable',
      from: 'airtable',
      write: true,
      apply: true,
      pages: true,
      json: false,
      into: 'crm',
    })
  })
})

describe('conflictingFlagOf', () => {
  const base = {
    uri: 'airtable:app1',
    targetDir: 'app',
    forceFlag: false,
    gitInit: false,
    template: { given: false },
  }

  test('is undefined for --from alone', () => {
    expect(conflictingFlagOf(base)).toBeUndefined()
  })

  test('is undefined beside --template, which names where the data lands', () => {
    const template = { given: true, value: 'inventory' }
    expect(conflictingFlagOf({ ...base, template })).toBeUndefined()
  })

  test('names each flag that chooses the starting config another way', () => {
    expect(conflictingFlagOf({ ...base, fromUrl: 'https://x/app.yaml' })).toBe('--from-url')
    expect(conflictingFlagOf({ ...base, fromBundle: './b.tar.gz' })).toBe('--from-bundle')
    expect(conflictingFlagOf({ ...base, typescript: true })).toBe('--typescript')
    expect(conflictingFlagOf({ ...base, noDemo: true })).toBe('--no-demo')
  })
})
