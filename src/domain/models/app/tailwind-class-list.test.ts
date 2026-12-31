/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from './app'
import { TailwindClassListSchema, validateTailwindClassList } from './tailwind-class-list'

const decode = Schema.decodeUnknownSync(TailwindClassListSchema)

describe('TailwindClassListSchema — what stays legal', () => {
  test('accepts plain utilities, responsive variants, and both arbitrary-value syntaxes', () => {
    // GIVEN: a class list holding both arbitrary-value syntaxes
    const value = 'p-4 md:p-8 bg-[oklch(0.5_0.1_250)] text-(length:--sv-density-text)'

    // WHEN / THEN: it decodes unchanged — refusing arbitrary values wholesale
    // would refuse a legitimate colour or length.
    expect(decode(value)).toBe(value)
  })

  test('accepts `$var` substitution tokens', () => {
    // GIVEN: the documented template surface of ComponentPropsSchema
    // WHEN / THEN: substitution runs after decode, so a `$var` carries no
    // arbitrary segment here and must not be refused.
    expect(decode('text-$color bg-$bgColor max-w-$width')).toBe(
      'text-$color bg-$bgColor max-w-$width'
    )
  })

  test('accepts the empty string', () => {
    // GIVEN: `className: ''` — the caller saying "no extra classes"
    // WHEN / THEN: accepted, so the schema composes exactly where a raw string did
    expect(decode('')).toBe('')
  })

  test('accepts a container-query variant, whose `@` prefix is not `@import`', () => {
    // GIVEN: Tailwind's container-query syntax, which starts with the same `@`
    // WHEN / THEN: it carries no arbitrary segment and is untouched
    expect(decode('@md:p-4 @lg:grid-cols-3')).toBe('@md:p-4 @lg:grid-cols-3')
  })
})

