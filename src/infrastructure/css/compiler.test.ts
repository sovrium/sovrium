/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { withOperatorDesignCascade } from '@/domain/models/app/design/console-design-cascade'
import { clearCSSCache, stampPrecompiledCSS } from './cache/css-cache-service'
import {
  acceptsPrecompiledStamp,
  compileCSS,
  compileCSSRaw,
  inlineSourceDirective,
} from './compiler'
import { withDesignSystemScope } from './design-system-scope'
import { MINIMAL_FALLBACK_CSS } from './native-free-compiler'
import { precompiledStampOf } from './versioned-css-path'
import type { App } from '@/domain/models/app'
import type { Density } from '@/domain/models/app/design/density'

// Keep this file's compiles in a scratch compile cache, never the user's own
// cache directory, and remove it afterwards.
const previousCacheDir = process.env.SOVRIUM_TAILWIND_CACHE_DIR
const compileCacheDir = mkdtempSync(join(tmpdir(), 'sovrium-compiler-test-cache-'))
process.env.SOVRIUM_TAILWIND_CACHE_DIR = compileCacheDir
afterAll(() => {
  if (previousCacheDir === undefined) delete process.env.SOVRIUM_TAILWIND_CACHE_DIR
  else process.env.SOVRIUM_TAILWIND_CACHE_DIR = previousCacheDir
  rmSync(compileCacheDir, { recursive: true, force: true })
})

const appWith = (design: App['design']): App => ({
  name: 'Test App',
  description: 'Test',
  languages: {
    default: 'en',
    supported: [{ code: 'en', locale: 'en-US', label: 'English' }] as const,
  },
  pages: [],
  design,
})

