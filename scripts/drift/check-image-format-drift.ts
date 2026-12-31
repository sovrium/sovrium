#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Image Format Drift Check
 *
 * Mechanises an image rule that binds every app root here — _"Every meaningful `img` has
 * descriptive `alt`; format is AVIF; loading is lazy"_ — and _"Screenshots are of real
 * running apps, at real resolution, AVIF + lazy"_. The rule is standing rule R1 in
 * CLAUDE.md.
 *
 * Four assertions over every `type: 'image'` component in every app config under
 * `IMAGE_APP_ROOTS` (today the operator console alone),
 * plus one over the social-card metadata:
 *
 *   (a) RESOLUTION — every `src` resolves to servable bytes: under
 *                    `<app dir>/public/`, or — for an engine-served
 *                    `/assets/brand/` path — in the EMBEDDED corpus.
 *   (b) FORMAT     — a screenshot (a non-exempt raster) is `.avif`.
 *   (c) LAZY       — a screenshot declares `loading: 'lazy'`, unless it is above
 *                    the fold.
 *   (d) ALT        — `alt` is PRESENT (the empty string is legal — it is how a
 *                    decorative image is correctly marked).
 *   (e) OG FORMAT  — an `openGraph`/`twitter` image is NOT AVIF.
 *
 * THE CARVE-OUTS ARE ENCODED, NOT TRUSTED
 *   (e) is the important one, and it is stated as an ASSERTION rather than an
 *   exemption. X, LinkedIn, Slack and Facebook do not reliably render an AVIF
 *   `og:image`, so converting the social cards would break every link preview to
 *   save bytes no browser downloads. Written as "og images are exempt from (b)",
 *   that reasoning survives only as long as someone remembers it; written as
 *   "an og image must not be AVIF", a future bulk conversion fails loudly.
 *
 *   The above-the-fold carve-out on (c) keys on `variant: 'hero'`, an AUTHORED
 *   signal, not on a filename allowlist. A hero shot is correctly eager, and a
 *   rule that flags its own correct case gets ignored.
 *
 *   `EXEMPT_PREFIXES` carves out `/logos/`. The AVIF rule governs SCREENSHOTS; a
 *   customer's wordmark is a brand mark supplied by its owner, and re-encoding
 *   someone else's logo is not Sovrium's call. The exemption is echoed in the
 *   scope line on every run so it stays visible rather than becoming folklore.
 *
 *   FORMAT and LAZY share ONE domain (`isScreenshotRaster`), because they are
 *   one clause with one subject. ALT does not: every image owes a description
 *   or an explicit decorative marking, vector and brand mark alike.
 *
 *   Favicons are NOT walked at all: `meta.favicons` must stay PNG/ICO for
 *   browsers and OS launchers. Stated here and in the scope line.
 *
 * TWO SOURCES OF SERVABLE BYTES, AND (a) KNOWS BOTH
 *   `<app dir>/public/` is where a `/`-rooted `src` USUALLY lives. It is not the only place for `src/admin`, whose
 *   sign-in card draws Sovrium's own mark: the operator console is mounted
 *   inside somebody else's app, so a config path resolved against the HOSTING
 *   app's `public/` would 404 in every real deployment. `setupBrandMarkRoute`
 *   therefore serves those bytes off the ENGINE, root-mounted at
 *   {@link BRAND_MARK_PREFIX}, out of the corpus embedded in the binary — and
 *   `src/admin` has no `public/` directory at all.
 *
 *   An engine-served reference is checked against {@link BRAND_MARK_FILES} —
 *   the very map `readEmbeddedBrandMark` does its property read on — so a mark
 *   that is renamed, moved or dropped from the embedded set still FAILS here.
 *   The map is IMPORTED rather than re-derived from the `assets/logo/`
 *   convention for exactly that reason: a second derivation would agree with
 *   the route right up until the day the generator changed and then diverge
 *   silently.
 *
 *   {@link BRAND_MARK_PREFIX} is IMPORTED from the route too, for the same
 *   reason.
 *
 * ANTI-SILENT-PASS
 *   1. Config extraction is TRI-STATE — `read` / `no-images` (a VERIFIED zero) /
 *      `unreadable`. An `unreadable` config is a hard finding, never "an app
 *      with no images".
 *   2. A SENTINEL that THROWS when every app loaded and NOT ONE image component
 *      was found. The walk keys on `type: 'image'` with a `props.src`; if that
 *      authoring shape changes, every assertion here silently becomes vacuous.
 *      `runOne` in `check-drift.ts` turns the throw into a loud failed result.
 *   3. `alt` presence is checked with `in`, never truthiness. `alt: ''` is the
 *      CORRECT marking for a decorative image — `shared-components.ts` uses it
 *      for the GitHub mark — and reading it as "missing" would push authors
 *      toward inventing alt text for icons, which is worse than none.
 *   4. The check NARRATES ITSELF on every run, pass or fail, from
 *      `runImageFormatDrift()` — NOT from the `import.meta.main` shim, which the
 *      orchestrator never executes.
 *
 * Usage:
 *   bun run scripts/drift/check-image-format-drift.ts
 *
 * Invoked by:
 *   - `bun run scripts/drift/check-image-format-drift.ts` (standalone)
 *   - `bun run quality` → `scripts/quality/check-drift.ts` (Global Drift Check gate)
 *
 * Exit codes: 0 clean, 1 findings, 2 unexpected error (including: no image
 * component was found anywhere — a tooling failure, not a content violation).
 */