describe('TailwindClassListSchema — the five refused constructs', () => {
  test('refuses `url(`, naming the token and pointing at `imagery` / a design token', () => {
    // GIVEN: an outbound asset fetch declared inside a styling field
    const value = 'rounded bg-[url(https://tracker.example/x.png)]'

    // WHEN: the class list is decoded
    // THEN: it is refused, and the message names the construct, quotes the
    // offending token back, and says where the asset belongs instead
    expect(() => decode(value)).toThrow(/url\(/)
    expect(validateTailwindClassList(value)).toBe(
      '`className` may not carry `url(` inside an arbitrary value (found in `bg-[url(https://tracker.example/x.png)]`). Reference an asset through `design.imagery` or a `design.*` token and use the generated utility instead.'
    )
  })

  test('refuses `url(` behind an arbitrary CSS PROPERTY, not only an arbitrary value', () => {
    // GIVEN: `[mask:url(x)]` — the property-shaped arbitrary syntax
    // WHEN / THEN: the segment scan reads the whole token, so the position of
    // `url(` inside the bracket does not matter
    expect(validateTailwindClassList('[mask:url(/mask.svg)]')).toContain('`url(`')
  })

  test('refuses `image-set(` behind a variant prefix', () => {
    // GIVEN: a variant-prefixed token, where the construct sits after `before:`
    // WHEN / THEN: refused — the utility name before the bracket is irrelevant
    expect(validateTailwindClassList("before:content-[image-set('a.png' 1x)]")).toContain(
      '`image-set(`'
    )
  })

  test('refuses `attr(`, pointing content back at the component props', () => {
    // GIVEN: a class list reading a DOM attribute into rendered content
    // WHEN / THEN: refused, and the remedy names the props that carry content
    expect(validateTailwindClassList('content-[attr(title)]')).toBe(
      "`className` may not carry `attr(` inside an arbitrary value (found in `content-[attr(title)]`). Content belongs in the component's own props (`content`, `children`), not in a class list. The one attribute a class may read is `data-label`, as `attr(data-label)`."
    )
  })

  test('admits `attr(data-label)`, the label the engine copies onto a control', () => {
    // GIVEN: a design reserving the width of a heavier current tab label
    // WHEN / THEN: the one admitted read decodes, in any letter case
    expect(validateTailwindClassList('after:content-[attr(data-label)] after:invisible')).toBe(true)
    expect(validateTailwindClassList('after:content-[ATTR(data-label)]')).toBe(true)
  })

  test('still refuses another attribute read beside the admitted one', () => {
    // GIVEN: the admitted read and a second one in the same segment
    // WHEN / THEN: the second is still refused
    expect(
      validateTailwindClassList('after:content-[attr(data-label)_attr(data-secret)]')
    ).toContain('`attr(`')
    expect(validateTailwindClassList('after:content-[attr(data-labels)]')).toContain('`attr(`')
  })

  test('refuses `expression(` and `@import` inside an arbitrary value', () => {
    // GIVEN: the script-executing and stylesheet-pulling constructs
    // WHEN / THEN: both refused
    expect(validateTailwindClassList('[width:expression(alert(1))]')).toContain('`expression(`')
    expect(validateTailwindClassList("[--x:@import_'a.css']")).toContain('`@import`')
  })

  test('reports the FIRST construct in table order when a token carries two', () => {
    // GIVEN: a token carrying both `@import` and `url(`
    // WHEN / THEN: exactly one message is produced, and which one is
    // deterministic — the author fixes the token, not a construct at a time
    expect(validateTailwindClassList("[--x:@import_url('a.css')]")).toContain('`url(`')
  })

  test('refuses regardless of case', () => {
    // GIVEN: `URL(` — CSS is case-insensitive for function names
    // WHEN / THEN: the check lowercases the segment, so casing is not an escape
    expect(validateTailwindClassList('bg-[URL(/x.png)]')).toContain('`url(`')
  })

  test('refuses the offending token even when legal classes surround it', () => {
    // GIVEN: one bad token in an otherwise ordinary list
    // WHEN / THEN: the whole list is refused and the message quotes only the
    // offending token, so the author knows which one to fix
    const message = validateTailwindClassList('p-4 bg-[url(/a.png)] text-sm')
    expect(message).toContain('`bg-[url(/a.png)]`')
    expect(message).not.toContain('text-sm')
  })
})

describe('validateTailwindClassList — the recorded gap', () => {
  test('a bare `url(` token with no arbitrary segment is NOT flagged', () => {
    // GIVEN: `url(` outside any bracket or paren-value syntax
    // WHEN / THEN: not flagged, because a token with no arbitrary segment
    // generates no CSS at all. This pins the documented scope of the check so a
    // future widening is a deliberate change rather than an accident.
    expect(validateTailwindClassList('urlx')).toBe(true)
  })
})

const characterSentence = (what: string, at: number, token: string): string =>
  `\`className\` may not carry a backslash, a semicolon, a brace or a control character (found ${what} at character ${at} of \`${token}\`). No class name holds one: write the class without it instead.`

const quoteSentence = (at: number, token: string): string =>
  `\`className\` may hold a double quote only around an attribute selector's value, as in \`[data-state="open"]\`, holding letters, digits, \`-\`, \`_\`, \`.\`, \`:\` or \`/\`, in a class without a single quote (found a double quote at character ${at} of \`${token}\`). Write the value in single quotes instead.`

const functionSentence = (needle: string, token: string): string =>
  `\`className\` may not carry \`${needle}\` inside an arbitrary value (found in \`${token}\`). Reference an asset through \`design.imagery\` or a \`design.*\` token and use the generated utility instead.`

const REFUSED = 'bg-[url(/a.avif)]'

const appWith = (component: Readonly<Record<string, unknown>>) => ({
  name: 'doors',
  tables: [{ id: 1, name: 'leads', fields: [{ id: 1, name: 'email', type: 'email' }] }],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Home', description: 'Doors' },
      components: [component],
    },
  ],
})

