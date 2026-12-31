/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Image Format Drift check.
 *
 * Every test drives a PURE helper with an inline fixture — no filesystem, no
 * subprocess. `evaluateImages` takes its `resolves` predicate by injection for
 * exactly this reason.
 *
 * The tests that matter most are the CARVE-OUTS, because a carve-out that is
 * merely remembered is the failure mode this check exists to end: the hero shot
 * must not be flagged for being eager, `/logos/` must not be flagged for not
 * being AVIF, `alt: ''` must not be flagged as missing, and a social card must
 * be flagged the moment it BECOMES AVIF.
 */

import { describe, expect, test } from 'bun:test'
import {
  type ImageExtraction,
  type ImageRef,
  type SocialImageRef,
  brandMarkKeyFor,
  classifyReference,
  collectImageRefs,
  collectSocialRefs,
  evaluateImages,
  extensionOf,
  formatImageReport,
  isExempt,
  isScreenshotRaster,
  resolvesReference,
  servesEmbeddedBrandMark,
} from './check-image-format-drift'

/** The two marks `src/admin/config/pages/login.ts` draws its sign-in card with. */
const ADMIN_LOGIN_MARKS: readonly string[] = [
  '/assets/brand/sovrium/mark-light-outline.svg',
  '/assets/brand/sovrium/mark-dark-outline.svg',
]

// =============================================================================
// Fixtures
// =============================================================================

const image = (over: Partial<ImageRef> & { readonly src: string }): ImageRef => ({
  app: 'website',
  where: 'pages[0]',
  alt: 'a description',
  loading: 'lazy',
  ...over,
})

const readable = (
  images: readonly ImageRef[],
  social: readonly SocialImageRef[] = []
): ImageExtraction => ({ kind: 'read', images, social })

/** Every `src` resolves, unless the test says otherwise. */
const allResolve = (): boolean => true

const kinds = (findings: readonly { readonly kind: string }[]): readonly string[] =>
  findings.map((f) => f.kind)

// =============================================================================
// extensionOf
// =============================================================================

describe('extensionOf', () => {
  test('reads the extension of a path and of an absolute URL', () => {
    expect(extensionOf('/apps/crm.png')).toBe('.png')
    expect(extensionOf('https://sovrium.com/og-image.png')).toBe('.png')
  })

  test('is case-insensitive and ignores a query or fragment', () => {
    expect(extensionOf('/a/B.PNG')).toBe('.png')
    expect(extensionOf('/a/b.avif?v=2')).toBe('.avif')
    expect(extensionOf('/a/b.avif#x')).toBe('.avif')
  })

  test('a dot in a DIRECTORY name is not an extension', () => {
    expect(extensionOf('/v1.2/asset')).toBe('')
  })

  test('an extensionless reference has no extension', () => {
    expect(extensionOf('/api/image')).toBe('')
  })
})

// =============================================================================
// The rule's domain
// =============================================================================

describe('isScreenshotRaster', () => {
  test('a raster outside the exempt prefixes is in the domain', () => {
    expect(isScreenshotRaster('/apps/crm.png')).toBe(true)
    expect(isScreenshotRaster('/demo-dashboard.png')).toBe(true)
    expect(isScreenshotRaster('/photo.jpeg')).toBe(true)
  })

  test('a vector is NOT — §7 governs screenshots', () => {
    expect(isScreenshotRaster('/logos/sovrium-mark.svg')).toBe(false)
    expect(isScreenshotRaster('/diagram.svg')).toBe(false)
  })

  test('a brand mark is NOT, even as a raster', () => {
    expect(isExempt('/logos/acme-tools.png')).toBe(true)
    expect(isScreenshotRaster('/logos/acme-tools.png')).toBe(false)
  })

  test('an AVIF screenshot is still in the domain — the domain is not the verdict', () => {
    expect(isScreenshotRaster('/apps/crm.avif')).toBe(true)
  })
})

