/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderLicensesJson, renderLicensesMarkdown } from './licenses'

const notices = [
  {
    name: 'example-lib',
    version: '1.2.3',
    license: 'MPL-2.0',
    source: 'npm example-lib',
    file: 'licenses/MPL-2.0-example.txt',
    text: 'Mozilla Public License Version 2.0\n',
  },
  {
    name: 'Example Font (font)',
    version: null,
    license: 'OFL-1.1',
    source: 'inlined woff2',
    file: 'licenses/OFL-1.1-example.txt',
    text: 'SIL OPEN FONT LICENSE',
  },
] as const

const payload = {
  notices,
  texts: [{ id: 't1', text: 'MIT License\n\nPermission is hereby granted.' }],
  components: [
    {
      name: 'alpha',
      version: '1.0.0',
      spdx: 'MIT',
      declared: 'MIT License',
      copyright: ['Copyright (c) Ada'],
      textId: 't1',
    },
    { name: 'beta', version: '2.0.0', spdx: 'MIT', declared: 'MIT', copyright: [], textId: 't1' },
  ],
}

describe('renderLicensesMarkdown', () => {
  test('names each component with its version and license, and prints its text', () => {
    const md = renderLicensesMarkdown(payload)
    expect(md).toContain('### example-lib 1.2.3 — MPL-2.0')
    expect(md).toContain('### Example Font (font) — OFL-1.1')
    expect(md).toContain('Mozilla Public License Version 2.0')
    expect(md).toContain('carries 4 third-party component(s)')
  })

  test('heads a group with the SPDX identifiers, never the declared spelling', () => {
    const md = renderLicensesMarkdown(payload)
    expect(md).not.toContain('MIT License (')
    expect(md).not.toContain(', MIT License')
  })

  test('prints a shared text once, after every package that carries it', () => {
    const md = renderLicensesMarkdown(payload)
    expect(md).toContain('### Text 1 of 1 — MIT (2 package(s))')
    expect(md).toContain('- alpha 1.0.0 — Copyright (c) Ada')
    expect(md).toContain('- beta 2.0.0\n')
    expect(md.split('Permission is hereby granted.').length).toBe(2)
  })
})

describe('renderLicensesJson', () => {
  test('is one parseable document carrying every notice', () => {
    const parsed = JSON.parse(renderLicensesJson(payload)) as {
      notices: unknown[]
      components: unknown[]
      texts: unknown[]
    }
    expect(parsed.notices).toHaveLength(2)
    expect(parsed.components).toHaveLength(2)
    expect(parsed.texts).toHaveLength(1)
  })

  test('keeps the declared license next to its SPDX expression', () => {
    const parsed = JSON.parse(renderLicensesJson(payload)) as {
      components: { spdx: string; declared: string }[]
    }
    expect(parsed.components[0]).toMatchObject({ spdx: 'MIT', declared: 'MIT License' })
  })
})