describe('CSS Compiler', () => {
  describe('compileCSS', () => {
    test('compiles CSS without theme', async () => {
      const program = Effect.gen(function* () {
        const result = yield* compileCSS()
        return result
      })

      const result = await Effect.runPromise(program)

      expect(result).toBeDefined()
      expect(result.css).toBeDefined()
      expect(typeof result.css).toBe('string')
      expect(result.css.length).toBeGreaterThan(0)
      expect(result.timestamp).toBeGreaterThan(0)
    })

    test('compiled CSS includes Tailwind base styles', async () => {
      const program = Effect.gen(function* () {
        const result = yield* compileCSS()
        return result
      })

      const result = await Effect.runPromise(program)

      // Tailwind base styles should be present
      // v4.1.17 output format varies (minified: `*,:before,:after` or formatted: `*, ::before, ::after`)
      expect(
        result.css.includes('*,:before,:after') || result.css.includes('*, ::before, ::after')
      ).toBe(true)
      expect(result.css).toContain('box-sizing')
    })

    test('compiles CSS with theme colors', async () => {
      const app: App = {
        name: 'Test App',
        description: 'Test',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English' }] as const,
        },
        pages: [],
        design: {
          colors: {
            primary: '#3b82f6',
            secondary: '#8b5cf6',
            accent: '#10b981',
          },
        },
      }

      const program = Effect.gen(function* () {
        const result = yield* compileCSS(app)
        return result
      })

      const result = await Effect.runPromise(program)

      expect(result.css).toContain('--color-primary')
      expect(result.css).toContain('#3b82f6')
      expect(result.css).toContain('--color-secondary')
      expect(result.css).toContain('#8b5cf6')
      expect(result.css).toContain('--color-accent')
      expect(result.css).toContain('#10b981')
    })

    test('compiles CSS with theme fonts', async () => {
      const app: App = {
        name: 'Test App',
        description: 'Test',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English' }] as const,
        },
        pages: [],
        design: {
          typeScale: {
            families: {
              sans: {
                family: 'Inter',
                fallback: 'system-ui, sans-serif',
              },
              mono: {
                family: 'Fira Code',
                fallback: 'monospace',
              },
            },
          },
        },
      }

      const program = Effect.gen(function* () {
        const result = yield* compileCSS(app)
        return result
      })

      const result = await Effect.runPromise(program)

      expect(result.css).toContain('--font-sans')
      expect(result.css).toContain('Inter')
      expect(result.css).toContain('--font-mono')
      expect(result.css).toContain('Fira Code')
    })

    test('compiles CSS with theme spacing', async () => {
      const app: App = {
        name: 'Test App',
        description: 'Test',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English' }] as const,
        },
        pages: [],
        design: {
          spacing: {
            xs: '0.25rem',
            sm: '0.5rem',
            md: '1rem',
            lg: '2rem',
            xl: '4rem',
          },
        },
      }

      const program = Effect.gen(function* () {
        const result = yield* compileCSS(app)
        return result
      })

      const result = await Effect.runPromise(program)

      expect(result.css).toContain('--spacing-xs')
      expect(result.css).toContain('0.25rem')
      expect(result.css).toContain('--spacing-md')
      expect(result.css).toContain('1rem')
    })

    test('compiles CSS with theme border radius', async () => {
      const app: App = {
        name: 'Test App',
        description: 'Test',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English' }] as const,
        },
        pages: [],
        design: {
          radius: {
            none: '0',
            sm: '0.125rem',
            md: '0.375rem',
            lg: '0.5rem',
          },
        },
      }

      const program = Effect.gen(function* () {
        const result = yield* compileCSS(app)
        return result
      })

      const result = await Effect.runPromise(program)

      expect(result.css).toContain('--radius-none')
      expect(result.css).toContain('--radius-sm')
      expect(result.css).toContain('--radius-md')
      expect(result.css).toContain('0.375rem')
    })

    test('compiles CSS with theme shadows', async () => {
      const app: App = {
        name: 'Test App',
        description: 'Test',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English' }] as const,
        },
        pages: [],
        design: {
          elevation: {
            sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
            md: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
            lg: '0 10px 15px -3px rgb(0 0 0 / 0.1)',
          },
        },
      }

      const program = Effect.gen(function* () {
        const result = yield* compileCSS(app)
        return result
      })

      const result = await Effect.runPromise(program)

      expect(result.css).toContain('--shadow-sm')
      expect(result.css).toContain('--shadow-md')
      expect(result.css).toContain('--shadow-lg')
    })

    test('compiles CSS with theme breakpoints', async () => {
      const app: App = {
        name: 'Test App',
        description: 'Test',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English' }] as const,
        },
        pages: [],
        design: {
          breakpoints: {
            sm: '640px',
            md: '768px',
            lg: '1024px',
            xl: '1280px',
          },
        },
      }

      const program = Effect.gen(function* () {
        const result = yield* compileCSS(app)
        return result
      })

      const result = await Effect.runPromise(program)

      expect(result.css).toContain('--breakpoint-sm')
      expect(result.css).toContain('640px')
      expect(result.css).toContain('--breakpoint-md')
      expect(result.css).toContain('768px')
    })

    test('compiles CSS with theme animations', async () => {
      const app: App = {
        name: 'Test App',
        description: 'Test',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English' }] as const,
        },
        pages: [],
        design: {
          motion: {
            animations: {
              'fade-in': {
                keyframes: {
                  '0%': { opacity: '0' },
                  '100%': { opacity: '1' },
                },
                duration: '300ms',
                easing: 'ease-in',
              },
            },
          },
        },
      }

      const program = Effect.gen(function* () {
        const result = yield* compileCSS(app)
        return result
      })

      const result = await Effect.runPromise(program)

      expect(result.css).toContain('fade-in')
      expect(result.css).toContain('opacity')
    })

    test('caches compiled CSS for same theme', async () => {
      const app: App = {
        name: 'Test App',
        description: 'Test',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English' }] as const,
        },
        pages: [],
        design: {
          colors: {
            primary: '#3b82f6',
          },
        },
      }

      const program = Effect.gen(function* () {
        const result1 = yield* compileCSS(app)
        const result2 = yield* compileCSS(app)
        return { result1, result2 }
      })

      const { result1, result2 } = await Effect.runPromise(program)

      // Same app config should return cached result with same timestamp
      expect(result1.timestamp).toBe(result2.timestamp)
      expect(result1.css).toBe(result2.css)
    })

    test('compiles different CSS for different themes', async () => {
      const app1: App = {
        name: 'Test App 1',
        description: 'Test',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English' }] as const,
        },
        pages: [],
        design: {
          colors: {
            primary: '#3b82f6',
          },
        },
      }

      const app2: App = {
        name: 'Test App 2',
        description: 'Test',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English' }] as const,
        },
        pages: [],
        design: {
          colors: {
            primary: '#8b5cf6',
          },
        },
      }

      const program = Effect.gen(function* () {
        const result1 = yield* compileCSS(app1)
        const result2 = yield* compileCSS(app2)
        return { result1, result2 }
      })

      const { result1, result2 } = await Effect.runPromise(program)

      // Different themes should produce different CSS
      expect(result1.css).not.toBe(result2.css)
      expect(result1.css).toContain('#3b82f6')
      expect(result2.css).toContain('#8b5cf6')
    })

    test('compiles CSS with complete theme configuration', async () => {
      const app: App = {
        name: 'Test App',
        description: 'Test',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English' }] as const,
        },
        pages: [],
        design: {
          colors: {
            primary: '#3b82f6',
            secondary: '#8b5cf6',
          },
          typeScale: {
            families: {
              sans: {
                family: 'Inter',
                fallback: 'system-ui',
              },
            },
          },
          spacing: {
            sm: '0.5rem',
            md: '1rem',
          },
          radius: {
            sm: '0.125rem',
            md: '0.375rem',
          },
          elevation: {
            sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
          },
          breakpoints: {
            sm: '640px',
            md: '768px',
          },
        },
      }

      const program = Effect.gen(function* () {
        const result = yield* compileCSS(app)
        return result
      })

      const result = await Effect.runPromise(program)

      // Verify all theme tokens are present
      expect(result.css).toContain('--color-primary')
      expect(result.css).toContain('--font-sans')
      expect(result.css).toContain('--spacing-sm')
      expect(result.css).toContain('--radius-sm')
      expect(result.css).toContain('--shadow-sm')
      expect(result.css).toContain('--breakpoint-sm')
    })
  })

  describe('default token layer (V1_TOKEN_LAYER)', () => {
    const baseApp = (design: App['design']): App => ({
      name: 'Test App',
      description: 'Test',
      languages: {
        default: 'en',
        supported: [{ code: 'en', locale: 'en-US', label: 'English' }] as const,
      },
      pages: [],
      design,
    })

    // The canonical role-token utilities the default layer must always mint,
    // even with zero theme configuration.
    const CANONICAL_RULES = [
      '.bg-background',
      '.text-foreground',
      '.text-muted-foreground',
      '.bg-primary',
      '.text-primary-foreground',
      '.bg-error-bg',
      '.text-error-fg',
      '.ring-ring',
      '.border-border',
    ] as const

    test('zero-config compile mints the full canonical token-utility set', async () => {
      const result = await Effect.runPromise(compileCSS())
      for (const rule of CANONICAL_RULES) {
        expect(result.css).toContain(rule)
      }
    })

    test('zero-config compile ships the v1 dark cascade', async () => {
      const result = await Effect.runPromise(compileCSS())
      expect(result.css).toContain("html:is(.dark, [data-theme='dark'])")
      // v1 light neutral-50 token is declared (proves the v1 layer, not the
      // floor's `#fafafa`)
      expect(result.css).toContain('--sv-neutral-50: oklch(0.985 0 0)')
    })

    test("baseline:'replace' still mints the full canonical token-utility set", async () => {
      const result = await Effect.runPromise(compileCSS(baseApp({ baseline: 'replace' })))
      for (const rule of CANONICAL_RULES) {
        expect(result.css).toContain(rule)
      }
    })

    test("baseline:'replace' emits the neutral floor (grayscale, no v1 warm oklch ramp)", async () => {
      const result = await Effect.runPromise(compileCSS(baseApp({ baseline: 'replace' })))
      // neutral floor grayscale value present, as the --sv-neutral-50 root token
      expect(result.css).toContain('--sv-neutral-50: #fafafa')
      // v1's warm neutral-50 oklch must be ABSENT as a :root token declaration under
      // replace. (It survives only as an inert var() fallback inside arbitrary-value
      // island utilities — e.g. `.bg-[var(--sv-bg-inset,oklch(0.985 0.003 75))]` — where the
      // floor's --sv-* root override wins, so it is never rendered. Asserting on the
      // bare value would falsely trip on those fallbacks; assert on the declaration.)
      expect(result.css).not.toContain('--sv-neutral-50: oklch(0.985 0.003 75)')
      // still ships a dark cascade
      expect(result.css).toContain("html:is(.dark, [data-theme='dark'])")
    })

    test('author theme color still wins via the alias bridge late-binding', async () => {
      const result = await Effect.runPromise(
        compileCSS(baseApp({ colors: { primary: '#16a34a' } }))
      )
      // author primary registered by the @theme color generator
      expect(result.css).toContain('#16a34a')
      // and canonical utilities still present
      expect(result.css).toContain('.bg-primary')
    })
  })
  describe('density ladder (design.density)', () => {
    const LADDER: Density = {
      steps: {
        compact: { rowY: '3px', controlH: '26px', buttonH: '22px', gap: '5px', text: '10px' },
        cozy: { rowY: '9px', controlH: '33px', buttonH: '29px', gap: '11px', text: '0.8125rem' },
        roomy: { rowY: '17px', controlH: '45px', buttonH: '37px', gap: '21px', text: '1rem' },
      },
    }

    /**
     * The recipes read `py-(--sv-density-row-y)` unconditionally, so an app
     * that declares nothing must still get a row padding — 5px, the platform
     * default. Without this the default table renders
     * with zero vertical padding.
     */
    test('zero-config compile ships the platform ladder', async () => {
      const result = await Effect.runPromise(compileCSS())
      expect(result.css).toContain('--sv-density-row-y: 5px')
      expect(result.css).toContain('--sv-density-control-h: 36px')
      expect(result.css).toContain('--sv-density-button-h: 28px')
      expect(result.css).toContain('--sv-density-gap: 7px')
      expect(result.css).toContain('--sv-density-text: 11px')
      expect(result.css).toContain("[data-density='roomy']")
    })

    /**
     * A replaced baseline defines the same canonical token set as the v1 layer
     * — density included. Missing it there is not a styling regression but a
     * layout collapse, since the row-padding var would resolve to nothing.
     */
    test("baseline:'replace' ships the ladder too", async () => {
      const result = await Effect.runPromise(
        compileCSS({
          name: 'Test App',
          description: 'Test',
          languages: {
            default: 'en',
            supported: [{ code: 'en', locale: 'en-US', label: 'English' }] as const,
          },
          pages: [],
          design: { baseline: 'replace' },
        })
      )
      expect(result.css).toContain('--sv-density-row-y: 5px')
    })

    /**
     * The author's ladder is emitted after the platform's and ties with it on
     * specificity, so it wins on source order. Asserting the LAST occurrence
     * is what makes this a cascade assertion rather than a presence one: both
     * values are in the stylesheet, and only the order decides.
     */
    test('an authored ladder overrides the platform default at :root', async () => {
      const result = await Effect.runPromise(compileCSS(appWith({ density: LADDER })))
      expect(result.css.lastIndexOf('--sv-density-row-y: 3px')).toBeGreaterThan(
        result.css.lastIndexOf('--sv-density-row-y: 5px')
      )
      expect(result.css).toContain('--sv-density-text: 10px')
      // The field height and the small-button height override independently:
      // a compile that carried one and inherited the other would draw the
      // author's fields against the platform's buttons.
      expect(result.css.lastIndexOf('--sv-density-control-h: 26px')).toBeGreaterThan(
        result.css.lastIndexOf('--sv-density-control-h: 36px')
      )
      expect(result.css.lastIndexOf('--sv-density-button-h: 22px')).toBeGreaterThan(
        result.css.lastIndexOf('--sv-density-button-h: 28px')
      )
      // …and the author's non-default steps replace the platform's.
      expect(result.css).toContain('--sv-density-row-y: 17px')
    })

    /**
     * The pre-compiled stylesheet is built with NO app, so it carries the
     * platform ladder only. Serving it to an app that declared its own would
     * make `design.density` decode, validate, and change nothing.
     */
    test('an app declaring a ladder is not served the app-agnostic stylesheet', () => {
      expect(acceptsPrecompiledStamp(precompiledStampOf(), appWith({ density: LADDER }))).toBe(
        false
      )
    })

    test('an app declaring no ladder keeps the pre-compiled fast path', () => {
      expect(acceptsPrecompiledStamp(precompiledStampOf(), appWith(undefined))).toBe(true)
      expect(acceptsPrecompiledStamp(precompiledStampOf(), undefined)).toBe(true)
    })
  })
})