import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { BRAND_MARK_FILES } from '@/infrastructure/assets/embedded-static-assets.generated'
import { loadSchemaFromFile } from '@/infrastructure/config'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { BRAND_MARK_PREFIX } from '@/infrastructure/server/route-setup/embedded-asset-routes'
import { appDirOf, discoverApps } from '../lib/drift/app-discovery'
import { scopeNote } from '../lib/tool-output'
import type { DriftOutcome } from '../lib/drift-types'

// =============================================================================
// Constants
// =============================================================================

const ROOT = resolve(import.meta.dir, '..', '..')

/** The app roots whose configs this check reads: the operator console, the one app left here. */
const IMAGE_APP_ROOTS: readonly string[] = ['src/admin']

/** Per-app directory serving `/`-rooted asset references. */
const PUBLIC_DIR = 'public'

/**
 * The embedded brand-mark corpus, keyed `<unit>/<file>`.
 *
 * This is the SAME map the serving path reads:
 * `embedded-static-assets.ts` re-types this export as `BRAND_MARKS` and
 * `readEmbeddedBrandMark` looks a key up in it, so a reference this check
 * accepts is a reference the route can answer. The generated module is
 * `@ts-nocheck` and its `with { type: 'file' }` values have no static type, so
 * it is cast through `unknown` exactly as that module does.
 */
const EMBEDDED_BRAND_MARKS = BRAND_MARK_FILES as unknown as Readonly<Record<string, string>>

/**
 * Every raster extension — INCLUDING the compliant one.
 *
 * `.avif` belongs here even though it is the target format. This set defines
 * the RULE'S DOMAIN, not its verdict, and the two are not the same: leaving
 * `.avif` out would put a converted screenshot outside the domain, and the LAZY
 * assertion would go vacuous for it. Held by "an AVIF screenshot is still in
 * the domain" in the co-located test.
 */
const RASTER_EXTENSIONS: ReadonlySet<string> = new Set([
  '.avif',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
])

/** The format every in-page raster must be. */
const REQUIRED_RASTER_EXTENSION = '.avif'

/**
 * Path prefixes exempt from the FORMAT rule. §7's AVIF rule is about
 * screenshots; `/logos/` holds brand marks, including customers' own, and
 * re-encoding someone else's logo is not Sovrium's call. Keep this list short
 * and keep every entry's reason written down — it is echoed on every run.
 */