const refusalOf = (raw: unknown): string => {
  try {
    Schema.decodeUnknownSync(AppSchema)(raw)
    return ''
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

describe('validateTailwindClassList — the class rule of DEC-1543 A1', () => {
  test.each([
    '',
    'p-4 md:p-8',
    'bg-[oklch(0.5_0.1_250)]',
    'text-(length:--sv-density-text)',
    "font-['Georgia']",
    "content-['→']",
    'grid-cols-[repeat(3,minmax(0,1fr))]',
    '[&_li]:mt-2',
    '[mask-image:linear-gradient(red,blue)]',
    '[image-rendering:pixelated]',
    'text-$color',
    '[&~div_li[data-toc-level="1"]]:hidden',
    'data-[state="open"]:block',
    '[&_a[href^="/docs/"]]:underline',
    '[&[lang="fr-FR"]]:italic',
    '[&[title="été"]]:italic',
    '[&[data-step=""]]:hidden',
    '[&[data-x="a"][data-y="b"]]:hidden',
    "[&:is(span)]:before:content-['']",
    "*:[svg:not([class*='size-'])]:size-4",
  ])('accepts %p', (value) => {
    expect(validateTailwindClassList(value)).toBe(true)
  })

  test.each([
    ['bg-[u\\72l(/a.avif)]', 'a backslash', 6, 'bg-[u\\72l(/a.avif)]'],
    ['p-4\\', 'a backslash', 4, 'p-4\\'],
    ['[&[data-x="a\\b"]]:hidden', 'a backslash', 13, '[&[data-x="a\\b"]]:hidden'],
    ['[color:red;display:none]', 'a semicolon', 11, '[color:red;display:none]'],
    ['{p-4', 'an opening brace', 1, '{p-4'],
    ['[color:red}]', 'a closing brace', 11, '[color:red}]'],
    ['p-4\u0007', 'the control character U+0007', 4, 'p-4U+0007'],
    ['p-4\u007F', 'the control character U+007F', 4, 'p-4U+007F'],
  ] as const)('refuses %p in the first pass', (value, what, at, shown) => {
    expect(validateTailwindClassList(value)).toBe(characterSentence(what, at, shown))
  })

  test.each([
    ['content-["a"]', 10],
    ['[&[data-x=a"]]:hidden', 12],
    ['[&[data-x="a]]:hidden', 11],
    ['[&[data-x="a[b"]]:hidden', 11],
    ['[&[data-x="a\'b"]]:hidden', 11],
    ['[&[data-x="a"_i]]:hidden', 11],
    ['[&[data-x="a"]]:before:content-[\'\']', 11],
  ] as const)('refuses %p by the double quote at character %p', (value, at) => {
    expect(validateTailwindClassList(value)).toBe(quoteSentence(at, value))
  })

  test.each([
    ['bg-[url(/a.avif)]', 'url('],
    ['bg-[URL(/a.avif)]', 'url('],
    ['bg-[src(/a.avif)]', 'src('],
    ['bg-[SRC(/a.avif)]', 'src('],
    ['bg-[image(/a.avif)]', 'image('],
    ['bg-[Image(/a.avif)]', 'image('],
    ['bg-[-webkit-image-set(/a.avif_1x)]', 'image-set('],
    ['bg-[-webkit-cross-fade(/a.avif,/b.avif,50%)]', 'cross-fade('],
    ['bg-[-moz-element(#logo)]', 'element('],
  ] as const)('refuses %p by function, naming %p', (value, needle) => {
    expect(validateTailwindClassList(value)).toBe(functionSentence(needle, value))
  })
})

describe('AppSchema — every class list door holds the class rule', () => {
  test.each([
    [
      'a static table column',
      {
        type: 'table',
        tableHeaders: ['Service'],
        tableColumns: [{ className: REFUSED }],
        tableRows: [['Visit']],
      },
    ],
    [
      "a list entry's metadata",
      {
        type: 'list',
        dataSource: { table: 'leads' },
        listDisplay: {
          itemTemplate: {
            title: '$record.email',
            metadata: [{ field: 'email', className: REFUSED }],
          },
        },
      },
    ],
    [
      'a cell style rule',
      {
        type: 'table',
        dataSource: { table: 'leads' },
        columns: [{ field: 'email', cellStyle: [{ when: { eq: 'x' }, className: REFUSED }] }],
      },
    ],
    [
      "an object nested in a component's props",
      { type: 'button', props: { menu: { className: REFUSED } }, children: ['Book'] },
    ],
  ] as const)('refuses the class on %s, naming it', (_door, component) => {
    // GIVEN: a control of the same shape with a plain class decodes
    expect(refusalOf(appWith(JSON.parse(JSON.stringify(component).replace(REFUSED, 'p-4'))))).toBe(
      ''
    )
    // WHEN / THEN: the refused class is reported, quoted
    expect(refusalOf(appWith(component))).toContain(`found in \`${REFUSED}\``)
  })
})
