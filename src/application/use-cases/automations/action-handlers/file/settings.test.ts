/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Result } from 'effect'
import { decodeDispatchedAction } from '../decoded-handler'
import { gatedFileList } from '../starter-file-list'
import {
  DocumentGenerateXlsxSettings,
  FileCompressSettings,
  FileDownloadSettings,
  FileGenerateCsvSettings,
  FileListSettings,
  FileParseCsvSettings,
  FileParseXlsxSettings,
  FileSignUrlSettings,
  FileTransformImageSettings,
  FileUploadSettings,
} from './settings'
import type { ActionOutcome } from '../shared'

const action = (type: string, operator: string, props: Readonly<Record<string, unknown>>) => ({
  name: `inline:${type}.${operator}`,
  type,
  operator,
  props,
})

const file = (operator: string, props: Readonly<Record<string, unknown>>) =>
  action('file', operator, props)

const refusalOf = (result: Result.Result<unknown, { readonly error?: string }>): string =>
  Result.isFailure(result) ? (result.failure.error ?? '') : 'accepted'

describe('file/* settings decoded where the action is dispatched', () => {
  test('a number given as text is refused, not parsed', () => {
    expect(
      refusalOf(
        decodeDispatchedAction(FileSignUrlSettings)(file('signUrl', { key: 'a', expiresIn: '60' }))
      )
    ).toStartWith('file.signUrl refused: `expiresIn`')
    expect(
      refusalOf(
        decodeDispatchedAction(FileListSettings)(file('list', { prefix: 'a/', limit: '5' }))
      )
    ).toStartWith('file.list refused: `limit`')
    expect(
      refusalOf(
        decodeDispatchedAction(FileParseXlsxSettings)(
          file('parseXlsx', { key: 'a', skipRows: '2' })
        )
      )
    ).toStartWith('file.parseXlsx refused: `skipRows`')
  })

  test('an image size or quality outside the schema is refused, not replaced', () => {
    const decode = decodeDispatchedAction(FileTransformImageSettings)
    expect(refusalOf(decode(file('transformImage', { key: 'a.png', width: 0 })))).toStartWith(
      'file.transformImage refused: `width`'
    )
    expect(refusalOf(decode(file('transformImage', { key: 'a.png', quality: 150 })))).toStartWith(
      'file.transformImage refused: `quality`'
    )
    expect(
      refusalOf(decode(file('transformImage', { key: 'a.png', operation: 'crop' })))
    ).toStartWith('file.transformImage refused: `operation`')
  })

  test('a delimiter the CSV codec does not take is refused, not passed through', () => {
    expect(
      refusalOf(
        decodeDispatchedAction(FileParseCsvSettings)(file('parseCsv', { key: 'a', delimiter: '#' }))
      )
    ).toStartWith('file.parseCsv refused: `delimiter`')
  })

  test('a step naming nothing to read is refused', () => {
    expect(refusalOf(decodeDispatchedAction(FileDownloadSettings)(file('download', {})))).toBe(
      'file.download refused: `key` — Required'
    )
    expect(
      refusalOf(decodeDispatchedAction(FileCompressSettings)(file('compress', {})))
    ).toStartWith('file.compress refused')
  })

  test('a workbook with both rows and sheets is refused, as the config is', () => {
    expect(
      refusalOf(
        decodeDispatchedAction(DocumentGenerateXlsxSettings)(
          action('document', 'generateXlsx', {
            data: [],
            sheets: [{ name: 'A', data: [] }],
            output: { filename: 'a.xlsx' },
          })
        )
      )
    ).toStartWith('document.generateXlsx refused')
  })

  test('values a loop fills keep running: a numeric key, a missing key, a list of rows', () => {
    const download = decodeDispatchedAction(FileDownloadSettings)(file('download', { key: 42 }))
    expect(Result.isSuccess(download) && download.success.props.key).toBe('42')
    const missing = decodeDispatchedAction(FileDownloadSettings)(
      file('download', { key: undefined })
    )
    expect(Result.isSuccess(missing) && missing.success.props.key).toBe('')
    expect(
      Result.isSuccess(
        decodeDispatchedAction(FileGenerateCsvSettings)(
          file('generateCsv', { data: [{ a: 1 }], filename: 'a.csv', destination: 7 })
        )
      )
    ).toBe(true)
    const rows = decodeDispatchedAction(DocumentGenerateXlsxSettings)(
      action('document', 'generateXlsx', {
        sheets: [{ name: 2026, data: [[1, 2]] }],
        output: { filename: 'a.xlsx' },
      })
    )
    expect(Result.isSuccess(rows) && rows.success.props.sheets?.[0]?.name).toBe('2026')
  })

  test('a sheet named by number is read by position, a header value filled with a number as text', () => {
    const sheet = decodeDispatchedAction(FileParseXlsxSettings)(
      file('parseXlsx', { key: 'a.xlsx', sheet: 1 })
    )
    expect(Result.isSuccess(sheet) && sheet.success.props.sheet).toBe(1)
    const upload = decodeDispatchedAction(FileUploadSettings)(
      file('upload', { source: 'https://x.test/a', headers: { 'X-Id': 7 } })
    )
    expect(Result.isSuccess(upload) && upload.success.props.headers?.['X-Id']).toBe('7')
  })
})

describe('file/list decoded on both of its roads', () => {
  test('a limit given as text is refused in a hand-started run too, before the store is read', async () => {
    const declared = gatedFileList(
      file('list', { prefix: 'handover/', limit: '5' }),
      { name: 'staff-desk', tables: [] },
      { name: 'list-handover', id: 'a-1', startedByHand: true }
    )
    // A refused list reads no port: nothing is provided, so a road that
    // reached the store or the starter's role would die here.
    // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- deliberate harness narrowing, see above
    const outcome = await Effect.runPromise(declared as Effect.Effect<ActionOutcome>)
    expect(outcome.status).toBe('failure')
    expect(outcome.status === 'failure' ? outcome.error : '').toStartWith(
      'file.list refused: `limit`'
    )
  })
})
