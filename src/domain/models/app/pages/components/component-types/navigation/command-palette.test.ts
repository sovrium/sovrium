/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  CommandPaletteSearchSchema,
  CommandPaletteTypeLiteral,
  commandPaletteFields,
} from './command-palette'

describe('CommandPaletteTypeLiteral', () => {
  test('decodes the literal value "command"', () => {
    expect(Schema.decodeSync(CommandPaletteTypeLiteral)('command')).toBe('command')
  })

  test('rejects any other value', () => {
    expect(() => Schema.decodeUnknownSync(CommandPaletteTypeLiteral)('palette')).toThrow()
  })
})

describe('commandPaletteFields', () => {
  test('exposes the search mode alongside the core fields', () => {
    expect(commandPaletteFields).toHaveProperty('search')
    expect(commandPaletteFields).toHaveProperty('props')
  })

  test('a palette with no search decodes — that is the built-in quick-action mode', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct({ search: commandPaletteFields.search }))
    expect(decode({}).search).toBeUndefined()
  })
})

describe('CommandPaletteSearchSchema', () => {
  const decode = Schema.decodeUnknownSync(CommandPaletteSearchSchema)

  test('accepts an endpoint alone', () => {
    expect(decode({ endpoint: '/api/admin/search' }).endpoint).toBe('/api/admin/search')
  })

  test('accepts a placeholder and kind labels, including $t: values', () => {
    const result = decode({
      endpoint: '/api/search',
      placeholder: '$t:palette.placeholder',
      kindLabels: { table: 'Tables', form: '$t:palette.kind.form' },
    })
    expect(result.placeholder).toBe('$t:palette.placeholder')
    expect(result.kindLabels?.['table']).toBe('Tables')
  })

  test('rejects a cross-origin endpoint — the palette queries this instance only', () => {
    expect(() => decode({ endpoint: 'https://example.com/search' })).toThrow()
  })

  test('rejects a relative endpoint that names no path', () => {
    expect(() => decode({ endpoint: '' })).toThrow()
  })

  test('rejects a non-string kind label', () => {
    expect(() => decode({ endpoint: '/api/search', kindLabels: { table: 3 } })).toThrow()
  })
})

describe('command groups', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(commandPaletteFields))

  test('decodes named groups of items going somewhere or running a toast', () => {
    const command = {
      groups: [
        {
          label: 'Navigate',
          items: [{ label: 'Invoices', icon: 'receipt', href: '/invoices', shortcut: ['G', 'I'] }],
        },
        {
          label: 'Actions',
          items: [{ label: 'Copy the link', action: { type: 'toast', message: 'Copied' } }],
        },
      ],
    } as const
    expect(decode(command)).toEqual(command)
  })

  test('refuses an empty group and an item without a label', () => {
    expect(() => decode({ groups: [{ label: 'Empty', items: [] }] })).toThrow()
    expect(() => decode({ groups: [{ label: 'Bad', items: [{ href: '/x' }] }] })).toThrow()
  })
})

describe('commandPaletteFields.groups — authored rows beside search, gated, reading the typed words', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(commandPaletteFields))

  const askGroup = {
    label: 'Ask the assistant',
    visibility: { runtime: 'ai', capability: 'edit-operations' },
    items: [
      {
        label: 'Ask "$query" about this app',
        emptyLabel: 'Ask about this app',
        icon: 'sparkles',
        href: '/?q=$query',
      },
    ],
  }

  test('decodes groups declared beside a search endpoint', () => {
    const decoded = decode({ search: { endpoint: '/api/search' }, groups: [askGroup] })
    expect(decoded.search?.endpoint).toBe('/api/search')
    expect(decoded.groups?.[0]?.label).toBe('Ask the assistant')
  })

  test('decodes a group visibility in the grammar components take', () => {
    const decoded = decode({ groups: [askGroup] })
    expect(decoded.groups?.[0]?.visibility).toEqual({
      runtime: 'ai',
      capability: 'edit-operations',
    })
  })

  test('decodes an item visibility, and keeps `$query` in its label and href as written', () => {
    const decoded = decode({
      groups: [
        {
          label: 'Navigate',
          items: [
            {
              label: 'Search the help for "$query"',
              href: '/help?q=$query',
              visibility: { roles: ['admin'] },
            },
          ],
        },
      ],
    })
    const item = decoded.groups?.[0]?.items[0]
    expect(item?.label).toBe('Search the help for "$query"')
    expect(item?.href).toBe('/help?q=$query')
    expect(item?.visibility).toEqual({ roles: ['admin'] })
  })

  test('decodes an empty label, and refuses an empty one', () => {
    const decoded = decode({ groups: [askGroup] })
    expect(decoded.groups?.[0]?.items[0]?.emptyLabel).toBe('Ask about this app')
    expect(() =>
      decode({ groups: [{ label: 'Ask', items: [{ label: 'Ask "$query"', emptyLabel: '' }] }] })
    ).toThrow()
  })

  test('refuses a group visibility outside the closed capability set', () => {
    expect(() =>
      decode({
        groups: [{ ...askGroup, visibility: { capability: 'launch-rockets' } }],
      })
    ).toThrow()
  })
})

describe('command items — description', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(commandPaletteFields))

  test('an item carries a caption under its label', () => {
    const decoded = decode({
      groups: [
        {
          label: 'Go to',
          items: [{ label: 'Audit log', description: 'Who did what, and when', href: '/audit' }],
        },
      ],
    })
    expect(decoded.groups?.[0]?.items[0]?.description).toBe('Who did what, and when')
  })

  test('refuses an empty caption', () => {
    expect(() =>
      decode({ groups: [{ label: 'Go to', items: [{ label: 'Users', description: '' }] }] })
    ).toThrow()
  })
})