// =============================================================================
// Engine-served brand marks — the second source of servable bytes
// =============================================================================

describe('classifyReference', () => {
  test('a `/assets/brand/` path is engine-served', () => {
    for (const src of ADMIN_LOGIN_MARKS) expect(classifyReference(src)).toBe('engine-brand')
  })

  test('any other root-relative path is the app’s own to ship', () => {
    expect(classifyReference('/apps/crm.avif')).toBe('app-public')
    expect(classifyReference('/logos/mark.svg')).toBe('app-public')
    // Adjacent but NOT the prefix — one directory over is a different route.
    expect(classifyReference('/assets/design-system/sample-still.avif')).toBe('app-public')
  })

  test('an absolute or protocol-relative URL is external', () => {
    expect(classifyReference('https://cdn.example.com/x.avif')).toBe('external')
    expect(classifyReference('//cdn.example.com/x.avif')).toBe('external')
    expect(classifyReference('data:image/gif;base64,R0lGOD')).toBe('external')
  })
})

describe('brandMarkKeyFor', () => {
  test('the key is the WHOLE remainder — `<unit>/<file>`, as the route slices it', () => {
    expect(brandMarkKeyFor('/assets/brand/sovrium/mark-light-outline.svg')).toBe(
      'sovrium/mark-light-outline.svg'
    )
  })

  test('a non-engine reference has no key', () => {
    expect(brandMarkKeyFor('/logos/mark.svg')).toBeUndefined()
    expect(brandMarkKeyFor('https://cdn.example.com/mark.svg')).toBeUndefined()
  })
})

describe('servesEmbeddedBrandMark — against the REAL embedded corpus', () => {
  test('CANARY: every mark src/admin’s sign-in card names is in the corpus', () => {
    // Bound to the corpus the route reads, so RENAMING or dropping an embedded
    // mark fails here — the gate must not be satisfiable by convention alone.
    for (const src of ADMIN_LOGIN_MARKS) {
      expect(servesEmbeddedBrandMark(brandMarkKeyFor(src) ?? '')).toBe(true)
    }
  })

  test('CANARY: a brand file the corpus does NOT hold is a miss', () => {
    expect(servesEmbeddedBrandMark('sovrium/mark-chartreuse.svg')).toBe(false)
    // The served names are the only addresses: a file name on disk, or any other
    // spelling, is a miss. A miss here is the 404 the route answers.
    expect(servesEmbeddedBrandMark('sovrium/mark.svg')).toBe(false)
    expect(servesEmbeddedBrandMark('sovrium/mark-light.svg')).toBe(false)
    // The unit qualifier is load-bearing — an unqualified filename is a miss.
    expect(servesEmbeddedBrandMark('mark-light-outline.svg')).toBe(false)
  })

  test('a nested or traversing spelling is an ordinary miss, never a resolved read', () => {
    expect(servesEmbeddedBrandMark('sovrium/nested/mark-light-outline.svg')).toBe(false)
    expect(servesEmbeddedBrandMark('../../../.env')).toBe(false)
  })

  test('ANTI-SILENT-PASS: a prototype property name is a miss, not a hit', () => {
    // `'toString' in {}` is true. A bare `in` or property read here would make
    // `/assets/brand/toString` resolve against Function.prototype.
    expect(servesEmbeddedBrandMark('toString')).toBe(false)
    expect(servesEmbeddedBrandMark('constructor')).toBe(false)
  })
})