const EXEMPT_PREFIXES: readonly string[] = ['/logos/']

/**
 * Component `variant` values that may legally omit `loading="lazy"`. Above the
 * fold, lazy loading DELAYS the largest contentful paint, so `hero` is not an
 * exception to the rule — it is the rule applied correctly.
 */
const EAGER_VARIANTS: ReadonlySet<string> = new Set(['hero'])

/** `meta` sub-objects whose `image` is a social card, subject to (e). */
const SOCIAL_META_KEYS: readonly string[] = ['openGraph', 'twitter']

/**
 * There is no regenerator here: the remediation is re-encoding assets, not
 * re-deriving a file. This is the command that re-runs JUST this check, which is
 * what a reader of the aggregated gate actually needs.
 */
const RERUN_COMMAND = 'bun run scripts/drift/check-image-format-drift.ts'

/** Findings listed verbatim per class before the report switches to a count. */
const MAX_LISTED = 10

const SCOPE_NOTES: readonly string[] = [
  `\`${EXEMPT_PREFIXES.join('`, `')}\` is EXEMPT from the format rule — brand marks, ` +
    'including customers’ own, are not Sovrium’s to re-encode',
  '`meta.favicons` is NOT walked — favicons must stay PNG/ICO for browsers and OS launchers',
  'markdown image references inside `contentDir` articles are content, not schema components, ' +
    'and are not walked',
  'image DIMENSIONS, file size and actual encoding are not inspected — only the extension, ' +
    'so a `.avif` file containing PNG bytes would pass',
  'an asset that no config references is not reported here — this check walks references, ' +
    'not the `public/` tree nor the embedded brand corpus',
  `an ENGINE-served \`${BRAND_MARK_PREFIX}\` reference is resolved against the EMBEDDED ` +
    'corpus, never against an app’s `public/` — the bytes ship inside the binary, so no ' +
    'per-app file exists to point at',
  'that corpus is the committed MANIFEST, not the `assets/logo/` tree — a mark renamed on ' +
    'disk without regenerating the manifest is `Generated Assets Drift`’s finding, not this ' +
    'check’s',
]

// =============================================================================
// Types
// =============================================================================

export interface ImageRef {
  readonly app: string
  /** Where in the config tree it was found, for the report. */
  readonly where: string
  readonly src: string
  /** `undefined` only when the author omitted `alt` entirely. */
  readonly alt?: string
  readonly loading?: string
  readonly variant?: string
}

export interface SocialImageRef {
  readonly app: string
  readonly where: string
  readonly url: string
}

/** Tri-state config extraction; `no-images` is a VERIFIED zero. */
export type ImageExtraction =
  | {
      readonly kind: 'read'
      readonly images: readonly ImageRef[]
      readonly social: readonly SocialImageRef[]
    }
  | { readonly kind: 'no-images' }
  | { readonly kind: 'unreadable'; readonly reason: string }

export type ImageFindingClass =
  'format' | 'og-format' | 'unresolved' | 'lazy' | 'alt' | 'extraction'

export interface ImageFinding {
  readonly app: string
  readonly kind: ImageFindingClass
  readonly message: string
  readonly detail?: readonly string[]
}

// =============================================================================
// Pure helpers
// =============================================================================