/**
 * The operator's design cascade, composed with the pre-compiled fast path.
 *
 * Each half is already pinned on its own: `console-design-cascade.test.ts`
 * asserts that an operator declaring nothing gets the preset back UNCHANGED,
 * and the block above asserts that a declared design key takes an app off the
 * app-agnostic stylesheet. This block asserts the COMPOSITION, the rule that
 * matters — the console loses the fast path only when the operator really did
 * declare something.
 *
 * Both directions can break silently. Make the cascade unconditionally build a
 * fresh object (`design: { ...preset.design, ...cascaded }` with no early
 * return) and every undesigned instance in the world starts compiling its
 * console at runtime, at a few hundred milliseconds a boot, with every existing
 * test still green. Drop `components` back out of
 * `designKeepsAppOffThePrecompiledFile` and an operator's declared component
 * classes go silently inert on the console instead.
 *
 * The seam under test is `withOperatorDesignCascade` -> `acceptsPrecompiledStamp`
 * under the generic stamp.
 * `buildMount` wraps it with the href and base-path rewrites, which the
 * predicate does not read, so going through the use-case would add an
 * application-layer import and assert nothing more.
 */
describe('operator design cascade x pre-compiled fast path', () => {
  /** The embedded console preset: no theme, no design, no authored classes. */
  const preset = appWith(undefined)

  test('an operator declaring no design leaves the console on the fast path', () => {
    const consoleApp = withOperatorDesignCascade(preset, appWith(undefined))
    // Returned by reference — the identity that keeps the console's bytes, its
    // compile-cache entry and its `immutable` URL unchanged.
    expect(consoleApp).toBe(preset)
    expect(acceptsPrecompiledStamp(precompiledStampOf(), consoleApp)).toBe(true)
  })

  test('an operator declaring design.components takes the console off the fast path', () => {
    const consoleApp = withOperatorDesignCascade(
      preset,
      appWith({ components: { button: { parts: { root: 'rounded-none' } } } })
    )
    expect(consoleApp).not.toBe(preset)
    expect(acceptsPrecompiledStamp(precompiledStampOf(), consoleApp)).toBe(false)
  })

  test('an operator declaring a palette takes the console off the precompiled file', () => {
    const consoleApp = withOperatorDesignCascade(
      preset,
      appWith({ colors: { primary: '#ff0000' } })
    )
    expect(acceptsPrecompiledStamp(precompiledStampOf(), consoleApp)).toBe(false)
  })

  test('an operator declaring only a NON-cascading key keeps the fast path', () => {
    // `logo` is identity rather than a token and is excluded from
    // `CASCADING_DESIGN_KEYS`, so it must not cost the console its fast path.
    const consoleApp = withOperatorDesignCascade(
      preset,
      appWith({ logo: { src: '/acme.svg', alt: 'Acme' } })
    )
    expect(consoleApp).toBe(preset)
    expect(acceptsPrecompiledStamp(precompiledStampOf(), consoleApp)).toBe(true)
  })
})

