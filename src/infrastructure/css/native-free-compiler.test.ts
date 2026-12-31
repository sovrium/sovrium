/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { OPERATOR_CONSOLE_APP_NAME } from '@/domain/models/app/admin/admin-data-nav'
import {
  BUILTIN_CSS_CANDIDATES,
  COMPONENT_CSS_GROUPS,
  CORE_CSS_CANDIDATES,
} from '@/infrastructure/css/generated-css-assets.generated'
import {
  MINIMAL_FALLBACK_CSS,
  collectAppCandidates,
  compileBuiltinCSSNativeFree,
  compileCSSNativeFree,
  extractClassTokens,
  resolveCandidatesWith,
  resolveNativeFreeCandidates,
} from './native-free-compiler'
import type { App } from '@/domain/models/app'

const builtin = new Set<string>(BUILTIN_CSS_CANDIDATES)
const sorted = (list: readonly string[]): readonly string[] => [...list].toSorted()
/** Every class the generator attributes to a group naming `type`. */
const groupsFor = (type: string): readonly string[] =>
  COMPONENT_CSS_GROUPS.filter((group) => group.types.includes(type)).flatMap(
    (group) => group.classes
  )
/** A config reader that crashes, for the fallback tests. */
const boom = (): never => {
  throw new Error('unreadable config')
}
/** A rule selecting exactly `.token`, not `.token-x` or `.token\.5`. */
const hasRule = (css: string, token: string): boolean =>
  new RegExp(`\\.${token}(?![\\w\\\\-])`).test(css)
/** A one-page app whose only page draws `components`. */
const textPage = (components: readonly unknown[]): App =>
  ({ name: 'narrowed', pages: [{ path: '/', components }] }) as unknown as App
/** The classes of the groups attributed to `type` ALONE: no component brings them. */
const onlyFor = (type: string): readonly string[] =>
  COMPONENT_CSS_GROUPS.filter(
    (group) => group.types.length === 1 && group.types[0] === type
  ).flatMap((group) => group.classes)