/** Lowercased extension of a path or URL, including the dot. Pure. */
export const extensionOf = (reference: string): string => {
  const withoutQuery = reference.split(/[?#]/)[0] ?? ''
  const lastSlash = withoutQuery.lastIndexOf('/')
  const base = withoutQuery.slice(lastSlash + 1)
  const dot = base.lastIndexOf('.')
  return dot === -1 ? '' : base.slice(dot).toLowerCase()
}

/** True when the reference sits under a format-exempt prefix. Pure. */
export const isExempt = (src: string): boolean =>
  EXEMPT_PREFIXES.some((prefix) => src.startsWith(prefix))

/**
 * The domain of §7's rule, shared by FORMAT and LAZY.
 *
 * §7 states them as ONE clause with ONE subject — _"Screenshots are of real
 * running apps, at real resolution, AVIF + lazy"_ — so they take the same
 * domain: a non-exempt raster. Applying LAZY more widely than FORMAT would
 * demand `loading="lazy"` on the 18px GitHub mark and the header wordmark, both
 * of which sit above the fold on every page and are actively HARMED by deferral.
 * A rule that fires on 52 navbar icons is a rule people learn to scroll past.
 *
 * ALT deliberately does NOT share this domain: every image needs a description
 * or an explicit decorative marking, vector and brand mark alike. Pure.
 */
export const isScreenshotRaster = (src: string): boolean =>
  !isExempt(src) && RASTER_EXTENSIONS.has(extensionOf(src))

/**
 * Collect every `type: 'image'` component from an arbitrary config subtree.
 * Walks the WHOLE object graph rather than a known path list: images live in
 * `pages[].components[]`, in shared `components[]`, and inside arbitrarily
 * nested `children`, and a path list would go stale the first time a new
 * container type shipped. Pure.
 */
export const collectImageRefs = (
  app: string,
  node: unknown,
  where: string
): readonly ImageRef[] => {
  const out: ImageRef[] = []
  const visit = (value: unknown, path: string): void => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`))
      return
    }
    if (value === null || typeof value !== 'object') return
    const record = value as Record<string, unknown>

    if (record['type'] === 'image') {
      const props = (record['props'] ?? {}) as Record<string, unknown>
      const { src } = props
      if (typeof src === 'string' && src !== '') {
        out.push({
          app,
          where: path,
          src,
          // `in`, not truthiness: `alt: ''` is the CORRECT decorative marking.
          alt: 'alt' in props ? String(props['alt']) : undefined,
          loading: typeof props['loading'] === 'string' ? props['loading'] : undefined,
          variant: typeof record['variant'] === 'string' ? record['variant'] : undefined,
        })
      }
    }

    for (const [key, child] of Object.entries(record)) visit(child, `${path}.${key}`)
  }
  visit(node, where)
  return out
}

/** Collect `openGraph.image` / `twitter.image` from every page's `meta`. Pure. */
export const collectSocialRefs = (app: string, pages: unknown): readonly SocialImageRef[] => {
  if (!Array.isArray(pages)) return []
  const out: SocialImageRef[] = []
  for (const page of pages) {
    if (page === null || typeof page !== 'object') continue
    const record = page as Record<string, unknown>
    const { meta } = record
    if (meta === null || typeof meta !== 'object') continue
    const path = typeof record['path'] === 'string' ? record['path'] : '(unnamed page)'
    for (const key of SOCIAL_META_KEYS) {
      const block = (meta as Record<string, unknown>)[key]
      if (block === null || typeof block !== 'object') continue
      const url = (block as Record<string, unknown>)['image']
      if (typeof url === 'string' && url !== '') out.push({ app, where: `${path} → ${key}`, url })
    }
  }
  return out
}

/**
 * Which of the three things a `src` is, and therefore who owes it bytes.
 *
 * `external` is the one that is NOT checkable here — an absolute URL or a
 * protocol-relative one belongs to somebody else's origin. The other two are
 * both checked, against different sources.
 */
export type ReferenceKind = 'external' | 'engine-brand' | 'app-public'

/** Classify a `src` by who serves it. Pure. */
export const classifyReference = (src: string): ReferenceKind => {
  if (!src.startsWith('/') || src.startsWith('//')) return 'external'
  return src.startsWith(BRAND_MARK_PREFIX) ? 'engine-brand' : 'app-public'
}

/**
 * The embedded-corpus key an engine-served reference names, or `undefined`
 * when the reference is not engine-served.
 *
 * The key is the WHOLE remainder of the path after the prefix — `<unit>/<file>`
 * — because `assets/logo/` holds one directory per business unit and all four
 * hold files of the same names. That is the route's rule, not a convention
 * re-invented here: `embeddedAssetRoute` slices the prefix off `c.req.path` and
 * hands the remainder straight to the reader. Pure.
 */
export const brandMarkKeyFor = (src: string): string | undefined =>
  classifyReference(src) === 'engine-brand' ? src.slice(BRAND_MARK_PREFIX.length) : undefined

/**
 * Does the embedded corpus hold this key?
 *
 * `Object.hasOwn`, never `in` or a bare property read: `'toString'` is present
 * on every object's prototype, and a reference to `/assets/brand/toString`
 * must be a miss rather than a hit on `Function.prototype.toString`. The route
 * is fail-closed by holding a frozen map and joining nothing; this is the same
 * property stated as a lookup. Pure.
 */
export const servesEmbeddedBrandMark = (key: string): boolean =>
  Object.hasOwn(EMBEDDED_BRAND_MARKS, key)

/**
 * Filesystem path an app-relative `src` resolves to, or `undefined` when the
 * reference is not served out of the app's own `public/` — an absolute URL, a
 * data URI, or an engine-served brand mark, which lives in the embedded corpus
 * and has no per-app file to point at. Pure.
 */
export const publicPathFor = (appDir: string, src: string): string | undefined =>
  classifyReference(src) === 'app-public' ? join(ROOT, appDir, PUBLIC_DIR, src.slice(1)) : undefined

/** Group findings by class and cap the listing. Pure. */
const summarize = (
  app: string,
  kind: ImageFindingClass,
  message: string,
  items: readonly string[],
  tail: readonly string[]
): ImageFinding => ({
  app,
  kind,
  message,
  detail: [
    ...items.slice(0, MAX_LISTED).map((item) => `      ${item}`),
    ...(items.length > MAX_LISTED ? [`      … and ${items.length - MAX_LISTED} more`] : []),
    '',
    ...tail,
  ],
})

/**
 * Evaluate one app's image references. Pure — every input is already extracted.
 * `resolves` is injected so the evaluator stays filesystem-free and testable.
 */
export const evaluateImages = (
  app: string,
  extraction: ImageExtraction,
  resolves: (appDir: string, src: string) => boolean,
  /**
   * Where the app's files sit. Defaults to `apps/<name>`, the shape the test
   * fixtures use; the real run passes the discovered directory, which for the operator console is `src/admin`.
   */
  dir: string = `apps/${app}`
): readonly ImageFinding[] => {
  if (extraction.kind === 'unreadable') {
    return [
      {
        app,
        kind: 'extraction',
        message: `${dir}: the config could NOT be read — this is NOT an image violation.`,
        detail: [
          `      ${extraction.reason}`,
          '',
          '      No image reference could be enumerated, so every assertion was SKIPPED',
          '      for this app — an unknown reference set must never read as "no images".',
        ],
      },
    ]
  }
  if (extraction.kind === 'no-images') return []

  const findings: ImageFinding[] = []
  const { images, social } = extraction

  // An `external` reference is somebody else's origin and is not checkable
  // here. BOTH other kinds are checked — `resolves` is what knows which source
  // to ask, so a brand mark is never exempted from (a), only checked elsewhere.
  const unresolved = images.filter(
    (image) => classifyReference(image.src) !== 'external' && !resolves(dir, image.src)
  )
  if (unresolved.length > 0) {
    findings.push(
      summarize(
        app,
        'unresolved',
        `${dir}: ${unresolved.length} image \`src\` resolve(s) to no servable bytes.`,
        [
          ...new Set(
            unresolved.map((i) =>
              classifyReference(i.src) === 'engine-brand'
                ? `${i.src}  (engine-served — absent from the embedded brand corpus)`
                : `${i.src}  (${dir}/${PUBLIC_DIR}/)`
            )
          ),
        ],
        [
          '      A broken `src` renders as the browser’s alt-text placeholder, which no visual',
          '      snapshot distinguishes from a slow load. Either the asset was deleted or the',
          '      reference was renamed.',
          '',
          `      A \`${BRAND_MARK_PREFIX}\` path is served by the ENGINE, not by any app’s`,
          `      ${PUBLIC_DIR}/ — \`setupBrandMarkRoute\` answers it out of the corpus embedded`,
          '      in the binary, keyed `<unit>/<file>`. Add the file under `assets/logo/<unit>/`',
          '      and re-run `bun run scripts/build/generate-embedded-static-assets.ts`, or fix',
          '      the reference. Every other `/`-rooted path is the app’s own to ship.',
        ]
      )
    )
  }

  const wrongFormat = images.filter(
    (image) => isScreenshotRaster(image.src) && extensionOf(image.src) !== REQUIRED_RASTER_EXTENSION
  )
  if (wrongFormat.length > 0) {
    findings.push(
      summarize(
        app,
        'format',
        `${dir}: ${new Set(wrongFormat.map((i) => i.src)).size} raster image(s) are not ` +
          `${REQUIRED_RASTER_EXTENSION}.`,
        [...new Set(wrongFormat.map((i) => i.src))],
        [
          `      Ecoconception standing rule R1 asserts AVIF for ${dir}. These are COMMITTED`,
          '      assets, encoded once at authoring time, and every target browser decodes',
          '      AVIF — smaller AND faster, an engineering default rather than a frugality',
          '      toggle (standing rule R1).',
          '',
          '      Do NOT relax this to match the runtime pipeline: `file.transformImage`',
          '      emits `webp` because `Bun.Image`’s `bun` backend (the Linux default) ships',
          '      no AV1 ENCODER. That is an encode-side capability gap, not a decode-side',
          '      compatibility problem, so it does not apply to files committed here.',
          '',
          `      Exempt: ${EXEMPT_PREFIXES.join(', ')} (brand marks). Vectors are out of scope.`,
          '      Social cards are covered by the OG rule instead, and must NOT be converted.',
        ]
      )
    )
  }

  const notLazy = images.filter(
    (image) =>
      isScreenshotRaster(image.src) &&
      image.loading !== 'lazy' &&
      !(image.variant !== undefined && EAGER_VARIANTS.has(image.variant))
  )
  if (notLazy.length > 0) {
    findings.push(
      summarize(
        app,
        'lazy',
        `${dir}: ${notLazy.length} image(s) neither declare \`loading: 'lazy'\` nor carry ` +
          `an above-the-fold variant.`,
        notLazy.map((i) => `${i.src}  (${i.where})`),
        [
          `      Add \`loading: 'lazy'\`, or (if the image really is above the fold) give the`,
          `      component \`variant: '${[...EAGER_VARIANTS][0] ?? 'hero'}'\`, which is how`,
          '      a hero marks the one image that must load eagerly.',
          '      Lazy-loading an above-the-fold image delays the largest contentful paint, so',
          '      the carve-out is the rule applied as written, not an exception to it.',
        ]
      )
    )
  }

  const noAlt = images.filter((image) => image.alt === undefined)
  if (noAlt.length > 0) {
    findings.push(
      summarize(
        app,
        'alt',
        `${dir}: ${noAlt.length} image(s) omit \`alt\` entirely.`,
        noAlt.map((i) => `${i.src}  (${i.where})`),
        [
          '      An ABSENT `alt` makes a screen reader announce the filename. An EMPTY one',
          "      (`alt: ''`) marks the image decorative and is correct — it is what",
          '      shared-components.ts does for the GitHub mark. Choose one deliberately;',
          '      this rule only rejects having chosen neither.',
        ]
      )
    )
  }

  const avifSocial = social.filter((ref) => extensionOf(ref.url) === REQUIRED_RASTER_EXTENSION)
  if (avifSocial.length > 0) {
    findings.push(
      summarize(
        app,
        'og-format',
        `${dir}: ${avifSocial.length} social card image(s) are ${REQUIRED_RASTER_EXTENSION}.`,
        avifSocial.map((ref) => `${ref.url}  (${ref.where})`),
        [
          '      X, LinkedIn, Slack and Facebook do not reliably render an AVIF `og:image`.',
          '      Converting these breaks every link preview to save bytes no browser',
          '      downloads. Keep the social cards PNG or JPEG.',
          '',
          '      This is the AVIF carve-out written as an assertion rather than an',
          '      exemption, so a future bulk conversion fails here instead of shipping.',
        ]
      )
    )
  }

  return findings
}