/**
 * The provenance gate on the pre-compiled file: it rules on the FILE's first
 * line, and accepts only the stamp of this app's own compile. Each clause is an
 * upgrade or a design change that, unguarded, would serve last build's bytes.
 */
describe('acceptsPrecompiledStamp', () => {
  const undesigned = appWith(undefined)
  const designed = appWith({ colors: { primary: '#16a34a' } })

  test("the app's own stamp is accepted", () => {
    expect(acceptsPrecompiledStamp(precompiledStampOf(undesigned), undesigned)).toBe(true)
    expect(acceptsPrecompiledStamp(precompiledStampOf(designed), designed)).toBe(true)
  })

  test('no stamp — every file written before stamps existed — is stale', () => {
    expect(acceptsPrecompiledStamp(undefined, undesigned)).toBe(false)
    expect(acceptsPrecompiledStamp(undefined, undefined)).toBe(false)
  })

  test("another engine's hash is rejected", () => {
    expect(acceptsPrecompiledStamp('0'.repeat(64), undesigned)).toBe(false)
  })

  test('a file built for a design the config no longer declares is rejected', () => {
    expect(acceptsPrecompiledStamp(precompiledStampOf(designed), undesigned)).toBe(false)
  })

  test('the generic stamp is accepted only where the app compiles to the generic stylesheet', () => {
    // The test harness's file: an undesigned app declaring no component type
    // compiles exactly the generic stylesheet; a designed one never does.
    expect(precompiledStampOf(undesigned)).toBe(precompiledStampOf())
    expect(acceptsPrecompiledStamp(precompiledStampOf(), undesigned)).toBe(true)
    expect(acceptsPrecompiledStamp(precompiledStampOf(), undefined)).toBe(true)
    expect(acceptsPrecompiledStamp(precompiledStampOf(), designed)).toBe(false)
  })

  test('an app declaring a component type with styles of its own compiles its own file', () => {
    // The generic file holds the core set alone; a button's classes are not in
    // it, so an app drawing one is never served it.
    const withButton: App = {
      ...undesigned,
      pages: [
        {
          name: 'home',
          path: '/',
          components: [{ type: 'button', content: 'Go' }],
        } as unknown as NonNullable<App['pages']>[number],
      ],
    }
    expect(acceptsPrecompiledStamp(precompiledStampOf(), withButton)).toBe(false)
    expect(acceptsPrecompiledStamp(precompiledStampOf(withButton), withButton)).toBe(true)
  })

  test("a designed app's own stamp is accepted: its own file is its compile", () => {
    expect(acceptsPrecompiledStamp(precompiledStampOf(designed), designed)).toBe(true)
  })

  test("a console surface scoped onto the app refuses the app's own stamp", () => {
    const consoleSurface = withDesignSystemScope(appWith(undefined), undesigned)
    expect(precompiledStampOf(consoleSurface)).not.toBe(precompiledStampOf(undesigned))
    expect(acceptsPrecompiledStamp(precompiledStampOf(undesigned), consoleSurface)).toBe(false)
    expect(acceptsPrecompiledStamp(precompiledStampOf(), consoleSurface)).toBe(false)
  })
})