describe('native-free CSS compiler', () => {
  describe('extractClassTokens', () => {
    test('splits a class string on whitespace', () => {
      expect(extractClassTokens('flex items-center gap-2')).toEqual([
        'flex',
        'items-center',
        'gap-2',
      ])
    })

    test('drops empty tokens from surrounding and collapsed whitespace', () => {
      expect(extractClassTokens('  flex   gap-2  ')).toEqual(['flex', 'gap-2'])
    })

    test('handles tabs and newlines as separators', () => {
      expect(extractClassTokens('flex\titems-center\ngap-2')).toEqual([
        'flex',
        'items-center',
        'gap-2',
      ])
    })

    test('drops $-interpolation placeholder tokens', () => {
      // `text-$titleColor` is resolved at render time — not a literal utility.
      expect(extractClassTokens('text-$titleColor bg-blue-500 $color')).toEqual(['bg-blue-500'])
    })

    test('drops a token that leaves a quote open', () => {
      expect(extractClassTokens("text-[37px] font-semibold' mt-2")).toEqual(['text-[37px]', 'mt-2'])
    })

    test('keeps an arbitrary value whose quotes are balanced', () => {
      expect(extractClassTokens("content-['x'] bg-[url('/a.png')]")).toEqual([
        "content-['x']",
        "bg-[url('/a.png')]",
      ])
    })

    test('returns an empty array for an empty or whitespace-only string', () => {
      expect(extractClassTokens('')).toEqual([])
      expect(extractClassTokens('   \n\t ')).toEqual([])
    })
  })

  describe('collectAppCandidates — only what the class rule accepts', () => {
    test('drops every token the class rule refuses, whatever key it came from', () => {
      const app = {
        pages: [
          {
            props: {
              menu: { class: 'p-4 content-["a"] [color:red;x:y] {p-2 u\\72l x\u0007' },
            },
          },
        ],
      } as unknown as App
      expect(collectAppCandidates(app)).toEqual(['p-4'])
    })

    test('keeps a quoted attribute value', () => {
      const app = {
        pages: [{ props: { className: '[&~div_li[data-toc-level="1"]]:hidden' } }],
      } as unknown as App
      expect(collectAppCandidates(app)).toEqual(['[&~div_li[data-toc-level="1"]]:hidden'])
    })

    test("keeps a form's image of this site", () => {
      const app = {
        forms: [{ name: 'intake', className: "bg-[url('/brand/paper.avif')]" }],
      } as unknown as App
      expect(collectAppCandidates(app)).toContain("bg-[url('/brand/paper.avif')]")
    })
  })

  describe('resolveNativeFreeCandidates', () => {
    test('includes the build-time builtin candidates', () => {
      const candidates = resolveNativeFreeCandidates()
      // The build-time scan covers the Sovrium source tree; it is never empty.
      expect(candidates.length).toBeGreaterThan(100)
    })

    test('includes className tokens authored in the app config', () => {
      const app = {
        pages: [{ body: [{ component: 'text', props: { className: 'rotate-45 underline' } }] }],
      } as unknown as App

      const candidates = resolveNativeFreeCandidates(app)

      expect(candidates).toContain('rotate-45')
      expect(candidates).toContain('underline')
    })

    test('collects className from deeply nested components and arrays', () => {
      const app = {
        pages: [
          {
            body: [
              {
                component: 'container',
                children: [{ component: 'text', props: { className: 'deeply-nested-class' } }],
              },
            ],
          },
        ],
      } as unknown as App

      expect(resolveNativeFreeCandidates(app)).toContain('deeply-nested-class')
    })

    test('also collects the `class` property, not only `className`', () => {
      const app = { pages: [{ props: { class: 'plain-class-attr' } }] } as unknown as App
      expect(resolveNativeFreeCandidates(app)).toContain('plain-class-attr')
    })

    test('dedups candidates (no duplicate entries)', () => {
      const app = {
        pages: [{ props: { className: 'flex flex' } }, { props: { className: 'flex' } }],
      } as unknown as App

      const candidates = resolveNativeFreeCandidates(app)
      const flexCount = candidates.filter((c) => c === 'flex').length

      expect(flexCount).toBe(1)
    })

    test('works with no app config', () => {
      expect(resolveNativeFreeCandidates(undefined).length).toBeGreaterThan(100)
    })

    test('collects arbitrary-value utilities verbatim (brackets preserved)', () => {
      // Arbitrary grids/widths CANNOT be safelisted (open-ended), so the
      // collector is the only path that reaches the engine for them.
      const app = {
        pages: [
          {
            body: [
              {
                component: 'container',
                props: { className: 'grid-cols-[5rem_1fr_8rem_6rem_10rem]' },
              },
              { component: 'text', props: { className: 'max-w-[65ch]' } },
            ],
          },
        ],
      } as unknown as App

      const candidates = resolveNativeFreeCandidates(app)

      expect(candidates).toContain('grid-cols-[5rem_1fr_8rem_6rem_10rem]')
      expect(candidates).toContain('max-w-[65ch]')
    })

    test('collects className tokens from a page-level container wrapper', () => {
      // The design-system reference pages put their layout utilities
      // (max-w-6xl, p-8, mx-auto) on the top-level `main` container's props,
      // not on a leaf. Guard that the wrapper className is collected too.
      const app = {
        pages: [
          {
            components: [
              {
                type: 'container',
                element: 'main',
                props: { className: 'p-8 max-w-6xl mx-auto' },
                children: [],
              },
            ],
          },
        ],
      } as unknown as App

      const candidates = resolveNativeFreeCandidates(app)

      expect(candidates).toContain('max-w-6xl')
      expect(candidates).toContain('mx-auto')
    })
  })

  describe('resolveNativeFreeCandidates — narrowed to the declared component types', () => {
    test('no app is the core set alone, the stylesheet of a config declaring nothing', () => {
      expect(resolveNativeFreeCandidates(undefined)).toEqual(
        sorted([...new Set(CORE_CSS_CANDIDATES)])
      )
      expect(resolveNativeFreeCandidates(undefined)).toEqual(
        resolveNativeFreeCandidates(textPage([]))
      )
    })

    test('a text-only app gets strictly fewer candidates than the built-in set, all of them in it', () => {
      const candidates = resolveNativeFreeCandidates(textPage([{ type: 'text', content: 'Hi' }]))
      expect(candidates.length).toBeLessThan(BUILTIN_CSS_CANDIDATES.length)
      expect(candidates.every((token) => builtin.has(token))).toBe(true)
      expect(candidates).toEqual(sorted(candidates))
    })

    test('the core set is always offered, and a declared table pulls the table groups', () => {
      const text = new Set(resolveNativeFreeCandidates(textPage([{ type: 'text' }])))
      const table = new Set(
        resolveNativeFreeCandidates(textPage([{ type: 'table', dataSource: { table: 't' } }]))
      )
      expect(CORE_CSS_CANDIDATES.every((token) => text.has(token) && table.has(token))).toBe(true)
      const tableOnly = groupsFor('table').filter((token) => !text.has(token))
      expect(tableOnly.length).toBeGreaterThan(0)
      expect(tableOnly.every((token) => table.has(token))).toBe(true)
    })

    test('a declared type no group names (`section`) adds nothing beyond the core set', () => {
      const core = resolveNativeFreeCandidates(textPage([]))
      expect(resolveNativeFreeCandidates(textPage([{ type: 'section', children: [] }]))).toEqual(
        core
      )
    })

    test('declared `forms` count as the form type: the form-field controls ship only then', () => {
      const probe = '[&>input]:inset-0'
      expect(groupsFor('form')).toContain(probe)
      expect(resolveNativeFreeCandidates(textPage([{ type: 'text' }]))).not.toContain(probe)
      const hosted = {
        ...textPage([{ type: 'text' }]),
        forms: [{ id: 1, name: 'request', fields: [] }],
      } as unknown as App
      expect(resolveNativeFreeCandidates(hosted)).toContain(probe)
    })

    test('a crud delete button ships the classes of the crud-form island it mounts', () => {
      // The pending caption (spinner beside the word) is aligned by `align-top`;
      // without it the busy button grows taller than at rest.
      const probe = 'align-top'
      expect(resolveNativeFreeCandidates(textPage([{ type: 'text' }]))).not.toContain(probe)
      const app = textPage([
        { type: 'button', action: { type: 'crud', operation: 'delete', table: 't' } },
      ])
      expect(resolveNativeFreeCandidates(app)).toContain(probe)
    })

    test('a class the app authors is kept, even outside every group', () => {
      const app = textPage([{ type: 'text', props: { className: 'rotate-[13deg]' } }])
      expect(resolveNativeFreeCandidates(app)).toContain('rotate-[13deg]')
    })

    test('a type declared only inside a reusable component template counts', () => {
      const app = {
        name: 'templated',
        components: [{ name: 'plan-tabs', type: 'tabs', panels: [] }],
        pages: [{ path: '/', components: [{ component: 'plan-tabs' }] }],
      } as unknown as App
      const candidates = new Set(resolveNativeFreeCandidates(app))
      expect(groupsFor('tabs').every((token) => candidates.has(token))).toBe(true)
    })

    test('the operator console is served the whole built-in set, plus its own classes', () => {
      const console = {
        name: OPERATOR_CONSOLE_APP_NAME,
        pages: [
          { path: '/', components: [{ type: 'text', props: { className: 'rotate-[7deg]' } }] },
        ],
      } as unknown as App
      const candidates = resolveNativeFreeCandidates(console)
      expect(BUILTIN_CSS_CANDIDATES.every((token) => candidates.includes(token))).toBe(true)
      expect(candidates).toContain('rotate-[7deg]')
    })

    test('a config whose types cannot be read is served the whole built-in set', () => {
      const unresolved = textPage([{ $ref: 'nowhere' }])
      expect(resolveNativeFreeCandidates(unresolved)).toEqual(BUILTIN_CSS_CANDIDATES)
      const templated = textPage([{ type: '$kind' }])
      expect(resolveNativeFreeCandidates(templated)).toEqual(BUILTIN_CSS_CANDIDATES)
    })

    test('the result is memoised per App instance', () => {
      const app = textPage([{ type: 'text' }])
      expect(resolveNativeFreeCandidates(app)).toBe(resolveNativeFreeCandidates(app))
    })
  })

  describe('resolveNativeFreeCandidates — page features', () => {
    const plain = new Set(resolveNativeFreeCandidates(textPage([{ type: 'text' }])))

    test('a markdown page is sent the markdown article classes, a plain page is not', () => {
      const markdownOnly = onlyFor('page:markdown')
      expect(markdownOnly.length).toBeGreaterThan(0)
      expect(markdownOnly.some((token) => plain.has(token))).toBe(false)
      const app = {
        name: 'notes',
        pages: [{ path: '/', markdown: { content: '# Notes' } }],
      } as unknown as App
      const candidates = new Set(resolveNativeFreeCandidates(app))
      expect(groupsFor('page:markdown').every((token) => candidates.has(token))).toBe(true)
    })

    test('a presence page is sent the presence indicator classes, a plain page is not', () => {
      const presence = groupsFor('page:presence').filter((token) => !plain.has(token))
      expect(presence.length).toBeGreaterThan(0)
      const app = {
        name: 'live',
        pages: [{ path: '/', presence: true, components: [] }],
      } as unknown as App
      const candidates = new Set(resolveNativeFreeCandidates(app))
      expect(presence.every((token) => candidates.has(token))).toBe(true)
    })
  })

  describe('resolveCandidatesWith — a failed read falls back to the larger output', () => {
    const app = textPage([{ type: 'text', props: { className: 'rotate-[17deg]' } }])

    test('a component-type reader that throws yields the whole built-in set plus the app classes', () => {
      const candidates = resolveCandidatesWith(app, {
        componentTypes: boom,
        featureTypes: () => new Set(),
      })
      expect(BUILTIN_CSS_CANDIDATES.every((token) => candidates.includes(token))).toBe(true)
      expect(candidates).toContain('rotate-[17deg]')
    })

    test('a feature reader that throws yields the whole built-in set too', () => {
      const candidates = resolveCandidatesWith(app, {
        componentTypes: () => new Set(['text']),
        featureTypes: boom,
      })
      expect(candidates.length).toBeGreaterThanOrEqual(BUILTIN_CSS_CANDIDATES.length)
      expect(candidates).toContain('rotate-[17deg]')
    })
  })

  describe('compileCSSNativeFree', () => {
    test('compiles source CSS into real CSS with @layer structure', async () => {
      const source = `@import 'tailwindcss';\n@theme { --color-primary: #ff5733; }`

      const result = await Effect.runPromise(compileCSSNativeFree(source))

      expect(result.css.length).toBeGreaterThan(0)
      expect(result.css).toContain('@layer')
      expect(result.timestamp).toBeGreaterThan(0)
    })

    test('preserves @theme tokens from the source CSS', async () => {
      const source = `@import 'tailwindcss';\n@theme { --color-primary: #ff5733; }`

      const result = await Effect.runPromise(compileCSSNativeFree(source))

      expect(result.css).toContain('--color-primary')
    })

    test('emits utilities for candidates authored in app className props', async () => {
      const source = `@import 'tailwindcss';`
      const app = {
        pages: [{ body: [{ component: 'text', props: { className: 'rotate-45' } }] }],
      } as unknown as App

      const result = await Effect.runPromise(compileCSSNativeFree(source, app))

      expect(result.css).toMatch(/\.rotate-45(?![\w-])/)
    })

    test('emits CSS for an arbitrary-value utility authored in app className', async () => {
      // The native-free engine is candidate-driven: an arbitrary grid template
      // must be collected AND emitted.
      const source = `@import 'tailwindcss';`
      const app = {
        pages: [
          {
            body: [
              {
                component: 'container',
                props: { className: 'grid-cols-[5rem_1fr_8rem_6rem_10rem]' },
              },
            ],
          },
        ],
      } as unknown as App

      const result = await Effect.runPromise(compileCSSNativeFree(source, app))

      // Tailwind expands the underscores to spaces in the emitted grid template.
      expect(result.css).toContain('5rem 1fr 8rem 6rem 10rem')
    })

    test('fails with CSSCompilationError on an unresolvable @import', async () => {
      const source = `@import 'no-such-stylesheet';`

      const exit = await Effect.runPromiseExit(compileCSSNativeFree(source))

      expect(Exit.isFailure(exit)).toBe(true)
    })
  })

  describe('compileBuiltinCSSNativeFree', () => {
    /** Plain-word classes of the `table` group alone: never in the core set. */
    const tableOnly = onlyFor('table').filter(
      (token) => /^[a-z][a-z0-9-]*$/.test(token) && !CORE_CSS_CANDIDATES.includes(token)
    )

    test('compiles the whole built-in set, which the app-free compile does not', async () => {
      const source = `@import 'tailwindcss';`

      const [builtinCss, genericCss] = await Promise.all([
        Effect.runPromise(compileBuiltinCSSNativeFree(source)),
        Effect.runPromise(compileCSSNativeFree(source)),
      ])

      expect(tableOnly.length).toBeGreaterThan(0)
      const inBuiltin = tableOnly.filter((token) => hasRule(builtinCss.css, token))
      expect(inBuiltin.length).toBeGreaterThan(0)
      expect(inBuiltin.filter((token) => hasRule(genericCss.css, token))).toEqual([])
      expect(builtinCss.css.length).toBeGreaterThan(genericCss.css.length)
    })

    test('leaves the app-free candidate list at the core set', () => {
      expect(resolveNativeFreeCandidates()).toEqual(sorted(CORE_CSS_CANDIDATES))
    })

    test('fails with CSSCompilationError on an unresolvable @import', async () => {
      const exit = await Effect.runPromiseExit(
        compileBuiltinCSSNativeFree(`@import 'no-such-stylesheet';`)
      )

      expect(Exit.isFailure(exit)).toBe(true)
    })
  })

  describe('MINIMAL_FALLBACK_CSS', () => {
    test('is a non-empty CSS string with a basic reset', () => {
      expect(MINIMAL_FALLBACK_CSS.length).toBeGreaterThan(0)
      expect(MINIMAL_FALLBACK_CSS).toContain('box-sizing')
    })
  })
})
