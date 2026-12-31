/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ambiguousShadcnIdMessage, resolveEntryId } from './resolve'
import type { LibraryEntry } from '@/library/manifest/define'

const entry = (slug: string, shadcnBlock?: string | null): LibraryEntry =>
  ({
    kind: 'block',
    slug,
    ...(shadcnBlock === undefined ? {} : { shadcnBlock }),
  }) as unknown as LibraryEntry

const catalogue = {
  libraryEntryId: (e: Pick<LibraryEntry, 'kind' | 'slug'>): string => `${e.kind}/${e.slug}`,
}

const refuse = (message: string): never => {
  throw new Error(message)
}

describe('resolveEntryId', () => {
  const entries = [entry('login-03', 'login-03'), entry('hero-centered', null), entry('docs-nav')]

  test('a catalogue id resolves to its entry', () => {
    expect(resolveEntryId(catalogue, entries, 'block/login-03', refuse)?.slug).toBe('login-03')
  })

  test('a bare shadcn id resolves to the entry mirroring it', () => {
    expect(resolveEntryId(catalogue, entries, 'login-03', refuse)?.slug).toBe('login-03')
  })

  test('a shadcn id resolves through shadcnBlock, not the slug', () => {
    const renamed = [entry('sign-in-card', 'login-03')]
    expect(resolveEntryId(catalogue, renamed, 'login-03', refuse)?.slug).toBe('sign-in-card')
  })

  test('a bare slug with no shadcn counterpart names nothing', () => {
    expect(resolveEntryId(catalogue, entries, 'hero-centered', refuse)).toBeUndefined()
    expect(resolveEntryId(catalogue, entries, 'docs-nav', refuse)).toBeUndefined()
  })

  test('the catalogue id wins over a shadcn id spelled the same', () => {
    const clash = [entry('a', 'block/b'), entry('b')]
    expect(resolveEntryId(catalogue, clash, 'block/b', refuse)?.slug).toBe('b')
  })

  test('two entries mirroring one shadcn id are refused, naming both', () => {
    const twins = [entry('login-03', 'login-03'), entry('login-03-alt', 'login-03')]
    expect(() => resolveEntryId(catalogue, twins, 'login-03', refuse)).toThrow(
      ambiguousShadcnIdMessage('login-03', ['block/login-03', 'block/login-03-alt'])
    )
  })
})

describe('ambiguousShadcnIdMessage', () => {
  test('names every candidate and suggests the first catalogue id', () => {
    const message = ambiguousShadcnIdMessage('login-03', ['block/a', 'block/b'])
    expect(message).toContain('block/a, block/b')
    expect(message).toContain('`sovrium library add block/a`')
  })
})