/**
 * Point `SOVRIUM_CSS_FILE` at a fresh file holding `css` for the duration of
 * `run`, with the compile cache cleared so the answer comes from this file or
 * a compile, never from an earlier test.
 */
const withPrecompiledFile = async (css: string, run: () => Promise<void>): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-css-gate-'))
  const previous = process.env.SOVRIUM_CSS_FILE
  const cssPath = join(dir, 'output.css')
  process.env.SOVRIUM_CSS_FILE = cssPath
  try {
    await Bun.write(cssPath, css)
    await Effect.runPromise(clearCSSCache)
    await run()
  } finally {
    if (previous === undefined) delete process.env.SOVRIUM_CSS_FILE
    else process.env.SOVRIUM_CSS_FILE = previous
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * The file on the compile path, end to end: what `compileCSS` answers when a
 * pre-compiled file is present. `precompiled` is what the startup report reads
 * as "CSS loaded from file"; `staleIgnored` is what prints the stale-file
 * warning and the report's "stale pre-compiled file ignored". A file that is
 * neither served nor stale — the harness's generic file beside a designed
 * app, or the operator's file beside the console — sets neither.
 */
describe('the pre-compiled file on the compile path', () => {
  const SENTINEL = '/* PRECOMPILED_FILE_SENTINEL */'
  // A palette no other test in this file compiles, so the compile cache cannot
  // hand back an earlier answer.
  const designed = appWith({ colors: { primary: '#0ea5e9' } })

  test('a designed app is served the file sovrium build wrote for it, verbatim', async () => {
    await withPrecompiledFile(
      stampPrecompiledCSS(SENTINEL, precompiledStampOf(designed)),
      async () => {
        const result = await Effect.runPromise(compileCSS(designed))
        expect(result.precompiled).toBe(true)
        expect(result.css).toContain(SENTINEL)
      }
    )
  })

  test('a file built for a design the config no longer declares is set aside as stale', async () => {
    await withPrecompiledFile(
      stampPrecompiledCSS(SENTINEL, precompiledStampOf(designed)),
      async () => {
        const result = await Effect.runPromise(compileCSS(appWith(undefined)))
        expect(result.staleIgnored).toBe(true)
        expect(result.css).not.toContain(SENTINEL)
      }
    )
  })

  test("the generic file is compiled around silently where it is not the app's compile", async () => {
    await withPrecompiledFile(stampPrecompiledCSS(SENTINEL, precompiledStampOf()), async () => {
      const result = await Effect.runPromise(compileCSS(designed))
      expect(result.precompiled).toBeUndefined()
      expect(result.staleIgnored).toBeUndefined()
      expect(result.css).not.toContain(SENTINEL)
    })
  })

  test("a console surface never reads the operator's file, and is not told it is stale", async () => {
    const operator = appWith(undefined)
    const consoleSurface = withDesignSystemScope(appWith(undefined), operator)
    await withPrecompiledFile(
      stampPrecompiledCSS(SENTINEL, precompiledStampOf(operator)),
      async () => {
        const result = await Effect.runPromise(compileCSS(consoleSurface))
        expect(result.precompiled).toBeUndefined()
        expect(result.staleIgnored).toBeUndefined()
        expect(result.css).not.toContain(SENTINEL)
      }
    )
  })
})

describe('compileCSS — on-disk compile cache', () => {
  // A fresh process is modelled by clearing the in-memory cache: what is left
  // is the disk entry the previous "process" wrote.
  const designed = appWith({ colors: { primary: '#0f766e' } })

  test('a restart with unchanged inputs reuses the previous compile', async () => {
    await Effect.runPromise(clearCSSCache)
    const first = await Effect.runPromise(compileCSS(designed))
    await Effect.runPromise(clearCSSCache)
    const second = await Effect.runPromise(compileCSS(designed))
    expect(second.reused).toBe(true)
    expect(second.css).toBe(first.css)
  })

  test('changed inputs miss the cache and compile', async () => {
    await Effect.runPromise(clearCSSCache)
    const other = await Effect.runPromise(compileCSS(appWith({ colors: { primary: '#be123c' } })))
    expect(other.reused).toBeUndefined()
    expect(other.css).toContain('#be123c')
  })

  test('SOVRIUM_TAILWIND_CACHE=off compiles every time', async () => {
    process.env.SOVRIUM_TAILWIND_CACHE = 'off'
    try {
      await Effect.runPromise(clearCSSCache)
      const result = await Effect.runPromise(compileCSS(designed))
      expect(result.reused).toBeUndefined()
    } finally {
      delete process.env.SOVRIUM_TAILWIND_CACHE
    }
  })
})

describe('the class rule, as defence in depth in the compiler', () => {
  test('the directives put a double-quoted candidate in a single-quoted string', () => {
    expect(inlineSourceDirective(['a"b', 'c\\d', 'p-4'])).toBe(
      '@source inline("c\\\\d p-4");\n    @source inline(\'a"b\');'
    )
    expect(inlineSourceDirective(['x\'"y'])).toBe("@source inline('x\\'\"y');")
    expect(inlineSourceDirective(['c\\d', 'p-4'])).toBe('@source inline("c\\\\d p-4");')
  })

  test('a source-path compile draws a quoted attribute value as written', async () => {
    const app = {
      ...appWith(undefined),
      pages: [{ props: { class: 'p-8 [&~div_li[data-toc-level="1"]]:hidden' } }],
    } as unknown as App
    const result = await Effect.runPromise(compileCSSRaw(app))
    // The selector the class applies to holds the quotes as written, and the
    // class name escapes each quote once (a CSS identifier must), never a
    // backslash the engine was handed and kept.
    expect(result.css).toContain('li[data-toc-level="1"]')
    expect(result.css).not.toContain('li[data-toc-level=\\"1\\"]')
    expect(result.css).not.toContain('\\\\\\"')
  })

  test('a source-path compile drops a refused class and still draws the others', async () => {
    // GIVEN: an undecoded app whose class list holds a class the rule refuses
    const app = {
      ...appWith(undefined),
      pages: [{ props: { class: 'p-8 [content:"x"]' } }],
    } as unknown as App

    // WHEN: its stylesheet is compiled from source
    const result = await Effect.runPromise(compileCSSRaw(app))

    // THEN: the accepted class is drawn, and no fallback is served in its place
    expect(result.css).toContain('.p-8')
    expect(result.css).not.toBe(MINIMAL_FALLBACK_CSS)
  })
})
