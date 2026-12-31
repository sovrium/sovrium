/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ENGINE_COMPONENT_TYPES } from '../engine-component-types'
import {
  COMPONENT_PARTS,
  PROSE_PARTS,
  componentPartsOf,
  unknownComponentPartIssues,
} from './component-parts'

/** Every part each key draws, each mapped to a class: the shape an author writes. */
const everyPart = Object.fromEntries(
  Object.entries(COMPONENT_PARTS).map(([key, parts]) => [
    key,
    { parts: Object.fromEntries(['root', ...parts].map((part) => [part, `${key}-${part}`])) },
  ])
)

describe('componentPartsOf', () => {
  test('lists `root` first, then the registry order', () => {
    expect(componentPartsOf('code')).toEqual(['root', 'frame', 'caption', 'copy'])
  })

  test('a type absent from the registry draws `root` only', () => {
    expect(componentPartsOf('button')).toEqual(['root'])
  })

  test('markdown carries every prose part and the frame regions', () => {
    const parts = componentPartsOf('markdown')
    for (const part of [...PROSE_PARTS, 'codeCopy', 'tocLinkActive', 'navLink']) {
      expect(parts).toContain(part)
    }
  })

  test('a menu draws its open panel and the rows in it', () => {
    expect(componentPartsOf('navigation-menu')).toEqual(['root', 'content', 'item'])
    expect(componentPartsOf('dropdown-menu')).toEqual(['root', 'content', 'item'])
  })

  test('a form draws a summary of what was refused', () => {
    expect(componentPartsOf('form')).toContain('summary')
    expect(componentPartsOf('form')).toContain('optional')
    expect(componentPartsOf('time-picker')).toEqual(['root', 'content', 'item'])
  })

  test('a media player names its controls; a video also names the box around picture and bar', () => {
    expect(componentPartsOf('audio')).toEqual(['root', 'controls', 'button', 'bar', 'time'])
    expect(componentPartsOf('video')).toEqual([
      'root',
      'player',
      'controls',
      'button',
      'bar',
      'time',
    ])
  })

  test("markdown names the rail group's chevron and the phone drawer as parts", () => {
    const parts = componentPartsOf('markdown')
    expect(parts).toContain('navGroupChevron')
    expect(parts).toContain('drawer')
  })
})

describe('unknownComponentPartIssues', () => {
  test('every part every key draws is accepted, with the states the engine paints', () => {
    const config = {
      ...everyPart,
      sidebar: { ...everyPart['sidebar'], states: { current: { link: 'sb-current' } } },
      markdown: { ...everyPart['markdown'], states: { current: { navLink: 'md-current' } } },
    }
    expect(unknownComponentPartIssues(config)).toEqual([])
  })

  test('`root` passes on every engine type and on markdown', () => {
    const config = Object.fromEntries(
      [...ENGINE_COMPONENT_TYPES, 'markdown'].map((key) => [key, { parts: { root: 'x' } }])
    )
    expect(unknownComponentPartIssues(config)).toEqual([])
  })

  test('names the path, the type and the parts it has', () => {
    expect(
      unknownComponentPartIssues({ code: { parts: { copyButton: 'x', frame: 'y' } } })
    ).toEqual([
      'design.components.code.parts.copyButton: copyButton is not a part of code. Its parts are: root, frame, caption, copy.',
    ])
  })

  test('a form has no part for its success actions: they are buttons', () => {
    expect(unknownComponentPartIssues({ form: { parts: { successAction: 'x' } } })).toEqual([
      expect.stringContaining('design.components.form.parts.successAction'),
    ])
  })

  test('reads every variant entry', () => {
    expect(unknownComponentPartIssues({ text: { variants: { muted: { h2: 'x' } } } })).toEqual([
      expect.stringContaining('design.components.text.variants.muted.h2: h2 is not a part of text'),
    ])
  })

  test('reads every state entry', () => {
    expect(
      unknownComponentPartIssues({ code: { states: { hover: { copyButton: 'x' } } } })
    ).toEqual([expect.stringContaining('design.components.code.states.hover.copyButton')])
  })

  test('lists every offender, not only the first', () => {
    expect(
      unknownComponentPartIssues({
        code: { parts: { copyButton: 'x' } },
        table: { parts: { headr: 'y' } },
      })
    ).toHaveLength(2)
  })

  test('is total over junk', () => {
    expect(unknownComponentPartIssues(undefined)).toEqual([])
    expect(unknownComponentPartIssues({ code: 'x', table: { parts: [] } })).toEqual([])
  })
})
