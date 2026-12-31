/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  MAX_STYLESHEET_LENGTH,
  declarationsForClasses,
  declarationsOf,
  readSiteStylesheet,
} from './webflow-site-stylesheet'

const SAMPLES = join(
  import.meta.dir,
  ...Array.from({ length: 8 }, () => '..'),
  'scripts/baselines/design-system-adapters/webflow/2.2.2/export-sample'
)

const read = (css: string) => {
  const result = readSiteStylesheet(css)
  if (!result.ok) throw new Error(result.reason)
  return result
}

describe('declarationsOf', () => {
  test('reads each property, the last repeat winning and !important dropped', () => {
    expect(declarationsOf('gap: 1rem; Display:flex; gap: 2rem !important;')).toEqual(
      new Map([
        ['gap', '2rem'],
        ['display', 'flex'],
      ])
    )
  })

  test('skips a declaration with no colon or no value', () => {
    expect(declarationsOf('broken; color: ; padding: 4px')).toEqual(new Map([['padding', '4px']]))
  })
})

describe('readSiteStylesheet', () => {
  test('reads top-level class rules in source order', () => {
    const { rules } = read('.a{gap:1rem}.b.c{display:flex}')
    expect(rules).toEqual([
      { classes: ['a'], declarations: new Map([['gap', '1rem']]) },
      { classes: ['b', 'c'], declarations: new Map([['display', 'flex']]) },
    ])
  })

  test('reads every class of a selector list', () => {
    expect(read('.a, .b{gap:4px}').rules.map((rule) => rule.classes)).toEqual([['a'], ['b']])
  })

  test('sets aside a rule inside @media, a font face, and any selector that is not classes only', () => {
    const css = `@font-face{font-family:x;src:url(a.woff)}
@media screen and (max-width: 767px){.a{gap:9px}}
@import url("x.css");
body{display:flex} .a .b{gap:1px} .a:hover{gap:2px} .a, div{gap:3px}
.a{gap:1rem}`
    expect(read(css).rules).toEqual([{ classes: ['a'], declarations: new Map([['gap', '1rem']]) }])
  })

  test('a brace inside a comment or a string cannot open a rule', () => {
    const css = `/* .x{gap:1px} } */ .a{background:url("}{"); gap: 8px}`
    expect(read(css).rules).toEqual([
      {
        classes: ['a'],
        declarations: new Map([
          ['background', 'url("")'],
          ['gap', '8px'],
        ]),
      },
    ])
  })

  test('says whether :root declares Variables, in either spelling', () => {
    expect(read(':root{--colors--text:#000}').declaresVariables).toBe(true)
    expect(read(':root{--_color---ink:#000}').declaresVariables).toBe(true)
    expect(read(':root{color:red} .a{--x:1}').declaresVariables).toBe(false)
    expect(read('.a{gap:1px}').declaresVariables).toBe(false)
  })

  test('refuses a stylesheet past the length bound rather than reading part of it', () => {
    const result = readSiteStylesheet(' '.repeat(MAX_STYLESHEET_LENGTH + 1))
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('larger than') })
  })

  test('reads the pinned export’s site stylesheet, which declares no Variables (fact c5)', () => {
    const css = readFileSync(join(SAMPLES, 'site-export/css/lending-a1b2c3.webflow.css'), 'utf-8')
    const result = read(css)
    expect(result.declaresVariables).toBe(false)
    const vflex = result.rules.find((rule) => rule.classes.join('.') === 'w-layout-vflex')
    expect(vflex?.declarations.get('flex-direction')).toBe('column')
    const content = result.rules.find((rule) => rule.classes.join('.') === 'content')
    expect(content?.declarations.get('grid-row-gap')).toBe('98px')
  })

  test('reads the pinned Variables stylesheet as declaring them on :root', () => {
    const css = readFileSync(join(SAMPLES, 'variables-css/css/boat-library.webflow.css'), 'utf-8')
    expect(read(css).declaresVariables).toBe(true)
  })
})

describe('declarationsForClasses', () => {
  const { rules } = read('.a{gap:1rem;display:flex}.b{gap:2rem}.a.c{gap:3rem}.d{gap:4rem}')

  test('applies every rule the element carries all the classes of, a later one winning', () => {
    expect(declarationsForClasses(rules, ['b', 'a'])).toEqual(
      new Map([
        ['gap', '2rem'],
        ['display', 'flex'],
      ])
    )
    expect(declarationsForClasses(rules, ['a', 'c']).get('gap')).toBe('3rem')
  })

  test('applies nothing to an element no rule names', () => {
    expect(declarationsForClasses(rules, ['z'])).toEqual(new Map())
  })
})

describe('readSiteStylesheet, adversarial text', () => {
  // A shape rescanned to its end from every character is quadratic: a hundred
  // thousand of them would take seconds, a 4 MB file hours.
  test.each([
    ['a run of at-signs', '@'.repeat(400_000)],
    ['a run of brace-free text', 'a'.repeat(400_000)],
    ['a run of unclosed comment openers', '/*'.repeat(400_000)],
  ])('reads %s within the test timeout', (_label, css) => {
    expect(readSiteStylesheet(css)).toEqual({ ok: true, rules: [], declaresVariables: false })
  })

  test('still empties a closed comment, keeps an unclosed one, and reads the rules around them', () => {
    const read = readSiteStylesheet(
      '/* a { */ .x { gap: 1rem } /* .y { gap: 2rem } /* z */ .z{gap:3rem} /* open'
    )
    expect(read.ok && read.rules.map((rule) => rule.classes.join('.'))).toEqual(['x', 'z'])
  })
})