describe('resolvesReference — the two sources', () => {
  test('CANARY: the engine-served marks resolve without touching any app’s public/', () => {
    // `src/admin` has NO `public/` directory. Resolving these against one
    // would report two marks that answer 200 live.
    for (const src of ADMIN_LOGIN_MARKS) expect(resolvesReference('src/admin', src)).toBe(true)
  })

  test('CANARY: an engine-served path absent from the corpus does NOT resolve', () => {
    expect(resolvesReference('src/admin', '/assets/brand/sovrium/mark-chartreuse.svg')).toBe(false)
    expect(resolvesReference('src/admin', '/assets/brand/nosuchunit/mark-light-outline.svg')).toBe(
      false
    )
  })

  test('the app the reference came from does not change an engine-served verdict', () => {
    // The corpus is the engine's, not the app's — a brand mark resolves the
    // same from any app, which is the whole reason the route is root-mounted.
    const [first = ''] = ADMIN_LOGIN_MARKS
    expect(resolvesReference('apps/crm', first)).toBe(resolvesReference('src/admin', first))
  })

  test('an external reference is vacuously true — it is somebody else’s origin', () => {
    expect(resolvesReference('apps/crm', 'https://cdn.example.com/x.avif')).toBe(true)
  })
})

describe('the embedded brand corpus — floors', () => {
  test('FLOOR: the corpus is non-empty, so the brand branch is not vacuous', async () => {
    const { BRAND_MARK_FILES } =
      await import('@/infrastructure/assets/embedded-static-assets.generated')

    expect(Object.keys(BRAND_MARK_FILES as object).length).toBeGreaterThan(0)
  })

  test('FLOOR: every key is `<unit>/<file>` — the shape the route slices for', async () => {
    const { BRAND_MARK_FILES } =
      await import('@/infrastructure/assets/embedded-static-assets.generated')

    for (const key of Object.keys(BRAND_MARK_FILES as object)) {
      expect(key.split('/')).toHaveLength(2)
    }
  })

  test('CANARY: the prefix the route serves is the published brand-mark path', async () => {
    // Imported from the route rather than read out of its source by path: a
    // source-grep broke on every split of the route module. The literal below
    // is the PUBLIC path configs and specs name, so a change must ask a human.
    const { BRAND_MARK_PREFIX } =
      await import('@/infrastructure/server/route-setup/embedded-asset-routes')

    expect(BRAND_MARK_PREFIX).toBe('/assets/brand/')
  })
})

// =============================================================================
// collectImageRefs — the walk
// =============================================================================

describe('collectImageRefs', () => {
  test('finds images at any nesting depth', () => {
    const tree = [
      {
        type: 'container',
        children: [
          { type: 'text', content: 'x' },
          { type: 'image', props: { src: '/a.png', alt: 'a', loading: 'lazy' } },
          { type: 'container', children: [{ type: 'image', props: { src: '/b.png', alt: 'b' } }] },
        ],
      },
    ]

    expect(collectImageRefs('website', tree, 'pages').map((i) => i.src)).toEqual([
      '/a.png',
      '/b.png',
    ])
  })

  test('reads `variant` off the component, not the props', () => {
    const tree = [{ type: 'image', variant: 'hero', props: { src: '/h.png', alt: 'h' } }]

    expect(collectImageRefs('website', tree, 'pages')[0]?.variant).toBe('hero')
  })

  test('ANTI-SILENT-PASS: `alt: ""` is PRESENT, not missing', () => {
    const tree = [{ type: 'image', props: { src: '/i.svg', alt: '' } }]

    expect(collectImageRefs('website', tree, 'pages')[0]?.alt).toBe('')
  })

  test('an omitted `alt` is undefined', () => {
    const tree = [{ type: 'image', props: { src: '/i.svg' } }]

    expect(collectImageRefs('website', tree, 'pages')[0]?.alt).toBeUndefined()
  })

  test('an image with no `src` is not collected', () => {
    const tree = [{ type: 'image', props: { alt: 'x' } }]

    expect(collectImageRefs('website', tree, 'pages')).toEqual([])
  })
})

describe('collectSocialRefs', () => {
  test('reads openGraph and twitter card images', () => {
    const pages = [
      {
        path: '/',
        meta: {
          openGraph: { image: 'https://sovrium.com/og-image.png' },
          twitter: { image: 'https://sovrium.com/og-image.png' },
        },
      },
    ]

    expect(collectSocialRefs('website', pages)).toHaveLength(2)
  })

  test('does NOT read meta.favicons — they must stay PNG/ICO', () => {
    const pages = [
      { path: '/', meta: { favicons: [{ rel: 'icon', href: './favicon/apple-touch-icon.png' }] } },
    ]

    expect(collectSocialRefs('website', pages)).toEqual([])
  })
})

