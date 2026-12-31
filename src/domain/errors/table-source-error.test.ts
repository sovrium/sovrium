/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  SOURCE_REFUSED_WRITE_MESSAGE,
  SOURCE_UNAVAILABLE_MESSAGE,
  sourceFailureKindOf,
  SourceRefusedStatement,
  SourceRefusedWrite,
  SourceTimedOut,
  SourceUnavailable,
} from './table-source-error'

describe('table source errors', () => {
  test('each failure is logged under its kind', () => {
    expect(sourceFailureKindOf(new SourceUnavailable({ connection: 'ops', kind: 'tls' }))).toBe(
      'tls'
    )
    expect(sourceFailureKindOf(new SourceTimedOut({ connection: 'ops' }))).toBe('timed out')
    expect(
      sourceFailureKindOf(new SourceRefusedStatement({ connection: 'ops', kind: 'over limit' }))
    ).toBe('over limit')
    expect(sourceFailureKindOf(new SourceRefusedWrite({ connection: 'ops' }))).toBe(
      'refused statement'
    )
  })

  test("the caller's messages name nothing of the database", () => {
    expect(SOURCE_UNAVAILABLE_MESSAGE).toBe("This table's source is unavailable.")
    expect(SOURCE_REFUSED_WRITE_MESSAGE).toBe('The source refused this change.')
  })
})
