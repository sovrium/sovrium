/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result } from 'effect'
import { decodeDispatchedAction } from '../decoded-handler'
import {
  PdfFillFormSettings,
  PdfFromImagesSettings,
  PdfMergeSettings,
  PdfPagesSettings,
  PdfSplitSettings,
  PdfStampSettings,
  PdfWatermarkSettings,
} from './settings'

const action = (operator: string, props: Readonly<Record<string, unknown>>) => ({
  name: `inline:pdf.${operator}`,
  type: 'pdf',
  operator,
  props,
})

const refusalOf = (result: Result.Result<unknown, { readonly error?: string }>): string =>
  Result.isFailure(result) ? (result.failure.error ?? '') : 'accepted'

const output = { filename: 'out.pdf' }

describe('pdf/* settings decoded where the action is dispatched', () => {
  test('an opacity, a margin or a width outside the schema is refused, not replaced by a default', () => {
    const decode = decodeDispatchedAction(PdfStampSettings)
    expect(
      refusalOf(decode(action('stamp', { file: 'a.pdf', text: 'x', opacity: 2, output })))
    ).toStartWith('pdf.stamp refused: `opacity`')
    expect(
      refusalOf(decode(action('stamp', { file: 'a.pdf', text: 'x', margin: -1, output })))
    ).toStartWith('pdf.stamp refused: `margin`')
    expect(
      refusalOf(decode(action('stamp', { file: 'a.pdf', image: 'logo.png', width: 0, output })))
    ).toStartWith('pdf.stamp refused: `width`')
  })

  test('a number given as text, or an anchor that does not exist, is refused', () => {
    const decode = decodeDispatchedAction(PdfWatermarkSettings)
    expect(
      refusalOf(decode(action('watermark', { file: 'a.pdf', text: 'x', fontSize: '12', output })))
    ).toStartWith('pdf.watermark refused: `fontSize`')
    expect(
      refusalOf(
        decode(action('watermark', { file: 'a.pdf', text: 'x', position: 'middle', output }))
      )
    ).toStartWith('pdf.watermark refused: `position`')
  })

  test('a stamp with two marks is refused, as the config is', () => {
    expect(
      refusalOf(
        decodeDispatchedAction(PdfStampSettings)(
          action('stamp', { file: 'a.pdf', text: 'x', image: 'b.png', output })
        )
      )
    ).toStartWith('pdf.stamp refused')
  })

  test('a negative margin around pictures, or a split every 0 pages, is refused', () => {
    expect(
      refusalOf(
        decodeDispatchedAction(PdfFromImagesSettings)(
          action('fromImages', { images: ['a.png'], margin: -5, output })
        )
      )
    ).toStartWith('pdf.fromImages refused: `margin`')
    expect(
      refusalOf(
        decodeDispatchedAction(PdfSplitSettings)(
          action('split', { file: 'a.pdf', every: 0, output })
        )
      )
    ).toStartWith('pdf.split refused: `every`')
  })

  test('flatten given as the text "true" is refused', () => {
    expect(
      refusalOf(
        decodeDispatchedAction(PdfFillFormSettings)(
          action('fillForm', { file: 'a.pdf', fields: {}, flatten: 'true', output })
        )
      )
    ).toStartWith('pdf.fillForm refused: `flatten`')
  })

  test('a step with no output is refused', () => {
    expect(
      refusalOf(decodeDispatchedAction(PdfMergeSettings)(action('merge', { inputs: ['a.pdf'] })))
    ).toStartWith('pdf.merge refused: `output` — Required')
  })

  test('values a loop fills keep running: a record id, a page number, a step result, an empty text', () => {
    const decoded = decodeDispatchedAction(PdfStampSettings)(
      action('stamp', {
        file: { key: 'tmp/a.pdf', filename: 'a.pdf', contentType: 'application/pdf', size: 3 },
        text: null,
        pages: 3,
        output: { filename: 'out.pdf', attachTo: { table: 'docs', record: 42, field: 'files' } },
      })
    )
    expect(Result.isSuccess(decoded)).toBe(true)
    if (Result.isSuccess(decoded)) {
      expect(decoded.success.props.text).toBe('')
      expect(decoded.success.props.pages).toBe('3')
      expect(decoded.success.props.output.attachTo?.record).toBe('42')
    }
  })

  test('a value the run does not hold reads as empty, as it always did, and an absent one is refused', () => {
    const decode = decodeDispatchedAction(PdfPagesSettings)
    const filled = decode(
      action('pages', {
        file: 'a.pdf',
        operation: 'extract',
        pages: undefined,
        output: { filename: undefined },
      })
    )
    expect(Result.isSuccess(filled)).toBe(true)
    if (Result.isSuccess(filled)) expect(filled.success.props.output.filename).toBe('')
    expect(
      refusalOf(decode(action('pages', { file: 'a.pdf', operation: 'extract', output: {} })))
    ).toStartWith('pdf.pages refused')
  })

  test('the pages of a page operation, a list of results and a fields map from a template', () => {
    const pages = decodeDispatchedAction(PdfPagesSettings)(
      action('pages', { file: 'a.pdf', operation: 'delete', pages: 2, output })
    )
    expect(Result.isSuccess(pages)).toBe(true)
    expect(
      Result.isSuccess(
        decodeDispatchedAction(PdfMergeSettings)(
          action('merge', { inputs: [{ key: 'tmp/a.pdf', size: 1 }], output })
        )
      )
    ).toBe(true)
    expect(
      Result.isSuccess(
        decodeDispatchedAction(PdfFillFormSettings)(
          action('fillForm', { file: 'a.pdf', fields: { age: 7, ok: null }, output })
        )
      )
    ).toBe(true)
  })

  test('a rotation by an angle other than 90, 180 or 270 is refused', () => {
    expect(
      refusalOf(
        decodeDispatchedAction(PdfPagesSettings)(
          action('pages', { file: 'a.pdf', operation: 'rotate', angle: 45, output })
        )
      )
    ).toStartWith('pdf.pages refused')
  })
})
