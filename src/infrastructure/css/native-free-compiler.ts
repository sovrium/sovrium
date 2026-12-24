/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Native-free CSS compiler.
 *
 * The standard CSS pipeline (`processWithPostCSS` in `./compiler.ts`) uses
 * `@tailwindcss/postcss`, which loads native `.node` addons (`@tailwindcss/oxide`,
 * `lightningcss`). `bun build --compile` cannot embed native addons, so that
 * pipeline crashes inside the standalone binary (issue #19).
 *
 * This module compiles the same theme-aware source CSS using Tailwind v4's
 * pure-JavaScript `compile()` engine instead — no native addons at runtime:
 *
 *   - `@import 'tailwindcss'` / `@import 'tw-animate-css'` /
 *     `@import 'shadcn/tailwind.css'` are resolved from
 *     stylesheet constants embedded at build time (`generated-css-assets.generated.ts`),
 *     since the binary has no node_modules.
 *   - The engine is *candidate-driven*: it only emits a utility's CSS if that
 *     class is in the candidate list. The native oxide scanner that normally
 *     discovers candidates by scanning the filesystem is unavailable, so the
 *     candidate list is the union of:
 *       1. CORE_CSS_CANDIDATES — the classes every page needs, scanned from
 *          the Sovrium source tree at build time — plus the classes of each
 *          COMPONENT_CSS_GROUPS entry attributed to a component type or page
 *          feature the app declares (`resolveNativeFreeCandidates`). The
 *          whole BUILTIN set goes only to the operator console and to a
 *          config whose types cannot be read.
 *       2. classes authored in the operator's app config (`className` props).
 *   - `Polyfills.All` reproduces lightningcss's `@property` / `color-mix()`
 *     lowering in pure JS.
 *
 * This path is used only inside the compiled binary; from-source / npm-bundled
 * runs keep the native PostCSS pipeline (see `compileCSSRaw` in `./compiler.ts`).
 */

import { Effect } from 'effect'
import { CSSCompilationError } from '@/domain/errors/css-compilation-error'
import { isOperatorConsoleApp } from '@/domain/models/app/admin/admin-data-nav'
import {
  componentClassesCandidates,
  designComponentClassCandidates,
} from '@/domain/models/app/design/components'
import { compiledEntries } from '@/domain/models/app/design/entry-reach-service'
import { partElementVariantCandidates } from '@/domain/models/app/design/part-element-variant-service'
import { validateFormClassList } from '@/domain/models/app/forms/classes'
import { collectDeclaredComponentTypes } from '@/domain/models/app/pages/declared-component-types'
import { responsiveClassCandidates } from '@/domain/models/app/pages/responsive-service'
import { declaredFeatureCssTypes } from '@/infrastructure/css/feature-css-types'
import {
  BUILTIN_CSS_CANDIDATES,
  COMPONENT_CSS_GROUPS,
  CORE_CSS_CANDIDATES,
  SHADCN_TAILWIND_CSS,
  TAILWIND_INDEX_CSS,
  TW_ANIMATE_CSS,
} from '@/infrastructure/css/generated-css-assets.generated'
import { logDebug, logError } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'
import type { CompiledCSS } from '@/infrastructure/css/cache/css-cache-service'
import type * as Tailwind from 'tailwindcss'

/**
 * Minimal, un-themed CSS served only when native-free compilation unexpectedly
 * fails inside the compiled binary. It is a bare reset — just enough to keep a
 * page legible instead of serving an empty stylesheet (issue #19, fail-fast).
 */
export const MINIMAL_FALLBACK_CSS = `/* Sovrium fallback styles — native-free CSS compilation failed. */
*, ::before, ::after { box-sizing: border-box; }
* { margin: 0; }
html { -webkit-text-size-adjust: 100%; line-height: 1.5; }
body { font-family: ui-sans-serif, system-ui, sans-serif; }
img, picture, video, canvas, svg { display: block; max-width: 100%; }
`

/**
 * Resolve a stylesheet referenced by an `@import` in the source CSS.
 *
 * `buildSourceCSS` only imports `tailwindcss`, `tw-animate-css` and
 * `shadcn/tailwind.css`, and all three upstream stylesheets are self-contained
 * (no nested `@import`s), so this resolver handles exactly those three ids from
 * embedded constants.
 */
const loadStylesheet = (
  id: string
): Promise<{ readonly path: string; readonly base: string; readonly content: string }> => {
  if (id === 'tailwindcss') {
    return Promise.resolve({ path: id, base: '/', content: TAILWIND_INDEX_CSS })
  }
  if (id === 'tw-animate-css') {
    return Promise.resolve({ path: id, base: '/', content: TW_ANIMATE_CSS })
  }
  if (id === 'shadcn/tailwind.css') {
    return Promise.resolve({ path: id, base: '/', content: SHADCN_TAILWIND_CSS })
  }
  return Promise.reject(
    new Error(
      `Native-free CSS compiler cannot resolve @import '${id}'. ` +
        'Only tailwindcss, tw-animate-css and shadcn/tailwind.css are embedded in the binary.'
    )
  )
}

/**
 * Resolve a JS plugin referenced by a `@plugin` directive in the source CSS.
 *
 * Inside the compiled binary there is no node_modules, so Tailwind v4's default
 * filesystem `@plugin` resolution fails. `buildSourceCSS` declares no `@plugin`
 * at all — markdown articles are set by the vendored Typeset sheet, which is plain
 * CSS — so every id is rejected with an actionable error: a future plugin
 * addition fails loudly rather than silently emitting no CSS, and has to be
 * statically imported and handed back here to reach the binary.
 */
const loadModule = (
  id: string
): Promise<{ readonly path: string; readonly base: string; readonly module: unknown }> =>
  Promise.reject(
    new Error(
      `Native-free CSS compiler cannot resolve @plugin '${id}'. ` +
        'No Tailwind plugin is embedded in the binary.'
    )
  )

/**
 * `true` when a token leaves a quote open — `font-semibold'`. A balanced pair is
 * legitimate inside an arbitrary value (`content-['→']`, `bg-[url('/a.png')]`);
 * an odd one is a typo that no utility can hold.
 */
const leavesQuoteOpen = (token: string): boolean =>
  ['"', "'", '`'].some((quote) => token.split(quote).length % 2 === 0)

/**
 * Extract Tailwind utility-class candidate tokens from a raw class string —
 * the value of a `className` / `class` property authored in an app config.
 *
 * A candidate is a whitespace-delimited token that could be a Tailwind utility.
 * Tailwind's `build()` ignores tokens that are not real utilities, so this only
 * needs to split sensibly; it does not need to validate.
 *
 * @param raw - A raw class string, e.g. `"flex items-center gap-2"`.
 * @returns The class tokens worth offering to the Tailwind engine.
 */
export const extractClassTokens = (raw: string): readonly string[] =>
  raw
    .split(/\s+/)
    // Drop empties (from leading/trailing/collapsed whitespace) and tokens that
    // contain `$` — those are render-time interpolation placeholders, not
    // literal utilities. The caller dedups across all strings globally.
    //
    // A token leaving a quote open is a typo (`font-semibold'`), never a
    // utility, and the browser matches no rule to it. Offered to the engine it
    // opened a string the candidate scanner never closed, and every class after
    // it on the page went missing from the stylesheet.
    .filter((token) => token.length > 0 && !token.includes('$') && !leavesQuoteOpen(token))

/**
 * Recursively collect every class token authored in an app config object by
 * inspecting `className` / `class` string properties at any depth.
 *
 * Operators may put arbitrary Tailwind utilities in `className` props, so these
 * must be offered to the engine in addition to the build-time scan.
 */
const collectClassStrings = (node: unknown): readonly string[] => {
  if (Array.isArray(node)) {
    return node.flatMap(collectClassStrings)
  }
  if (node !== null && typeof node === 'object') {
    return Object.entries(node).flatMap(([key, value]) =>
      (key === 'className' || key === 'class') && typeof value === 'string'
        ? extractClassTokens(value)
        : collectClassStrings(value)
    )
  }
  return []
}

/**
 * Whether a harvested token may reach the engine: only when the class rule
 * accepts it, through the form class rule, the widest any class list has
 * (`validateFormClassList`, never a copy). The harvest reads `className` and
 * `class` at any depth, including places no class schema governs, and an app
 * reaching the compiler may not have been decoded; a token the rule refuses is
 * dropped here whatever key it came from, so it can neither end the candidate
 * list nor add a rule. Nothing is drawn in its place.
 */
const isOfferedToEngine = (token: string): boolean => validateFormClassList(token) === true

/**
 * Every class an app contributes beyond the build-time scan: the `className` /
 * `class` props authored anywhere in the config, PLUS `design.components`.
 *
 * The second half is not reachable by `collectClassStrings`, and that is worth
 * stating rather than implying: it walks for the KEYS `className` and `class`
 * with string values, so any other key holding classes is invisible to it and
 * the failure is silent — the class reaches the element, the stylesheet never
 * emits the utility, and nothing paints. `design.components` holds its classes
 * under `parts` / `variants` / `states`, none of which is that key, and its
 * `states` entries additionally need their variant prefix applied before they
 * are offered to the engine — the prefixed form, not the bare one. Both are
 * handled by `designComponentClassCandidates`, which lives beside the state
 * vocabulary in the domain so the harvest and the renderer cannot drift. The
 * per-instance `classes` keys (a node's own, a markdown page's) have the same
 * shape and the same blind spot, so `componentClassesCandidates` walks them.
 * The `responsive` blocks are the third: the renderer composes their
 * visibility and breakpoint-prefixed classes at run time, so
 * `responsiveClassCandidates` offers them. An entry whose type the engine draws
 * only where the config places it is offered only when `placed` names it.
 */
export const collectAppCandidates = (
  app?: App,
  placed: ReadonlySet<string> | 'all' = 'all'
): readonly string[] =>
  [
    ...collectClassStrings(app),
    ...designComponentClassCandidates(compiledEntries(app?.design?.components, placed)),
    ...partElementVariantCandidates(compiledEntries(app?.design?.components, placed)),
    ...componentClassesCandidates(app),
    ...responsiveClassCandidates(app),
  ].filter(isOfferedToEngine)

/** Sorted and deduplicated — the engine's `build()` is order-sensitive. */
const sortedUnion = (...lists: readonly (readonly string[])[]): readonly string[] =>
  [...new Set(lists.flat())].toSorted()

/**
 * The candidate list for an app whose component types can be read: the core
 * set, the classes of every group attributed to a type the app declares, and
 * the classes the app authors itself. A declared type no group names (a
 * `section`, a field type) adds nothing; an app that declares nothing gets the
 * core set alone.
 */
const narrowedCandidates = (app: App, declared: ReadonlySet<string>): readonly string[] =>
  sortedUnion(
    CORE_CSS_CANDIDATES,
    ...COMPONENT_CSS_GROUPS.filter((group) => group.types.some((type) => declared.has(type))).map(
      (group) => group.classes
    ),
    collectAppCandidates(app, declared)
  )

/** The two config readers the candidate resolution depends on — a seam for its test. */
export interface DeclaredTypeReaders {
  readonly componentTypes: (app: App) => ReadonlySet<string> | 'all'
  readonly featureTypes: (app: App) => ReadonlySet<string>
}

const DEFAULT_READERS: DeclaredTypeReaders = {
  componentTypes: collectDeclaredComponentTypes,
  featureTypes: declaredFeatureCssTypes,
}

/**
 * The declared types, widened by the feature pseudo-types
 * ({@link declaredFeatureCssTypes}): a markdown article, a presence indicator,
 * a consent banner and a hosted form are switched on by a config key, never by
 * a component node, so no type walk sees them. A hosted form no longer widens
 * to the whole `form` component type: the islands its own markup mounts
 * (`form-field`, `select`, `radio-group`, `signature-pad-form`) are walked with
 * `page:forms` and its parts ([internal ref] Amendment 3).
 */
const withPageFeatures = (app: App, readers: DeclaredTypeReaders): ReadonlySet<string> | 'all' => {
  const declared = readers.componentTypes(app)
  if (declared === 'all') return declared
  return new Set([...declared, ...readers.featureTypes(app)])
}

/** The whole built-in set plus the app's own classes: more CSS, never less. */
const builtinCandidatesFor = (app: App): readonly string[] =>
  sortedUnion(BUILTIN_CSS_CANDIDATES, collectAppCandidates(app))

/**
 * Per-`App`-instance memo of {@link resolveNativeFreeCandidates}. The resolver
 * runs at boot and on every stylesheet request, each time walking the whole
 * config; the result is a pure function of the instance.
 */
const candidatesByApp = new WeakMap<App, readonly string[]>()

/** The generic, app-free candidate list, computed once per process. */
let genericCandidates: readonly string[] | undefined

/**
 * The candidate list of `app`, uncached, with the config readers injectable.
 *
 * A failure while reading the declared types is not a reason to serve a page
 * unstyled: it is logged with its cause and answered with the whole built-in
 * set, the larger output.
 *
 * Exported for its co-located test; production code calls
 * {@link resolveNativeFreeCandidates}.
 */
export const resolveCandidatesWith = (
  app: App,
  readers: DeclaredTypeReaders
): readonly string[] => {
  if (isOperatorConsoleApp(app)) return builtinCandidatesFor(app)
  try {
    const declared = withPageFeatures(app, readers)
    return declared === 'all' ? builtinCandidatesFor(app) : narrowedCandidates(app, declared)
  } catch (error) {
    // Swallowed on purpose: the stylesheet falls back to the whole built-in
    // set, so every page stays styled while the cause is reported.
    logError(
      '[CSS] Could not read the component types this app declares; ' +
        'serving the whole built-in stylesheet instead.',
      error
    )
    return builtinCandidatesFor(app)
  }
}

/**
 * Resolve the candidate list for native-free compilation.
 *
 * No app is the generic, app-free compile — the core set alone, the
 * stylesheet of a config that declares no component type. The test fleet's
 * shared pre-compiled file is built from it, and it is served only to an app
 * whose own compile key equals the generic one. The operator console is served
 * the whole built-in set, before any walk: its surfaces are fresh `App`s per
 * request, and its pages are the console's own, not something a type walk
 * should narrow. Every other app gets the core set plus the groups of the
 * types and page features it declares (see `collectDeclaredComponentTypes` and
 * `declaredFeatureCssTypes`), falling back to the whole set when a type cannot
 * be read from the config. The app's own authored classes are always included.
 */
export const resolveNativeFreeCandidates = (app?: App): readonly string[] => {
  if (app === undefined) return (genericCandidates ??= sortedUnion(CORE_CSS_CANDIDATES))
  const cached = candidatesByApp.get(app)
  if (cached !== undefined) return cached
  const resolved = resolveCandidatesWith(app, DEFAULT_READERS)
  candidatesByApp.set(app, resolved)
  return resolved
}

/**
 * Compile `sourceCSS` with Tailwind v4's pure-JS engine over `candidates`,
 * resolved inside the effect so a resolver failure is a compile failure.
 */
const compileWithCandidates = (
  sourceCSS: string,
  resolveCandidates: () => readonly string[]
): Effect.Effect<CompiledCSS, CSSCompilationError> =>
  Effect.tryPromise({
    try: async () => {
      // Loaded by the first compile, never at start: a start served from a
      // precompiled stylesheet never needs the engine. Literal for the binary.
      const { compile } = await import('tailwindcss')
      const candidates = resolveCandidates()
      logDebug(`[CSS] Native-free compile — ${candidates.length} candidates`)
      const compiled = await compile(sourceCSS, {
        base: '/',
        // `3` is Polyfills.All (AtProperty | ColorMix lowering, pure JS).
        // Referenced as a literal because verbatimModuleSyntax forbids reading
        // tailwindcss's ambient `const enum` value.
        polyfills: 3 as Tailwind.Polyfills,
        loadStylesheet,
        // Rejects any `@plugin`: none is embedded, so none may be declared.
        loadModule: loadModule as NonNullable<Parameters<typeof Tailwind.compile>[1]>['loadModule'],
      })
      const css = compiled.build([...candidates])
      logDebug(`[CSS] Native-free compile produced ${css.length} bytes`)
      return { css, timestamp: Date.now() }
    },
    catch: (error) => new CSSCompilationError(error),
  })

/**
 * Compile theme-aware source CSS using Tailwind v4's pure-JS engine, with no
 * native addons. Intended for use inside the compiled standalone binary.
 *
 * @param sourceCSS - The theme-aware source CSS from `buildSourceCSS(theme)`.
 * @param app - The app config; its `className` props widen the candidate set.
 * @returns An Effect yielding the compiled CSS, or a `CSSCompilationError`.
 */
export const compileCSSNativeFree = (
  sourceCSS: string,
  app?: App
): Effect.Effect<CompiledCSS, CSSCompilationError> =>
  compileWithCandidates(sourceCSS, () => resolveNativeFreeCandidates(app))

/**
 * Compile `sourceCSS` over the WHOLE built-in candidate set — every class the
 * engine's own components can render, whatever an app declares.
 *
 * No page is served this stylesheet: an app gets the narrowed list of
 * {@link resolveNativeFreeCandidates}, and "no app" means the core set alone.
 * It exists for callers that need the full corpus as a reference, such as a
 * coverage check asking whether a rendered class has any rule at all.
 *
 * @param sourceCSS - The theme-aware source CSS from `buildSourceCSS(theme)`.
 * @returns An Effect yielding the compiled CSS, or a `CSSCompilationError`.
 */
export const compileBuiltinCSSNativeFree = (
  sourceCSS: string
): Effect.Effect<CompiledCSS, CSSCompilationError> =>
  compileWithCandidates(sourceCSS, () => BUILTIN_CSS_CANDIDATES)
