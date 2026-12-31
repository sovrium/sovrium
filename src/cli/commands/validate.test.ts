/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'bun:test'
import { detectUnknownFieldTypes } from './validate-post-decode-checks'

/**
 * Unit tests for the `sovrium validate` post-decode unknown-field-type sweep.
 *
 * `isRecognizedFieldType` is module-private, so every case below drives it
 * through the exported `detectUnknownFieldTypes`.
 *
 * A single-word type is judged like any other: `number` is catalogued, and an
 * unrecognised word is refused like a multi-segment one.
 */

/** No `$ref` indirection: field-type errors carry no source-file prefix. */
const NO_REF_SOURCES: ReadonlyMap<string, string> = new Map<string, string>()

/**
 * Minimal parsed-config shape carrying a single field of the given type.
 * Mirrors what `parseConfigWithRefSources` hands the sweep.
 */
const configWithFieldType = (type: string): unknown => ({
  name: 'field-type-probe',
  tables: [
    {
      id: 1,
      name: 'documents',
      fields: [{ id: 1, name: 'removed_by', type }],
    },
  ],
})

describe('detectUnknownFieldTypes', () => {
  it('accepts "deleted-by", a field type AppSchema itself accepts', async () => {
    // GIVEN a config declaring the documented `deleted-by` field type
    // WHEN the post-decode sweep runs
    const errors = await detectUnknownFieldTypes(configWithFieldType('deleted-by'), NO_REF_SOURCES)
    // THEN it reports nothing — the config is valid and `sovrium validate`
    // must exit 0
    expect(errors).toEqual([])
  })

  it('accepts the snake_case spelling "deleted_by" via the underscore normalisation rule', async () => {
    // GIVEN the same field type spelled with an underscore
    // WHEN the sweep runs
    const errors = await detectUnknownFieldTypes(configWithFieldType('deleted_by'), NO_REF_SOURCES)
    // THEN rule 2 (underscores -> hyphens) resolves it to a known type. It is a
    // second way in to the catalogue, not a restatement of the case above.
    expect(errors).toEqual([])
  })

  it('accepts a known hyphenated field type unchanged', async () => {
    const errors = await detectUnknownFieldTypes(configWithFieldType('created-by'), NO_REF_SOURCES)
    expect(errors).toEqual([])
  })

  it('still flags a multi-segment hyphenated type that matches no known type', async () => {
    // GIVEN a typo'd multi-segment type
    // WHEN the sweep runs
    const errors = await detectUnknownFieldTypes(configWithFieldType('web-site'), NO_REF_SOURCES)
    // THEN it is reported, naming both the type and the field: the control
    // without which a sweep that reports nothing would pass every test above.
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('Unknown field type "web-site"')
    expect(errors[0]).toContain('removed_by')
  })

  it('still flags a multi-segment snake_case type that matches no known type', async () => {
    const errors = await detectUnknownFieldTypes(
      configWithFieldType('not_a_real_type'),
      NO_REF_SOURCES
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('Unknown field type "not_a_real_type"')
  })

  it('flags a single-word type that matches no known type, listing the known types', async () => {
    // GIVEN a single-word type that is NOT a Sovrium field type
    const errors = await detectUnknownFieldTypes(configWithFieldType('foobar'), NO_REF_SOURCES)
    // THEN it is reported, and the message lists the types that would be accepted
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('Unknown field type "foobar"')
    expect(errors[0]).toContain('Known field types: ')
    expect(errors[0]).toContain('single-line-text')
  })

  it('returns no errors when the config declares no tables', async () => {
    const errors = await detectUnknownFieldTypes({ name: 'no-tables' }, NO_REF_SOURCES)
    expect(errors).toEqual([])
  })
})

/** A valid config whose page reads its markdown from a file that is not there. */
const withMissingMarkdown = (defaultValue: string): unknown => ({
  name: 'notice-probe',
  tables: [
    {
      id: 1,
      name: 'visits',
      fields: [{ id: 1, name: 'visited_on', type: 'date', default: defaultValue }],
    },
  ],
  pages: [
    {
      name: 'notes',
      path: '/notes',
      components: [],
      markdown: { file: 'content/absent-notes.md' },
    },
  ],
})

const decode = async (parsed: unknown) => {
  const { decodeAppConfigObject } = await import('@/application/use-cases/config/decode-app-config')
  const decoded = decodeAppConfigObject(parsed, { refSources: NO_REF_SOURCES })
  if (!decoded.valid) throw new Error(decoded.errors.join('\n'))
  return decoded
}

describe('validateNoticeList', () => {
  it('holds the warnings validate prints after the decode, not only the raw-config ones', async () => {
    const { validateNoticeList } = await import('./validate')
    const notices = await validateNoticeList(
      await decode(withMissingMarkdown('next week')),
      join(tmpdir(), 'sovrium-notice-probe', 'app.yaml')
    )
    // The post-decode warning: a page whose markdown file is missing.
    expect(
      notices.filter((notice) => notice.includes('content/absent-notes.md, which does not exist'))
    ).toHaveLength(1)
    // The raw-config warning, from the shared deprecation collectors.
    expect(notices.some((notice) => notice.includes('"next week" is no date'))).toBe(true)
    // Unprefixed, and each line once.
    expect(notices.some((notice) => notice.startsWith('Warning:'))).toBe(false)
    expect(new Set(notices).size).toBe(notices.length)
  })
})