/** Render the failure report. Consumed verbatim by `check-drift.ts`. Pure. */
export const formatImageReport = (findings: readonly ImageFinding[]): string => {
  if (findings.length === 0) {
    return 'Every referenced image satisfies M5 (format, lazy, alt) and the OG carve-out.'
  }

  const order: readonly ImageFindingClass[] = [
    'format',
    'og-format',
    'unresolved',
    'lazy',
    'alt',
    'extraction',
  ]
  const labels: Record<ImageFindingClass, string> = {
    format: 'FORMAT (a raster image is not AVIF — M5, §7)',
    'og-format': 'OG FORMAT (a social card is AVIF and will not render for crawlers)',
    unresolved: 'UNRESOLVED (a `src` points at no servable bytes)',
    lazy: 'LAZY (an image neither lazy-loads nor declares itself above the fold)',
    alt: 'ALT (an image omits `alt` entirely — neither described nor marked decorative)',
    extraction: 'EXTRACTION (a config could not be read — tooling, not content)',
  }

  const lines: string[] = [
    `Image format drift: ${findings.length} finding(s).`,
    '',
    "The rule: ecoconception standing rule R1 (CLAUDE.md). The surface: every `type: 'image'`",
    'component in each app config, plus every openGraph/twitter card image.',
    '',
  ]

  for (const kind of order) {
    const group = findings.filter((f) => f.kind === kind)
    if (group.length === 0) continue
    lines.push(`  ${labels[kind]}`)
    for (const finding of group) {
      lines.push(`    ${finding.message}`)
      if (finding.detail !== undefined) lines.push(...finding.detail)
      lines.push('')
    }
  }

  lines.push('  Re-run just this check:', `    ${RERUN_COMMAND}`)
  return lines.join('\n').trimEnd()
}

