/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FileTransformImageActionSchema } from './transform-image'

describe('FileTransformImageActionSchema', () => {
  const decode = Schema.decodeUnknownSync(FileTransformImageActionSchema)

  test('decodes valid minimal action', () => {
    const result = decode({
      name: 'resizeAvatar',
      type: 'file',
      operator: 'transformImage',
      props: {
        source: '{{steps.uploadPhoto.result.key}}',
      },
    })
    expect(result.operator).toBe('transformImage')
    expect(result.props.source).toBe('{{steps.uploadPhoto.result.key}}')
  })

  test('decodes with all optional props', () => {
    const result = decode({
      name: 'createThumbnail',
      type: 'file',
      operator: 'transformImage',
      props: {
        source: 'images/hero-banner.png',
        operation: 'resize',
        width: 800,
        height: 600,
        fit: 'inside',
        format: 'webp',
        quality: 85,
        destination: 'thumbnails/hero-banner-thumb.webp',
      },
    })
    expect(result.props.width).toBe(800)
    expect(result.props.height).toBe(600)
    expect(result.props.fit).toBe('inside')
    expect(result.props.format).toBe('webp')
    expect(result.props.quality).toBe(85)
    expect(result.props.destination).toBe('thumbnails/hero-banner-thumb.webp')
  })

  // AVIF is not offered: `Bun.Image`'s `bun` backend, which is what runs on
  // Linux and therefore in the compiled binary and the deployment container,
  // ships no AV1 encoder. These two tests are a matched pair — the rejection
  // alone would also be satisfied by a schema that rejected every format, so
  // the WebP case is its positive control.
  test('rejects avif as an output format', () => {
    // Both spellings — `format` is an alias of `outputFormat`, so refusing the
    // value in one and not the other would let it through.
    expect(() =>
      decode({
        name: 'convertToAvif',
        type: 'file',
        operator: 'transformImage',
        props: { source: 'photos/product.jpg', format: 'avif', quality: 60 },
      })
    ).toThrow()

    expect(() =>
      decode({
        name: 'convertToAvif',
        type: 'file',
        operator: 'transformImage',
        props: { source: 'photos/product.jpg', outputFormat: 'avif', quality: 60 },
      })
    ).toThrow()
  })

  test('accepts webp, the format that replaced avif', () => {
    const result = decode({
      name: 'convertToWebp',
      type: 'file',
      operator: 'transformImage',
      props: {
        source: 'photos/product.jpg',
        format: 'webp',
        quality: 60,
      },
    })
    expect(result.props.format).toBe('webp')
  })

  test('rejects missing required props', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'transformImage',
        props: {},
      })
    ).toThrow()
  })

  // ── No crop ────────────────────────────────────────────────────────────────
  //
  // The image pipeline has no crop primitive. `operation: 'crop'` is therefore
  // refused outright rather than accepted and quietly turned into a resize — an
  // author who asks for a crop must find out at validation, not by discovering
  // months of un-cropped output.

  test("rejects operation: 'crop', naming the two operations", () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'transformImage',
        props: { source: 'img.png', operation: 'crop' },
      })
    ).toThrow(/"resize" \| "convert"/)
  })

  test('accepts the two operations', () => {
    for (const operation of ['resize', 'convert'] as const) {
      const result = decode({
        name: 'ok',
        type: 'file',
        operator: 'transformImage',
        props: { source: 'img.png', operation },
      })
      expect(result.props.operation).toBe(operation)
    }
  })

  // ── `fit` offers what the pipeline can do ──────────────────────────────────
  //
  // `cover`, `contain` and `outside` all require cropping or padding the
  // output, which the pipeline cannot do. Accepting them and silently
  // stretching instead would corrupt every output produced by such a config.

  test.each(['cover', 'contain', 'outside', 'stretch'])(
    'rejects unsupported fit strategy %p',
    (fit) => {
      expect(() =>
        decode({
          name: 'bad',
          type: 'file',
          operator: 'transformImage',
          props: { source: 'img.png', width: 200, height: 200, fit },
        })
      ).toThrow(/"fill" \| "inside"/)
    }
  )

  test.each(['fill', 'inside'])('accepts supported fit strategy %p', (fit) => {
    const result = decode({
      name: 'ok',
      type: 'file',
      operator: 'transformImage',
      props: { source: 'img.png', width: 200, height: 200, fit },
    })
    expect(result.props.fit).toBe(fit as 'fill' | 'inside')
  })

  // ── `fit` is mandatory exactly where the request is ambiguous ──────────────

  test('rejects a two-dimension resize that does not say which fit it means', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'transformImage',
        props: { source: 'img.png', width: 200, height: 200 },
      })
    ).toThrow(/requires `fit`/)
  })

  test('accepts a single-dimension resize without a fit — it is unambiguous', () => {
    const widthOnly = decode({
      name: 'ok',
      type: 'file',
      operator: 'transformImage',
      props: { source: 'img.png', width: 200 },
    })
    expect(widthOnly.props.width).toBe(200)
    expect(widthOnly.props.fit).toBeUndefined()

    const heightOnly = decode({
      name: 'ok',
      type: 'file',
      operator: 'transformImage',
      props: { source: 'img.png', height: 150 },
    })
    expect(heightOnly.props.height).toBe(150)
    expect(heightOnly.props.fit).toBeUndefined()
  })

  test('rejects quality out of range', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'transformImage',
        props: { source: 'img.png', quality: 0 },
      })
    ).toThrow()

    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'transformImage',
        props: { source: 'img.png', quality: 101 },
      })
    ).toThrow()
  })

  test('rejects non-integer width', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'transformImage',
        props: { source: 'img.png', width: 100.5 },
      })
    ).toThrow()
  })

  test('rejects non-positive height', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'transformImage',
        props: { source: 'img.png', height: 0 },
      })
    ).toThrow()
  })
})
