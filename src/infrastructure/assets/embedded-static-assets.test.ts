/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the embedded design-system sample-media accessor.
 *
 * WHY THIS EXISTS
 *
 * The sample family is the first BINARY family in the embedded-asset manifest.
 * Migrations are SQL and templates are YAML and Markdown, so a text-lossy
 * reader of those goes unnoticed: a UTF-8 round-trip leaves ASCII untouched,
 * and both families are effectively all ASCII. A 24 KB MP3 is not — it holds
 * every byte value, it holds sequences that are not valid UTF-8, and a
 * `.text()` read anywhere on the path replaces each of those with U+FFFD and
 * hands the browser a file that decodes to noise or refuses to play at all.
 *
 * So these tests compare the accessor's bytes against the file on disk with
 * `Bun.deepEquals`, byte for byte and length included. They are cheap, and they
 * are the only thing standing between "the console plays a chime" and "the
 * console serves 24 KB of replacement characters" — a difference no type, no
 * lint rule and no drift gate can see, because the manifest is a map of paths
 * and every path in it is a correct string either way.
 *
 * WHAT THEY DO NOT COVER
 *
 * The `$bunfs` half. In dev these paths are real files; only a compiled binary
 * exercises the embedded read. That is the @packaging tier's job, not a unit
 * test's — but the mechanism is identical to the one `materializeMigrations`
 * uses in the shipped binary, so what these tests must hold is the encoding,
 * not the resolution.
 */

import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { inferMimeFromKey } from '@/domain/kernel/identity/mime-types'
import { readEmbeddedBrandMark, readEmbeddedSample } from './embedded-static-assets'

const SAMPLES_DIR = join(import.meta.dir, '../../../src/admin/assets/samples')
const BRAND_LOGO_DIR = join(import.meta.dir, '../../../assets/logo')

/** Basename → the MIME type the console needs a browser to receive. */
const SAMPLES = {
  'sample-still.avif': 'image/avif',
  'sample-motion.webm': 'video/webm',
  'sample-chime.mp3': 'audio/mpeg',
} as const

describe('readEmbeddedSample — byte fidelity', () => {
  for (const name of Object.keys(SAMPLES)) {
    test(`${name} round-trips byte for byte`, async () => {
      const sample = await readEmbeddedSample(name)
      expect(sample).toBeDefined()

      const onDisk = await Bun.file(join(SAMPLES_DIR, name)).bytes()
      // Length first: a mismatch here is a truncation, and reading it off the
      // byte-equality failure alone is needlessly hard.
      expect(sample?.bytes.length).toBe(onDisk.length)
      expect(Bun.deepEquals(sample?.bytes, onDisk)).toBe(true)
    })
  }

  test('the three samples together stay inside their 44 KB budget', async () => {
    // Every byte here ships in the binary for every operator, whether or not
    // they ever open the design-system console. The individual ceilings are
    // asserted by an admin design system spec against what is SERVED; this is the
    // same budget measured against what is EMBEDDED, which is the cost side.
    const sizes = await Promise.all(
      Object.keys(SAMPLES).map(async (name) => (await readEmbeddedSample(name))?.bytes.length ?? 0)
    )
    expect(sizes.reduce((a, b) => a + b, 0)).toBeLessThan(45 * 1024)
  })
})

describe('readEmbeddedSample — lookup contract', () => {
  test('an unknown name is a miss, not a throw', async () => {
    // The route turns `undefined` into a 404; a throw would be a 500.
    expect(await readEmbeddedSample('sample-nonexistent.avif')).toBeUndefined()
  })

  test('a traversal attempt is just a miss', async () => {
    // There is no path join in this accessor — the name is a property key on a
    // fixed map — so traversal is not defended against, it is unexpressible.
    expect(await readEmbeddedSample('../../../.env')).toBeUndefined()
    expect(await readEmbeddedSample('/etc/passwd')).toBeUndefined()
  })
})

describe('readEmbeddedSample — content type', () => {
  test('the type comes from the shared extension map, not a second one here', async () => {
    // This is the property the accessor is answerable for: it must not grow a
    // private extension→MIME table beside `EXTENSION_MIME_MAP`, because the day
    // the two disagree the console and the bucket routes serve the same bytes
    // under different types. Asserting the DELEGATION rather than the answer is
    // also what keeps this test stable when the map is extended.
    for (const name of Object.keys(SAMPLES)) {
      expect((await readEmbeddedSample(name))?.contentType).toBe(inferMimeFromKey(name))
    }
  })

  test('the still is already served as image/avif', async () => {
    expect((await readEmbeddedSample('sample-still.avif'))?.contentType).toBe('image/avif')
  })

  // The answer for `webm` and `mp3` belongs in `mime-types.test.ts` beside the
  // map, not here, where it would test someone else's file through two
  // indirections.
})