// =============================================================================
// Filesystem shell
// =============================================================================

/**
 * Load one app's resolved config and enumerate its image references.
 *
 * Same PLAUSIBILITY SENTINEL as its siblings (`name` is a non-empty string): a
 * stub or partially resolved module becomes `unreadable`, never "an app with no
 * images".
 */
export const loadImageExtraction = async (configPath: string): Promise<ImageExtraction> => {
  let config: unknown
  try {
    config = await loadSchemaFromFile(join(ROOT, configPath))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { kind: 'unreadable', reason: `${configPath} failed to load: ${message}` }
  }
  if (config === null || typeof config !== 'object') {
    return { kind: 'unreadable', reason: `${configPath} did not resolve to an object.` }
  }
  const record = config as Record<string, unknown>
  const { name } = record
  if (typeof name !== 'string' || name.length === 0) {
    return {
      kind: 'unreadable',
      reason:
        `${configPath} loaded but has no non-empty \`name\` — it is a stub or only ` +
        `partially resolved, so its image references cannot be trusted to be complete.`,
    }
  }

  const app = configPath.split('/')[1] ?? ''
  const images = [
    ...collectImageRefs(app, record['pages'], 'pages'),
    ...collectImageRefs(app, record['components'], 'components'),
  ]
  const social = collectSocialRefs(app, record['pages'])
  if (images.length === 0 && social.length === 0) return { kind: 'no-images' }
  return { kind: 'read', images, social }
}

