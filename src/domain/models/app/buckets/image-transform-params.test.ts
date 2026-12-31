/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  defaultTransformParams,
  downloadTransformParams,
  hasTransformParams,
  parseTransformParams,
} from '@/domain/models/app/buckets/image-transform-params'

describe('parseTransformParams', () => {
  test('defaults fit to inside when only dimensions are given', () => {
    const result = parseTransformParams({ width: '200', height: '200' })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.params.width).toBe(200)
      expect(result.params.height).toBe(200)
      expect(result.params.fit).toBe('inside')
    }
  })

  test.each(['fill', 'inside'] as const)('parses fit=%s', (fit) => {
    const result = parseTransformParams({ width: '200', height: '200', fit })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.params.fit).toBe(fit)
  })

  // There is no cropping: refusing is what stops a `crop` URL from quietly
  // serving un-cropped images.
  test.each(['center', 'entropy', 'attention', '50,30', '0,100', '1,2,3'])(
    'rejects crop=%s',
    (crop) => {
      const result = parseTransformParams({ width: '200', crop })
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.error).toContain('crop')
    }
  )

  test('rejects crop regardless of the fit mode it is paired with', () => {
    for (const fit of ['fill', 'inside']) {
      const result = parseTransformParams({ width: '200', height: '200', fit, crop: 'entropy' })
      expect(result.ok).toBe(false)
    }
  })

  test('an empty crop parameter is not a crop request', () => {
    const result = parseTransformParams({ width: '200', crop: '' })
    expect(result.ok).toBe(true)
  })

  // An unrecognised fit must not fall back silently, or a typo changes the
  // output rather than reporting itself. `cover` / `contain` / `outside` are
  // unrecognised too: there is no cropping.
  test.each(['cover', 'contain', 'outside', 'bogus'])('rejects fit=%s', (fit) => {
    const result = parseTransformParams({ width: '200', height: '200', fit })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain(fit)
  })

  test('ignores non-numeric dimensions', () => {
    const result = parseTransformParams({ width: 'abc', height: 'xyz' })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.params.width).toBeUndefined()
      expect(result.params.height).toBeUndefined()
    }
  })

  test('rejects width below the 1-2500 range', () => {
    const result = parseTransformParams({ width: '0' })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('width')
  })

  test('rejects width above the 1-2500 range', () => {
    const result = parseTransformParams({ width: '3000' })
    expect(result.ok).toBe(false)
  })

  test('rejects a negative height', () => {
    const result = parseTransformParams({ height: '-5' })
    expect(result.ok).toBe(false)
  })

  test('accepts width / height at the 1-2500 boundaries', () => {
    const lo = parseTransformParams({ width: '1', height: '1' })
    expect(lo.ok).toBe(true)
    const hi = parseTransformParams({ width: '2500', height: '2500' })
    expect(hi.ok).toBe(true)
  })

  test.each(['webp', 'jpeg', 'png', 'origin'] as const)('parses format=%s', (format) => {
    const result = parseTransformParams({ format })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.params.format).toBe(format)
  })

  test('leaves format undefined when absent or empty', () => {
    const absent = parseTransformParams({ width: '200' })
    expect(absent.ok).toBe(true)
    if (absent.ok) expect(absent.params.format).toBeUndefined()

    const empty = parseTransformParams({ width: '200', format: '' })
    expect(empty.ok).toBe(true)
    if (empty.ok) expect(empty.params.format).toBeUndefined()
  })

  test('rejects an unsupported format value', () => {
    const result = parseTransformParams({ format: 'bmp' })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('bmp')
  })

  // AVIF cannot be encoded on `Bun.Image`'s `bun` backend, the one that runs on
  // Linux and therefore in the compiled binary and the deployment container. It
  // has to be REFUSED here rather than merely unproduced: a parser that
  // accepted it would hand the pipeline a request the host cannot serve.
  test('rejects avif, which was withdrawn from the surface', () => {
    const result = parseTransformParams({ format: 'avif' })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('avif')
  })

  test.each(['1', '50', '80', '100'])('parses quality=%s within 1-100', (quality) => {
    const result = parseTransformParams({ quality })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.params.quality).toBe(Number(quality))
  })

  test('leaves quality undefined when absent or empty', () => {
    const absent = parseTransformParams({ format: 'jpeg' })
    expect(absent.ok).toBe(true)
    if (absent.ok) expect(absent.params.quality).toBeUndefined()

    const empty = parseTransformParams({ format: 'jpeg', quality: '' })
    expect(empty.ok).toBe(true)
    if (empty.ok) expect(empty.params.quality).toBeUndefined()
  })

  test.each(['0', '101', '-5', 'abc', '50.5'])('rejects out-of-range quality=%s', (quality) => {
    const result = parseTransformParams({ quality })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('quality')
  })
})

describe('defaultTransformParams', () => {
  test('carries no resize / format and defaults fit to inside', () => {
    const params = defaultTransformParams()
    expect(params.width).toBeUndefined()
    expect(params.height).toBeUndefined()
    expect(params.format).toBeUndefined()
    expect(params.fit).toBe('inside')
  })
})

describe('hasTransformParams', () => {
  test('true when a transform param is present', () => {
    expect(hasTransformParams({ width: '200' })).toBe(true)
    // `crop` still counts as a transform param so the request reaches the
    // parser and is REFUSED, rather than bypassing it and being ignored.
    expect(hasTransformParams({ crop: 'entropy' })).toBe(true)
    expect(hasTransformParams({ fit: 'inside' })).toBe(true)
  })

  test('true when a format param is present', () => {
    expect(hasTransformParams({ format: 'webp' })).toBe(true)
  })

  test('true when a quality param is present', () => {
    expect(hasTransformParams({ quality: '50' })).toBe(true)
  })

  test('false when no transform param is present', () => {
    expect(hasTransformParams({})).toBe(false)
    expect(hasTransformParams({ width: '' })).toBe(false)
    expect(hasTransformParams({ format: '' })).toBe(false)
    expect(hasTransformParams({ quality: '' })).toBe(false)
    expect(hasTransformParams({ other: 'x' })).toBe(false)
  })
})

describe('downloadTransformParams', () => {
  test('leaves a raster image open to Accept negotiation', () => {
    expect(downloadTransformParams('a-photo.png')).toEqual(defaultTransformParams())
  })

  test('pins every other file to its stored format', () => {
    expect(downloadTransformParams('a-signature.svg').format).toBe('origin')
    expect(downloadTransformParams('a-report.pdf').format).toBe('origin')
    expect(downloadTransformParams('favicon.ico').format).toBe('origin')
  })
})
