/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { kitGuidanceFromManual } from './kit-guidance-service'

const CATALOGUED = new Set(['image', 'switch', 'checkbox', 'kanban', 'tabs'])

const MEDIA = {
  path: 'src/domain/models/app/pages/components/component-types/content/media.docs.md',
  text: [
    '# Media',
    '',
    '## `image`',
    '',
    'A responsive image. Give every image a real `alt`.',
    '',
    '```yaml',
    '- type: image',
    '  Never shown: code is not prose.',
    '```',
    '',
    '| Never | a table |',
    '',
    'A `src` with `http://` is refused when the configuration is read.',
    '',
    '**`picture` is no longer a component type** and is refused at startup.',
    '',
    '## Placing media on a page',
    '',
    'Never stretch a photograph: this belongs to no type.',
  ].join('\n'),
}

const FORMS = {
  path: 'src/domain/models/app/pages/components/component-types/form-controls/form-controls.docs.md',
  text: [
    '## `switch` and `checkbox`',
    '',
    'Use `switch` when the change takes effect immediately. Prefer a label beside it.',
  ].join('\n'),
}

const KANBAN = {
  path: 'src/domain/models/app/pages/components/component-types/data/kanban/kanban.docs.md',
  text: ['# Kanban Boards', '', 'Reach for it when work moves through stages.'].join('\n'),
}

describe('kitGuidanceFromManual', () => {
  const guidance = kitGuidanceFromManual([MEDIA, FORMS, KANBAN], CATALOGUED)

  test('lifts the dos and the refusals of a type section, whole and in order', () => {
    expect(guidance.get('image')).toEqual({
      do: ['Give every image a real `alt`.'],
      dont: ['A `src` with `http://` is refused when the configuration is read.'],
    })
  })

  test('skips code, tables, migration notes and the sections of no type', () => {
    const lines = [...(guidance.get('image')?.do ?? []), ...(guidance.get('image')?.dont ?? [])]
    expect(lines.join(' ')).not.toContain('code is not prose')
    expect(lines.join(' ')).not.toContain('a table')
    expect(lines.join(' ')).not.toContain('no longer')
    expect(lines.join(' ')).not.toContain('photograph')
  })

  test('gives a heading naming two types to both', () => {
    expect(guidance.get('switch')?.usage).toBe(
      'Use `switch` when the change takes effect immediately.'
    )
    expect(guidance.get('checkbox')?.do).toEqual(['Prefer a label beside it.'])
  })

  test('reads a fragment named after its directory as that type', () => {
    expect(guidance.get('kanban')).toEqual({
      usage: 'Reach for it when work moves through stages.',
      do: [],
      dont: [],
    })
  })

  test('leaves a type the manual is silent about out of the map', () => {
    expect(guidance.has('tabs')).toBe(false)
  })
})