/**
 * The brand-mark family — the marks the operator console draws ITSELF with.
 *
 * It differs from the sample family in exactly one way, and everything below
 * follows from it: the key is UNIT-QUALIFIED (`sovrium/mark-light-outline.svg`)
 * because `assets/logo/` holds one directory per business unit and all four
 * hold files of the same names. That separator is the thing worth pinning — it
 * is the first key in this module that contains one, and the temptation to
 * "resolve" it is exactly what would turn a frozen-map miss into a filesystem
 * read.
 */
const BRAND_MARKS = ['sovrium/mark-light-outline.svg', 'sovrium/mark-dark-outline.svg'] as const

/** The file each served name answers with: the brand kit's own names, on disk. */
const BRAND_MARK_SOURCES = {
  'sovrium/mark-light-outline.svg': 'sovrium/mark.svg',
  'sovrium/mark-dark-outline.svg': 'sovrium/mark-dark.svg',
} as const

describe('readEmbeddedBrandMark — the served set', () => {
  for (const key of BRAND_MARKS) {
    test(`${key} round-trips byte for byte and is announced as SVG`, async () => {
      const mark = await readEmbeddedBrandMark(key)
      expect(mark).toBeDefined()

      const onDisk = await Bun.file(join(BRAND_LOGO_DIR, BRAND_MARK_SOURCES[key])).bytes()
      expect(mark?.bytes.length).toBe(onDisk.length)
      expect(Bun.deepEquals(mark?.bytes, onDisk)).toBe(true)
      // A `.svg` served as octet-stream renders as a download prompt, not a
      // mark. `inferMimeFromKey` reads the extension and is indifferent to the
      // leading directory — which is the only reason a unit-qualified key can
      // go through the same helper a bare basename does.
      expect(mark?.contentType).toBe('image/svg+xml')
    })
  }

  test('every served mark is outlined and fixed-ink — no <text>, no currentColor', async () => {
    // The two ways an `<img>`-loaded SVG silently draws the WRONG thing, both
    // testable from the bytes. Live text reaches no webfont and falls back to
    // `system-ui`; `currentColor` resolves against the SVG's own document and
    // paints black on a dark console.
    for (const key of BRAND_MARKS) {
      const body = new TextDecoder().decode((await readEmbeddedBrandMark(key))?.bytes)
      expect(body).not.toContain('<text')
      expect(body).not.toContain('currentColor')
    }
  })

  test('the two grounds carry different inks', async () => {
    // One file served twice, or one ink in both, satisfies every status check
    // and still paints a black mark on a black page.
    const light = new TextDecoder().decode((await readEmbeddedBrandMark(BRAND_MARKS[0]))?.bytes)
    const dark = new TextDecoder().decode((await readEmbeddedBrandMark(BRAND_MARKS[1]))?.bytes)
    expect(light).toContain('#1b1614')
    expect(light).not.toContain('#ffffff')
    expect(dark).toContain('#ffffff')
    expect(dark).not.toContain('#1b1614')
  })
})

describe('readEmbeddedBrandMark — lookup contract', () => {
  test('the source files’ own names are NOT addresses', async () => {
    // The served names are the contract; a second address for the same mark
    // would be one more public URL to keep. A miss here is what makes the
    // serving route answer 404.
    expect(await readEmbeddedBrandMark('sovrium/mark.svg')).toBeUndefined()
    expect(await readEmbeddedBrandMark('sovrium/mark-dark.svg')).toBeUndefined()
    expect(await readEmbeddedBrandMark('sovrium/mark-light.svg')).toBeUndefined()
  })

  test('the lockups and the avatar are NOT in the family', async () => {
    expect(await readEmbeddedBrandMark('sovrium/lockup-light.svg')).toBeUndefined()
    expect(await readEmbeddedBrandMark('sovrium/avatar.svg')).toBeUndefined()
  })

  test('a bare basename misses — the unit is part of the key, not optional', async () => {
    expect(await readEmbeddedBrandMark('mark-light-outline.svg')).toBeUndefined()
  })

  test('a deeper spelling and a traversal are ordinary misses, not reads', async () => {
    // THE security property, and it holds for one reason: the lookup is a
    // property read on a frozen map. Nothing joins, resolves or normalizes, so
    // there is no path to escape from — a separator in the key is data.
    expect(await readEmbeddedBrandMark('sovrium/nested/mark-light-outline.svg')).toBeUndefined()
    expect(await readEmbeddedBrandMark('sovrium/../../../.env')).toBeUndefined()
    expect(await readEmbeddedBrandMark('../../../.env')).toBeUndefined()
    expect(await readEmbeddedBrandMark('/etc/passwd')).toBeUndefined()
  })
})
