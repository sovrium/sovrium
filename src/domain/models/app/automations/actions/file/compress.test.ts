/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FileCompressActionSchema } from './compress'

describe('FileCompressActionSchema', () => {
  const decode = Schema.decodeUnknownSync(FileCompressActionSchema)

  test('decodes valid minimal action', () => {
    const result = decode({
      name: 'archiveExports',
      type: 'file',
      operator: 'compress',
      props: {
        files: '{{steps.generateReports.result}}',
        filename: 'reports-archive.zip',
      },
    })
    expect(result.operator).toBe('compress')
    expect(result.props.files).toBe('{{steps.generateReports.result}}')
    expect(result.props.filename).toBe('reports-archive.zip')
  })

  test('decodes with destination', () => {
    const result = decode({
      name: 'backupFiles',
      type: 'file',
      operator: 'compress',
      props: {
        files: '{{steps.listAttachments.result}}',
        filename: 'backup-{{trigger.data.date}}.zip',
        destination: 'backups/{{trigger.data.date}}/archive.zip',
      },
    })
    expect(result.props.destination).toBe('backups/{{trigger.data.date}}/archive.zip')
  })

  test('accepts template variables in filename', () => {
    const result = decode({
      name: 'exportBundle',
      type: 'file',
      operator: 'compress',
      props: {
        files: '{{steps.collectFiles.result}}',
        filename: 'export-{{now}}.zip',
      },
    })
    expect(result.props.filename).toBe('export-{{now}}.zip')
  })

  test('rejects missing required props', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'compress',
        props: {},
      })
    ).toThrow()
  })

  test('rejects missing files prop', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'compress',
        props: { filename: 'archive.zip' },
      })
    ).toThrow()
  })

  test('accepts missing filename prop (filename is optional — runtime derives a default)', () => {
    // The schema makes `filename` optional; the handler is expected to fall back
    // to a derived default (e.g. `archive.zip`) when the operator omits it.
    const result = decode({
      name: 'noExplicitName',
      type: 'file',
      operator: 'compress',
      props: { files: '{{data}}' },
    })
    expect(result.props.filename).toBeUndefined()
  })

  test('rejects wrong operator', () => {
    expect(() =>
      decode({
        name: 'bad',
        type: 'file',
        operator: 'generatePdf',
        props: { files: '{{data}}', filename: 'f.zip' },
      })
    ).toThrow()
  })
})
