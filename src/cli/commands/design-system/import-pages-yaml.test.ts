/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { patchYamlEntryInPlace, patchYamlScalarsInPlace } from './import-pages-yaml'

const ENTRY = `  - name: dashboard
    path: /dashboard
    components:
      # Signed off; keep the quotes.
      - type: text
        content: 'Support overview'
      - type: text
        content: Every open ticket, newest first.
      - type: button
        variant: outline # the quiet one
        children:
          - 'Export CSV'`

const lines = ENTRY.split('\n')
const before = (Bun.YAML.parse(ENTRY.replaceAll(/^ {2}/gm, '')) as readonly unknown[])[0] as {
  readonly components: readonly Record<string, unknown>[]
}

const withComponent = (index: number, patch: Readonly<Record<string, unknown>>) => ({
  ...before,
  components: before.components.map((component, at) =>
    at === index ? { ...component, ...patch } : component
  ),
})

describe('patchYamlEntryInPlace', () => {
  test('rewrites only the edited plain value, keeping every other line', () => {
    const after = patchYamlEntryInPlace(
      lines,
      before,
      withComponent(1, { content: 'All open tickets, oldest first.' })
    )
    expect(after).toEqual(lines.with(7, '        content: All open tickets, oldest first.'))
  })

  test('keeps the quoting style and the trailing comment of what it replaces', () => {
    const quoted = patchYamlEntryInPlace(lines, before, withComponent(0, { content: "It's here" }))
    expect(quoted?.[5]).toBe("        content: 'It''s here'")
    const commented = patchYamlEntryInPlace(lines, before, withComponent(2, { variant: 'ghost' }))
    expect(commented?.[9]).toBe('        variant: ghost # the quiet one')
  })

  test('quotes a plain value that would not read back as written', () => {
    const after = patchYamlEntryInPlace(lines, before, withComponent(1, { content: 'yes: no' }))
    expect(after?.[7]).toBe("        content: 'yes: no'")
  })

  test('edits a scalar sequence item', () => {
    const after = patchYamlEntryInPlace(lines, before, withComponent(2, { children: ['Download'] }))
    expect(after?.[11]).toBe("          - 'Download'")
  })

  test('answers undefined for a change of shape', () => {
    const removed = { ...before, components: before.components.slice(1) }
    expect(patchYamlEntryInPlace(lines, before, removed)).toBeUndefined()
    expect(patchYamlEntryInPlace(lines, before, withComponent(0, { key: 'title' }))).toBeUndefined()
  })

  test('returns the lines unchanged when nothing changed', () => {
    expect(patchYamlEntryInPlace(lines, before, before)).toBe(lines)
  })
})

describe('patchYamlScalarsInPlace', () => {
  const DOCUMENT = `# Harbour desk
name: harbour-desk
languages:
  default: en
  translations:
    en:
      # Signed off by the support lead.
      'dashboard.title': 'Support overview'
      dashboard.intro: Every open ticket
    fr:
      'dashboard.title': Vue d’ensemble
pages:
  - name: dashboard
    path: /dashboard
`
  const lines = DOCUMENT.split('\n')

  test('rewrites one translation entry on its own line, in its own quoting', () => {
    const patched = patchYamlScalarsInPlace(lines, [
      { path: ['languages', 'translations', 'en', 'dashboard.title'], value: 'At a glance' },
    ])
    expect(patched).toEqual(lines.with(7, "      'dashboard.title': 'At a glance'"))
    const parsed = Bun.YAML.parse((patched ?? []).join('\n')) as {
      readonly languages: { readonly translations: Record<string, Record<string, string>> }
    }
    expect(parsed.languages.translations['fr']?.['dashboard.title']).toBe('Vue d’ensemble')
  })

  test('answers undefined for a path no scalar is written at', () => {
    expect(
      patchYamlScalarsInPlace(lines, [
        { path: ['languages', 'translations', 'de', 'dashboard.title'], value: 'x' },
      ])
    ).toBeUndefined()
  })
})