// =============================================================================
// evaluateImages — the assertions
// =============================================================================

describe('evaluateImages', () => {
  test('a compliant set produces NO finding', () => {
    const findings = evaluateImages(
      'website',
      readable([
        image({ src: '/apps/crm.avif' }),
        image({ src: '/logos/mark.svg', loading: undefined }),
      ]),
      allResolve
    )

    expect(findings).toEqual([])
  })

  test('(b) FORMAT: a non-AVIF screenshot is reported', () => {
    const findings = evaluateImages(
      'website',
      readable([image({ src: '/apps/crm.png' })]),
      allResolve
    )

    expect(kinds(findings)).toEqual(['format'])
    expect(findings[0]?.detail?.join('\n')).toContain('/apps/crm.png')
  })

  test('CARVE-OUT: a brand mark is NOT reported for format', () => {
    const findings = evaluateImages(
      'website',
      readable([image({ src: '/logos/acme-tools.png', loading: undefined })]),
      allResolve
    )

    expect(findings).toEqual([])
  })

  test('(c) LAZY: a screenshot without `loading: lazy` is reported', () => {
    const findings = evaluateImages(
      'website',
      readable([image({ src: '/apps/crm.avif', loading: undefined })]),
      allResolve
    )

    expect(kinds(findings)).toEqual(['lazy'])
  })

  test('CARVE-OUT: `variant: hero` may be eager — the rule applied correctly', () => {
    const findings = evaluateImages(
      'website',
      readable([image({ src: '/demo-dashboard.avif', loading: undefined, variant: 'hero' })]),
      allResolve
    )

    expect(findings).toEqual([])
  })

  test('CARVE-OUT: LAZY never fires on a vector or a brand mark', () => {
    // Navbar icons carry no `loading`, and a rule that flags them is a rule
    // people learn to scroll past.
    const findings = evaluateImages(
      'website',
      readable([
        image({ src: '/logos/github-mark.svg', loading: undefined, alt: '' }),
        image({ src: '/logos/acme-tools.png', loading: undefined }),
      ]),
      allResolve
    )

    expect(findings).toEqual([])
  })

  test('(d) ALT: an omitted alt is reported — for a vector too', () => {
    const findings = evaluateImages(
      'website',
      readable([image({ src: '/logos/mark.svg', alt: undefined, loading: undefined })]),
      allResolve
    )

    expect(kinds(findings)).toEqual(['alt'])
  })

  test('CARVE-OUT: `alt: ""` is the correct decorative marking, never a finding', () => {
    const findings = evaluateImages(
      'website',
      readable([image({ src: '/logos/github-mark.svg', alt: '', loading: undefined })]),
      allResolve
    )

    expect(findings).toEqual([])
  })

  test('(e) OG FORMAT: an AVIF social card is reported — the carve-out with teeth', () => {
    const findings = evaluateImages(
      'website',
      readable([], [{ app: 'website', where: '/ → openGraph', url: 'https://x.com/og.avif' }]),
      allResolve
    )

    expect(kinds(findings)).toEqual(['og-format'])
    expect(findings[0]?.detail?.join('\n')).toContain('link preview')
  })

  test('(e) OG FORMAT: a PNG social card is correct and produces no finding', () => {
    const findings = evaluateImages(
      'website',
      readable([], [{ app: 'website', where: '/ → openGraph', url: 'https://x.com/og.png' }]),
      allResolve
    )

    expect(findings).toEqual([])
  })

  test('(a) RESOLUTION: a src pointing at no file is reported', () => {
    const findings = evaluateImages(
      'website',
      readable([image({ src: '/apps/gone.avif' })]),
      () => false
    )

    expect(kinds(findings)).toEqual(['unresolved'])
  })

  test('(a) RESOLUTION: an absolute URL is not resolved against public/', () => {
    const findings = evaluateImages(
      'website',
      readable([image({ src: 'https://cdn.example.com/x.avif' })]),
      () => false
    )

    expect(findings).toEqual([])
  })

  test('(a) RESOLUTION: an engine-served mark is CHECKED, not exempted', () => {
    // The fix for the `src/admin` red must not be "skip `/assets/brand/`".
    // With a resolver that serves nothing, the reference is still a finding.
    const [first = ''] = ADMIN_LOGIN_MARKS
    const findings = evaluateImages('admin', readable([image({ src: first })]), () => false)

    expect(kinds(findings)).toEqual(['unresolved'])
  })

  test('(a) RESOLUTION: CANARY — a brand mark absent from the real corpus fails', () => {
    // End to end through the REAL corpus: this is the assertion that keeps a
    // renamed or deleted embedded mark failing the gate.
    const findings = evaluateImages(
      'admin',
      readable([image({ src: '/assets/brand/sovrium/mark-chartreuse.svg' })]),
      resolvesReference
    )

    expect(kinds(findings)).toEqual(['unresolved'])
    expect(findings[0]?.detail?.join('\n')).toContain('absent from the embedded brand corpus')
  })

  test('(a) RESOLUTION: CANARY — the marks src/admin really names produce NO finding', () => {
    const findings = evaluateImages(
      'admin',
      readable(ADMIN_LOGIN_MARKS.map((src) => image({ app: 'admin', src, loading: undefined }))),
      resolvesReference
    )

    expect(findings).toEqual([])
  })

  test('a MISSING public/ asset is still reported alongside a resolving brand mark', () => {
    const [first = ''] = ADMIN_LOGIN_MARKS
    const findings = evaluateImages(
      'admin',
      readable([
        image({ app: 'admin', src: first, loading: undefined }),
        image({ app: 'admin', src: '/apps/gone.avif' }),
      ]),
      // Brand marks resolve off the corpus; nothing resolves on disk.
      (app, src) =>
        classifyReference(src) === 'engine-brand' ? resolvesReference(app, src) : false
    )

    expect(kinds(findings)).toEqual(['unresolved'])
    const detail = findings[0]?.detail?.join('\n') ?? ''
    expect(detail).toContain('/apps/gone.avif')
    expect(detail).not.toContain('mark-light-outline.svg')
  })
})

