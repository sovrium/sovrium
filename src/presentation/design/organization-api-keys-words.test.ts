/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import {
  KEYS_MEMBER_WORDS,
  KEYS_OWNER_WORDS,
  mayDoSentence,
  nameOfKey,
  type OrganizationApiKeysWords,
} from './organization-api-keys-words'
import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'

const wordsIn = (language: string) =>
  Object.fromEntries(
    [...KEYS_MEMBER_WORDS, ...KEYS_OWNER_WORDS].map((word) => [
      word,
      resolveInterpreterString(`organizations.${word}`, language, undefined),
    ])
  ) as OrganizationApiKeysWords

const said = (scope: Partial<ApiKeyScopeAnswer>, yours = false, language = 'en'): string =>
  mayDoSentence(
    { access: 'full', surfaces: ['api', 'mcp'], ...scope },
    yours,
    wordsIn(language),
    language
  )

const jobs = { table: 'jobs', ids: ['1'] }

test('a key without a name is said to have none', () => {
  expect(nameOfKey({ name: 'Till sync' }, wordsIn('en'))).toEqual({
    said: 'Till sync',
    named: true,
  })
  expect(nameOfKey({ name: ' ' }, wordsIn('en'))).toEqual({
    said: 'Key without a name',
    named: false,
  })
  expect(nameOfKey({ name: null }, wordsIn('en')).named).toBe(false)
})

describe('mayDoSentence', () => {
  test('without a limit, says everything its holder can do', () => {
    expect(said({})).toBe('Everything they can do')
    expect(said({}, true)).toBe('Everything you can do')
  })

  test('with a limit, says it, and never everything', () => {
    expect(said({ access: 'read' })).toBe('Read only')
    expect(said({ records: jobs })).toBe('Some records of jobs')
    expect(said({ automations: ['nightly', 'invoice'] })).toBe(
      'Read, and start nightly and invoice'
    )
  })

  test('two limits are one sentence', () => {
    expect(said({ access: 'read', records: jobs })).toBe('Read only, some records of jobs')
    expect(said({ access: 'read', records: jobs }, false, 'fr')).toBe(
      'Lecture seule, certains enregistrements de jobs'
    )
  })

  test('the one door it works through is said around the rest', () => {
    expect(said({ surfaces: ['mcp'] })).toBe('Everything they can do, through MCP only')
    expect(said({ access: 'read', surfaces: ['api'] })).toBe('Read only, through the API only')
  })
})
