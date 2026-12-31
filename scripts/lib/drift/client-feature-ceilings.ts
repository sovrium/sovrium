/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Per-feature ceilings for the client runtime's loader features, read by
 * Performance Budget Drift (`scripts/drift/check-performance-budget.ts`).
 *
 * The loader (`src/presentation/islands/client.ts`) imports one chunk per
 * feature a page names in `data-sovrium-runtime`. To the partition in
 * `js-chunks.ts` every feature chunk but `core` is LAZY, because the loader
 * reaches it through an `import()`; yet a page that names the feature fetches
 * it at once, before any reader intent. So a feature's own up-front cost is
 * weighed here, apart from both the universal payload and the corpus:
 *
 * - **Ceiling** — the bytes the feature adds to a page that names it: the static
 *   closure of its entry chunk, minus the loader's own static closure (which the
 *   page fetched anyway). A non-interactive page can load `navigation` without
 *   `core`, so core is NOT subtracted.
 * - **Lazy runtime** — markers of the modules the feature must load only on
 *   first intent. Each must appear somewhere in the client build (else it guards
 *   nothing and the check throws), and none may appear in what a page naming the
 *   feature fetches up front: the loader, core and the feature entry, with their
 *   static closures.
 *
 * Markers are strings that survive minification (attribute names, header names,
 * DOM API names, regular-expression text), each verified against the built
 * chunks when its row was written.
 */

import {
  parseChunkImports,
  resolveSpecifier,
  type RuntimeModule,
  type RuntimePartition,
} from './js-chunks'
import {
  lazyClientChunkFindings,
  lazyClientChunkScope,
  measureLazyClientChunks,
} from './lazy-client-chunk-ceilings'

export interface LazyModuleMarker {
  /** The source module that must stay behind the feature's `import()`. */
  readonly module: string
  /** A string of that module which survives minification. */
  readonly marker: string
}

export interface ClientFeatureCeiling {
  /** The feature name the page writes in `data-sovrium-runtime`. */
  readonly feature: string
  /** Bun names a split chunk after its entry module: `<prefix><hash>.js`. */
  readonly chunkPrefix: string
  /** Bytes the feature may add up front. Always measured + headroom, with a reason. */
  readonly ceilingBytes: number
  readonly lazyModules: readonly LazyModuleMarker[]
}

export const CLIENT_FEATURE_CEILINGS: readonly ClientFeatureCeiling[] = [
  {
    // In-page navigation's click interceptor (`islands/navigation/spa-nav-interceptor.ts`). Its
    // own chunk; its one static import is the loader's preload helper, already paid. It issues
    // the one `servedRequest` shared with a reload, and stops at `/_admin` (the console keeps its
    // own listener).
    feature: 'navigation',
    chunkPrefix: 'spa-nav-interceptor-',
    ceilingBytes: 2250,
    lazyModules: [
      { module: 'spa-nav-engine.ts', marker: 'data-eco-low-data-badge' },
      { module: 'spa-nav-feedback.ts', marker: 'data-sovrium-navigation-progress' },
      { module: 'runtime/prefetch-policy.ts', marker: 'effectiveType' },
      { module: 'spa-nav-document.ts', marker: 'x-sovrium-partial' },
      { module: 'spa-nav-account.ts', marker: 'stop-impersonating' },
    ],
  },
]

/** The modules reached from `roots` over STATIC imports only, as build-root-relative paths. */
export const staticClosure = (
  modules: readonly RuntimeModule[],
  roots: readonly string[]
): ReadonlySet<string> => {
  const byPath = new Map(modules.map((module) => [module.path, module] as const))
  const seen = new Set<string>()
  const stack = [...roots]
  while (stack.length > 0) {
    const path = stack.pop() ?? ''
    const module = byPath.get(path)
    if (seen.has(path) || module === undefined) continue
    seen.add(path)
    for (const spec of parseChunkImports(module.source).static) {
      stack.push(resolveSpecifier(path, spec))
    }
  }
  return seen
}

export interface ClientFeatureMeasure {
  readonly feature: string
  readonly entry: string
  /** Bytes the feature adds up front: its static closure minus the loader's. */
  readonly bytes: number
  readonly ceilingBytes: number
  /** Lazy-module markers found in what a page naming the feature fetches up front. */
  readonly eagerOffenders: readonly string[]
}

/**
 * Measure every {@link CLIENT_FEATURE_CEILINGS} row against one client build. Throws, rather than
 * reporting, when the reading cannot be trusted: no entry chunk or several, an entry the loader
 * already reaches statically, or a lazy-module marker that matches nothing in the build.
 */
