/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  resolveSessionTemplate,
  restoreInertTemplateValue,
  toInertTemplateValue,
} from './session-template'
import type { SessionUser } from './session-template'

const NAMED: SessionUser = { email: 'alice@example.com', name: 'Alice Johnson', id: '1' }

/** A caller with a session that cannot NAME them — the branch anon cannot reach. */
const UNNAMEABLE: SessionUser = { email: 'nameless@example.com', id: '2' }

describe('resolveSessionTemplate — the bare token, unchanged', () => {
  test('resolves a token outside any group', () => {
    expect(resolveSessionTemplate('Signed in as $session.email', NAMED)).toBe(
      'Signed in as alice@example.com'
    )
  })

  test('replaces a token with the empty string for an anonymous caller, leaving its literal', () => {
    expect(resolveSessionTemplate('Signed in as $session.email', undefined)).toBe('Signed in as ')
  })

  test('replaces a token whose field the envelope does not carry with the empty string', () => {
    expect(resolveSessionTemplate('Hi $session.name', UNNAMEABLE)).toBe('Hi ')
  })

  test('returns a template with no token untouched, and does not scan it', () => {
    expect(resolveSessionTemplate('Status [draft] — nothing to resolve', NAMED)).toBe(
      'Status [draft] — nothing to resolve'
    )
  })
})

describe('resolveSessionTemplate — the optional segment', () => {
  test('keeps the whole segment, brackets dropped, when every token fills', () => {
    expect(resolveSessionTemplate('Welcome[, $session.name]', NAMED)).toBe('Welcome, Alice Johnson')
  })

  test('drops the segment AND its literals for an anonymous caller', () => {
    expect(resolveSessionTemplate('Welcome[, $session.name]', undefined)).toBe('Welcome')
  })

  test('drops the segment for a caller who HAS a session but not the field', () => {
    expect(resolveSessionTemplate('Welcome[, $session.name]', UNNAMEABLE)).toBe('Welcome')
  })

  test('is all-or-nothing: one empty token removes the segment its filled sibling is in', () => {
    expect(resolveSessionTemplate('Hi[ $session.name <$session.email>]', UNNAMEABLE)).toBe('Hi')
  })

  test('resolves several tokens inside one surviving segment', () => {
    expect(resolveSessionTemplate('Hi[ $session.name <$session.email>]', NAMED)).toBe(
      'Hi Alice Johnson <alice@example.com>'
    )
  })

  test('resolves each of several segments independently', () => {
    expect(resolveSessionTemplate('Hi[ $session.name][ (#$session.id)]', UNNAMEABLE)).toBe(
      'Hi (#2)'
    )
  })
})

describe('resolveSessionTemplate — brackets that are merely punctuation', () => {
  test('leaves a group with no token verbatim, brackets included', () => {
    expect(resolveSessionTemplate('Status [draft] for[ $session.name]', NAMED)).toBe(
      'Status [draft] for Alice Johnson'
    )
  })

  test('leaves the literal group alone even when every segment beside it is dropped', () => {
    expect(resolveSessionTemplate('Status [draft] for[ $session.name]', undefined)).toBe(
      'Status [draft] for'
    )
  })

  test('treats an unmatched bracket as text', () => {
    expect(resolveSessionTemplate('Welcome [ $session.name', NAMED)).toBe('Welcome [ Alice Johnson')
    expect(resolveSessionTemplate('Welcome $session.name ]', NAMED)).toBe('Welcome Alice Johnson ]')
  })
})

describe('resolveSessionTemplate — the resolved value is inert', () => {
  test('writes markup in a display name as characters, never re-parsed', () => {
    expect(
      resolveSessionTemplate('Welcome[, $session.name]', { name: 'Bobby <b>Tables</b>' })
    ).toBe('Welcome, Bobby <b>Tables</b>')
  })

  test('never re-scans a resolved value that itself looks like a token', () => {
    expect(resolveSessionTemplate('Welcome[, $session.name]', { name: '$session.email' })).toBe(
      'Welcome, $session.email'
    )
  })

  test('never re-reads a resolved value as a bracket group', () => {
    expect(resolveSessionTemplate('Welcome[, $session.name]', { name: '[x]' })).toBe('Welcome, [x]')
  })
})

describe('resolveSessionTemplate — the server is the anonymous case', () => {
  test('a session-less render and an anonymous browser agree letter for letter', () => {
    const templates = [
      'Welcome[, $session.name]',
      'Signed in as $session.email',
      'Status [draft] — nothing to resolve',
      'Hi[ $session.name][ (#$session.id)]',
    ] as const
    const server = templates.map((t) => resolveSessionTemplate(t, undefined))
    const anonymousBrowser = templates.map((t) => resolveSessionTemplate(t, undefined))
    expect(server).toEqual(anonymousBrowser)
    expect(server).toEqual([
      'Welcome',
      'Signed in as ',
      'Status [draft] — nothing to resolve',
      'Hi',
    ])
  })
})

describe('resolveSessionTemplate — an escaped token', () => {
  test('prints as written and never empties an optional segment', () => {
    expect(resolveSessionTemplate('Hi[ \\$session.name]', undefined)).toBe('Hi $session.name')
  })
})

/** Resolve a server-filled template the way the browser does: tokens first, the value last. */
const resolve = (template: string, user: SessionUser | undefined): string =>
  restoreInertTemplateValue(resolveSessionTemplate(template, user))

describe('toInertTemplateValue — a value the server filled is text', () => {
  test('a session token in the value prints as written and resolves nothing', () => {
    expect(resolve(`Type ${toInertTemplateValue('$session.email')}`, NAMED)).toBe(
      'Type $session.email'
    )
  })

  test('the author token beside an inert value still resolves', () => {
    const template = `$session.email or ${toInertTemplateValue('$session.name')}`
    expect(resolve(template, NAMED)).toBe('alice@example.com or $session.name')
  })

  test('a value in brackets keeps its brackets', () => {
    expect(resolve(toInertTemplateValue('[$session.email]'), NAMED)).toBe('[$session.email]')
    expect(resolve(toInertTemplateValue('[$session.email]'), undefined)).toBe('[$session.email]')
  })

  test('a value ending in a backslash does not escape the author token after it', () => {
    expect(resolve(`${toInertTemplateValue('C:\\')}$session.email`, NAMED)).toBe(
      'C:\\alice@example.com'
    )
  })

  test('a value cannot open or close an author segment', () => {
    const template = `${toInertTemplateValue('x[')}$session.name${toInertTemplateValue(']')}`
    expect(resolve(template, UNNAMEABLE)).toBe('x[]')
  })

  test('every character round-trips', () => {
    const value = 'a\\b[c]$d \\$session.e $5.00'
    expect(restoreInertTemplateValue(toInertTemplateValue(value))).toBe(value)
    expect(toInertTemplateValue(value)).not.toMatch(/[\\[\]$]/)
  })
})
