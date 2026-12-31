/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule, { DOCUMENT_LOAD_EXCEPTIONS } from './no-document-reload'

/**
 * Behavioural contract for `sovrium/no-document-reload`. Filenames are
 * repo-relative: the rule resolves them against `context.cwd`, which
 * `linter.verify` sets to `process.cwd()`.
 */
const linter = new Linter({ configType: 'flat' })
const config = [
  {
    files: ['**/*.ts'],
    plugins: { sovrium: { rules: { 'no-document-reload': rule } } },
    rules: { 'sovrium/no-document-reload': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const ISLAND = 'src/presentation/islands/parts/crud-delete-view.ts'

const ids = (source: string, filename: string = ISLAND): readonly string[] => {
  const messages = linter.verify(source, config, filename)
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.map((m) => m.messageId ?? '?')
}

describe('a document reload is reported', () => {
  test('through every host', () => {
    expect(
      ids(
        `location.reload(); window.location.reload(); globalThis.location.reload(); ` +
          `self.location.reload(); document.location.reload()`
      )
    ).toEqual(['reload', 'reload', 'reload', 'reload', 'reload'])
  })
})

describe('a document navigation is reported', () => {
  test('assign, replace, an href write and a location write', () => {
    expect(
      ids(
        `window.location.assign('/a'); globalThis.location.replace('/b'); ` +
          `window.location.href = '/c'; location.href = '/d'; window.location = '/e'`
      )
    ).toEqual([
      'documentNavigation',
      'documentNavigation',
      'documentNavigation',
      'documentNavigation',
      'documentNavigation',
    ])
  })
})

describe('silent', () => {
  test('reading the location, and an object that only looks like it', () => {
    expect(
      ids(
        `const here = window.location.href; const p = location.pathname; ` +
          `router.location.assign('/x'); history.pushState(null, '', '/y'); const x = here === p`
      )
    ).toEqual([])
  })

  test('a named exception', () => {
    expect(
      ids(`window.location.reload()`, 'src/presentation/islands/runtime/stale-chunk-reload.ts')
    ).toEqual([])
  })
})

describe("handing a contact address to the reader's program", () => {
  const source = `window.location.assign(contact)`

  test('silent in the one file that does it', () => {
    expect(ids(source, 'src/presentation/islands/runtime/follow-contact.ts')).toEqual([])
  })

  test('reported in any other island file', () => {
    expect(ids(source, 'src/presentation/islands/runtime/request-address-fill.ts')).toEqual([
      'documentNavigation',
    ])
  })
})

describe('the exceptions', () => {
  test('each names a file that exists, with a reason', () => {
    const missing = Object.entries(DOCUMENT_LOAD_EXCEPTIONS).filter(
      ([file, reason]) => !existsSync(file) || reason.length < 20
    )
    expect(missing).toEqual([])
  })
})