export const measureClientFeatures = (
  loader: RuntimeModule,
  chunks: readonly RuntimeModule[],
  corePrefix: string,
  ceilings: readonly ClientFeatureCeiling[] = CLIENT_FEATURE_CEILINGS
): readonly ClientFeatureMeasure[] => {
  const all = [loader, ...chunks]
  const loaderClosure = staticClosure(all, [loader.path])
  const core = chunks.filter((chunk) => chunk.name.startsWith(corePrefix)).map((c) => c.path)
  return ceilings.map((row) => {
    const entries = chunks.filter((chunk) => chunk.name.startsWith(row.chunkPrefix))
    const entry = entries[0]
    if (entries.length !== 1 || entry === undefined) {
      throw new Error(
        `client feature "${row.feature}": expected exactly one \`${row.chunkPrefix}*.js\` chunk, ` +
          `found ${entries.length}. Its ceiling cannot be measured; fix chunkPrefix in ` +
          `scripts/lib/drift/client-feature-ceilings.ts or find where the entry went.`
      )
    }
    if (loaderClosure.has(entry.path)) {
      throw new Error(
        `client feature "${row.feature}": ${entry.path} is statically imported by the loader, so ` +
          `it is no longer a feature behind an import() and this measurement reads zero.`
      )
    }
    const featureClosure = staticClosure(all, [entry.path])
    const bytes = all
      .filter((module) => featureClosure.has(module.path) && !loaderClosure.has(module.path))
      .reduce((total, module) => total + module.size, 0)
    const upFront = staticClosure(all, [loader.path, entry.path, ...core])
    const dead = row.lazyModules.filter(({ marker }) => !all.some((m) => m.source.includes(marker)))
    if (dead.length > 0) {
      throw new Error(
        `client feature "${row.feature}": lazy-module marker(s) match nothing in the client build: ` +
          `${dead.map((d) => `${d.module} [${d.marker}]`).join(', ')}. A dead marker guards ` +
          `nothing; replace it with a string of that module that survives minification.`
      )
    }
    const eagerOffenders = row.lazyModules
      .filter(({ marker }) => all.some((m) => upFront.has(m.path) && m.source.includes(marker)))
      .map(({ module, marker }) => `${module} [${marker}]`)
    return {
      feature: row.feature,
      entry: entry.path,
      bytes,
      ceilingBytes: row.ceilingBytes,
      eagerOffenders,
    }
  })
}

/** The findings for a set of measures; empty when every feature is in budget and lazy. */
export const clientFeatureFindings = (
  measures: readonly ClientFeatureMeasure[]
): readonly string[] =>
  measures.flatMap((measure) => [
    ...(measure.bytes > measure.ceilingBytes
      ? [
          `CLIENT FEATURE "${measure.feature}" OVER ITS CEILING by ${measure.bytes - measure.ceilingBytes} B ` +
            `— ${measure.bytes} B up front (${measure.entry} and its static imports the loader does ` +
            `not already bring), ceiling ${measure.ceilingBytes} B. Move code behind the feature's ` +
            `import(); a raise is an edit of scripts/lib/drift/client-feature-ceilings.ts with its reason.`,
        ]
      : []),
    ...(measure.eagerOffenders.length > 0
      ? [
          `CLIENT FEATURE "${measure.feature}" LOADS ITS LAZY RUNTIME UP FRONT — ` +
            `${measure.eagerOffenders.join(', ')} found in the loader, core or ${measure.entry} ` +
            `closure. Those modules must load only through the feature's import().`,
        ]
      : []),
  ])

/**
 * The whole verdict over a client runtime partition, as Performance Budget Drift reads it: its
 * findings, and the scope-line fragment that prints each feature's reading and each lazy chunk's
 * (`./lazy-client-chunk-ceilings.ts`).
 */
export const readClientFeatures = (
  partition: RuntimePartition,
  corePrefix: string
): { readonly findings: readonly { readonly message: string }[]; readonly scope: string } => {
  const [loader, ...eager] = partition.eager
  if (loader === undefined) throw new Error('client feature ceilings: the partition has no loader')
  const measures = measureClientFeatures(loader, [...eager, ...partition.lazy], corePrefix)
  // The feature rows weigh their own entry chunks; every other lazy chunk has a row of its own.
  const lazy = measureLazyClientChunks(
    partition.lazy,
    CLIENT_FEATURE_CEILINGS.map((row) => row.chunkPrefix)
  )
  return {
    findings: [...clientFeatureFindings(measures), ...lazyClientChunkFindings(lazy)].map(
      (message) => ({ message })
    ),
    scope: `client features ${measures
      .map((m) => `${m.feature} ${m.bytes} B / ${m.ceilingBytes} B (lazy runtime held off it)`)
      .join(', ')}; ${lazyClientChunkScope(lazy)}`,
  }
}