// =============================================================================
// Anti-silent-pass
// =============================================================================

describe('anti-silent-pass', () => {
  test('an UNREADABLE config is an extraction finding, never "no images"', () => {
    const findings = evaluateImages(
      'website',
      { kind: 'unreadable', reason: 'app.ts failed to load: boom' },
      allResolve
    )

    expect(kinds(findings)).toEqual(['extraction'])
    expect(findings[0]?.message).toContain('NOT an image violation')
    expect(findings[0]?.detail?.join('\n')).toContain('SKIPPED')
  })

  test('a VERIFIED zero produces no finding', () => {
    expect(evaluateImages('website', { kind: 'no-images' }, allResolve)).toEqual([])
  })
})

// =============================================================================
// formatImageReport
// =============================================================================

describe('formatImageReport', () => {
  test('a clean run says so', () => {
    expect(formatImageReport([])).toContain('satisfies M5')
  })

  test('FORMAT is printed before OG FORMAT, and both before the softer classes', () => {
    const report = formatImageReport([
      { app: 'a', kind: 'alt', message: 'alt' },
      { app: 'a', kind: 'og-format', message: 'og' },
      { app: 'a', kind: 'format', message: 'fmt' },
    ])

    expect(report.indexOf('FORMAT (')).toBeLessThan(report.indexOf('OG FORMAT'))
    expect(report.indexOf('OG FORMAT')).toBeLessThan(report.indexOf('ALT ('))
  })
})
