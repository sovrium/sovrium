/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DESIGN_MD_SECTIONS } from '@/domain/models/api/admin/design-system/adapter-design-md'
import { AppSchema } from '@/domain/models/app'
import { buildDesignSystem } from '@/domain/models/app/design/design-system-service'
import {
  carryNarrativeSlots,
  DESIGN_MD_GENERATED_MARKER,
  NARRATIVE_END_LINE,
  narrativeBeginLine,
  renderDesignMd,
  yamlString,
} from './design-md-export'

const inputFor = (config: Record<string, unknown>) => {
  const app = Schema.decodeSync(AppSchema)({ name: 'harbour-ops', ...config })
  return {
    appName: app.name,
    light: buildDesignSystem(app, 'light'),
    dark: buildDesignSystem(app, 'dark'),
  }
}

const rendered = renderDesignMd(
  inputFor({ design: { colors: { primary: '#1d4ed8' }, spacing: { '4': '1rem' } } })
)

describe('renderDesignMd', () => {
  test('opens with front matter, then the generated marker and the title', () => {
    expect(rendered.startsWith('---\nname: "harbour-ops"\n')).toBe(true)
    const body = rendered.slice(rendered.indexOf('\n---\n') + 5)
    expect(
      body
        .split('\n')
        .filter((line) => line.length > 0)
        .slice(0, 2)
    ).toEqual([DESIGN_MD_GENERATED_MARKER, '# Design System: harbour-ops'])
  })

  test('says what the system is when the app has no description', () => {
    expect(rendered).toContain(
      'description: "The design system of harbour-ops, exported from its Sovrium config."'
    )
  })

  test('quotes a key YAML would read as something else, and leaves a plain one bare', () => {
    expect(rendered).toContain('  "4": "1rem"')
    expect(rendered).toContain('  primary: "#1d4ed8"')
  })

  test('writes the eight sections in order, each closed by an empty narrative block', () => {
    const headings = rendered.split('\n').filter((line) => line.startsWith('## '))
    expect(headings).toEqual(DESIGN_MD_SECTIONS.map((section) => `## ${section.heading}`))
    for (const section of DESIGN_MD_SECTIONS) {
      expect(rendered).toContain(`${narrativeBeginLine(section.id)}\n${NARRATIVE_END_LINE}`)
    }
  })

  test('is the same bytes for the same input', () => {
    expect(
      renderDesignMd(
        inputFor({ design: { colors: { primary: '#1d4ed8' }, spacing: { '4': '1rem' } } })
      )
    ).toBe(rendered)
  })

  test('writes no spaced em dash', () => {
    expect(rendered).not.toContain(' — ')
  })
})

describe('yamlString', () => {
  test('escapes quotes, backslashes and newlines', () => {
    expect(yamlString('a "b" \\ c\nd')).toBe('"a \\"b\\" \\\\ c\\nd"')
  })
})

describe('carryNarrativeSlots', () => {
  const written = rendered.replace(
    `${narrativeBeginLine('colors')}\n${NARRATIVE_END_LINE}`,
    `${narrativeBeginLine('colors')}\n### Roles\n\nOne accent.\n${NARRATIVE_END_LINE}`
  )

  test('keeps what is written inside a block, and nothing else', () => {
    expect(carryNarrativeSlots(written, rendered)).toEqual({ _tag: 'Carried', text: written })
  })

  test('changes nothing when every block is empty', () => {
    expect(carryNarrativeSlots(rendered, rendered)).toEqual({ _tag: 'Carried', text: rendered })
  })

  test('refuses a block that is duplicated', () => {
    const doubled = `${written}\n${narrativeBeginLine('colors')}\n${NARRATIVE_END_LINE}\n`
    expect(carryNarrativeSlots(doubled, rendered)).toMatchObject({
      _tag: 'NarrativeMarkerError',
      section: 'colors',
      problem: 'duplicated',
    })
  })

  test('refuses a block that is missing', () => {
    const dropped = written.replace(`${narrativeBeginLine('shapes')}\n${NARRATIVE_END_LINE}`, '')
    expect(carryNarrativeSlots(dropped, rendered)).toMatchObject({
      section: 'shapes',
      problem: 'missing',
    })
  })

  test('refuses a block left open', () => {
    const open = rendered.replace(
      `${narrativeBeginLine('dos-and-donts')}\n${NARRATIVE_END_LINE}`,
      narrativeBeginLine('dos-and-donts')
    )
    expect(carryNarrativeSlots(open, rendered)).toMatchObject({
      section: 'dos-and-donts',
      problem: 'unclosed',
    })
  })
})
