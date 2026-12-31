/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataTableColumnsFromSchema, DataTableFormColumnsSchema } from './columns-from'

describe('DataTableColumnsFromSchema', () => {
  const decode = Schema.decodeUnknownSync(DataTableColumnsFromSchema)

  test('accepts the bound-table source', () => {
    expect(decode('table')).toBe('table')
  })

  test('accepts a form named literally', () => {
    expect(decode({ form: 'contact' })).toEqual({ form: 'contact' })
  })

  test('accepts a form taken from the URL', () => {
    expect(decode({ form: '$param.form' })).toEqual({ form: '$param.form' })
  })

  test('rejects the bare string form — the form must be named', () => {
    expect(() => decode('form')).toThrow()
  })

  test('rejects an empty form name', () => {
    expect(() => decode({ form: '' })).toThrow()
  })

  test('rejects an unknown source', () => {
    expect(() => decode('view')).toThrow()
  })
})

describe('DataTableFormColumnsSchema', () => {
  test('requires the form key', () => {
    expect(() => Schema.decodeUnknownSync(DataTableFormColumnsSchema)({})).toThrow()
  })
})
