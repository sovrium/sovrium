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
  DocumentConvertSettings,
  DocumentGenerateDocxSettings,
  DocumentGenerateImageSettings,
  DocumentGeneratePdfSettings,
} from './settings'

const action = (operator: string, props: Readonly<Record<string, unknown>>) => ({
  name: `inline:document.${operator}`,
  type: 'document',
  operator,
  props,
})

const refusalOf = (result: Result.Result<unknown, { readonly error?: string }>): string =>
  Result.isFailure(result) ? (result.failure.error ?? '') : 'accepted'

const template = { inline: '<p>{{name}}</p>' }
const output = { filename: 'out.pdf' }

describe('document/* settings decoded where the action is dispatched', () => {
  test('an image size, a quality or a format outside the schema is refused, not ignored', () => {
    const decode = decodeDispatchedAction(DocumentGenerateImageSettings)
    expect(
      refusalOf(decode(action('generateImage', { template, width: -10, output })))
    ).toStartWith('document.generateImage refused: `width`')
    expect(
      refusalOf(decode(action('generateImage', { template, quality: 0, output })))
    ).toStartWith('document.generateImage refused: `quality`')
    expect(
      refusalOf(decode(action('generateImage', { template, format: 'gif', output })))
    ).toStartWith('document.generateImage refused: `format`')
  })

  test('a social card with a size of its own is refused, as the config is', () => {
    expect(
      refusalOf(
        decodeDispatchedAction(DocumentGenerateImageSettings)(
          action('generateImage', { template, preset: 'og', width: 800, output })
        )
      )
    ).toStartWith('document.generateImage refused')
  })

  test('a paper size or a margin the engine does not take is refused, not dropped', () => {
    const decode = decodeDispatchedAction(DocumentGeneratePdfSettings)
    expect(
      refusalOf(decode(action('generatePdf', { template, pageSize: 'B5', output })))
    ).toStartWith('document.generatePdf refused: `pageSize`')
    expect(
      refusalOf(decode(action('generatePdf', { template, margins: { top: '2 cm' }, output })))
    ).toStartWith('document.generatePdf refused: `margins.top`')
  })

  test('an input type convert does not read is refused rather than guessed', () => {
    expect(
      refusalOf(
        decodeDispatchedAction(DocumentConvertSettings)(
          action('convert', { input: 'a.rtf', inputType: 'rtf', output })
        )
      )
    ).toStartWith('document.convert refused: `inputType`')
  })

  test('a template that names no source is refused', () => {
    expect(
      refusalOf(
        decodeDispatchedAction(DocumentGenerateDocxSettings)(
          action('generateDocx', { template: { inline: 'x' }, output })
        )
      )
    ).toStartWith('document.generateDocx refused: `template')
  })

  test('values a loop fills keep running: a stored key, a locale, a record id, a step result', () => {
    const decoded = decodeDispatchedAction(DocumentGeneratePdfSettings)(
      action('generatePdf', {
        template: { key: 1042 },
        locale: null,
        output: { filename: 7, attachTo: { table: 'invoices', record: 12, field: 'pdf' } },
      })
    )
    expect(Result.isSuccess(decoded)).toBe(true)
    if (Result.isSuccess(decoded)) {
      expect(decoded.success.props.template).toEqual({ key: '1042' })
      expect(decoded.success.props.output.filename).toBe('7')
      expect(decoded.success.props.output.attachTo?.record).toBe('12')
    }
    expect(
      Result.isSuccess(
        decodeDispatchedAction(DocumentConvertSettings)(
          action('convert', { input: { key: 'tmp/a.docx', size: 10, filename: 'a.docx' }, output })
        )
      )
    ).toBe(true)
  })
})