/**
 * Does a `src` resolve to bytes something will actually serve?
 *
 * Two sources, and the reference itself says which one owes it:
 *
 *   - an engine-served `/assets/brand/` path → the EMBEDDED corpus, looked up
 *     by the same `<unit>/<file>` key `readEmbeddedBrandMark` uses. No
 *     filesystem is touched, because in the compiled binary there is no file
 *     to touch;
 *   - anything else app-relative → `<app dir>/public/` on disk;
 *   - an `external` reference → vacuously true, and never reached: the
 *     evaluator filters it out before asking.
 *
 * Exported so the co-located test can drive the brand branch against the REAL
 * corpus rather than a fixture — which is what makes a renamed embedded mark
 * fail a unit test as well as the gate.
 */
export const resolvesReference = (appDir: string, src: string): boolean => {
  const brandKey = brandMarkKeyFor(src)
  if (brandKey !== undefined) return servesEmbeddedBrandMark(brandKey)
  const target = publicPathFor(appDir, src)
  return target === undefined || existsSync(target)
}

/**
 * Run the image-format drift check and return a structured outcome.
 * Consumed by the `check-drift.ts` orchestrator.
 */
export const runImageFormatDrift = async (): Promise<DriftOutcome> => {
  // FLOOR: an empty brand corpus means the embedded-asset generator stopped
  // collecting `assets/logo/`, and every `/assets/brand/` reference would then
  // be reported as unresolved — a correct-looking red pointing at the wrong
  // file. Throw instead, so the report names the generator rather than the
  // config. `runOne` in `check-drift.ts` turns this into a loud failed result.
  const brandKeys = Object.keys(EMBEDDED_BRAND_MARKS)
  if (brandKeys.length === 0) {
    throw new Error(
      `the embedded brand-mark corpus is EMPTY, so every \`${BRAND_MARK_PREFIX}\` reference ` +
        `would be reported as unresolved. Re-run ` +
        `\`bun run scripts/build/generate-embedded-static-assets.ts\`; if it still emits an ` +
        `empty BRAND_MARK_FILES, its collection of assets/logo/ is broken.`
    )
  }

  const discovered = await discoverApps(IMAGE_APP_ROOTS)
  const findings: ImageFinding[] = []
  const summaries: string[] = []
  let totalImages = 0
  let anyReadable = false

  for (const app of discovered) {
    if (app.configPath === undefined) continue
    const extraction = await loadImageExtraction(app.configPath)
    findings.push(...evaluateImages(app.app, extraction, resolvesReference, appDirOf(app)))

    if (extraction.kind === 'read') {
      anyReadable = true
      totalImages += extraction.images.length
      summaries.push(
        `${app.app} (${extraction.images.length} image(s), ${extraction.social.length} social card(s))`
      )
    } else if (extraction.kind === 'no-images') {
      anyReadable = true
      summaries.push(`${app.app} (0 images, verified)`)
    } else {
      summaries.push(`${app.app} (UNREADABLE)`)
    }
  }

  // SENTINEL: the walk keys on `type: 'image'` with a `props.src`. If that
  // authoring shape changes, every assertion above silently becomes vacuous.
  if (anyReadable && totalImages === 0) {
    throw new Error(
      `every app config loaded but NOT ONE \`type: 'image'\` component was found. The image ` +
        `authoring shape likely changed; update collectImageRefs in ` +
        `scripts/drift/check-image-format-drift.ts. Every M5 assertion is vacuous until this is fixed.`
    )
  }

  scopeNote(
    'image-format-drift',
    `  Image Format Drift scope — walked ${discovered.length} app(s): ` +
      `${summaries.length === 0 ? 'none' : summaries.join(', ')}; ` +
      `required raster format ${REQUIRED_RASTER_EXTENSION}; ` +
      `eager variant(s) ${[...EAGER_VARIANTS].join(', ')}; ` +
      `${brandKeys.length} embedded brand mark(s) servable off ${BRAND_MARK_PREFIX}; ` +
      `not covered: ${SCOPE_NOTES.join('; ')}.`
  )

  return { ok: findings.length === 0, report: formatImageReport(findings) }
}

const main = async (): Promise<void> => {
  const outcome = await runImageFormatDrift()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-image-format-drift failed: ${message}`)
    process.exit(2)
  })
}
