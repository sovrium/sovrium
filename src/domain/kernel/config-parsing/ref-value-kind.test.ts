/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isFileRefValue } from './ref-value-kind'

describe('isFileRefValue', () => {
  test.each([
    './config/auth.yaml',
    '../outside/pages.yaml',
    './_shell.yaml',
    '_site-footer.yaml',
    'footer.yaml',
    'config/tables.yaml',
    './partials/header',
    'partials\\header.yaml',
    'hero.json',
    'https://example.com/pages.yaml',
  ])('reads %p as a file reference', (value) => {
    expect(isFileRefValue(value)).toBe(true)
  })

  test.each(['plan-card', 'trust-strip', 'plan-crad', 'hero', 'a1', 'notify-admin'])(
    'reads %p as a template name',
    (value) => {
      expect(isFileRefValue(value)).toBe(false)
    }
  )

  test('reads a scheme URL with no path or dot as a file reference', () => {
    expect(isFileRefValue('file://x')).toBe(true)
  })

  // The project jail only sees what this function calls a file. A traversal- or
  // home-shaped value must stay a file so the resolver hands it to the jail
  // like any other path.
  test.each(['..', '.', '.hidden', '~/x', '..\\outside', 'C:\\outside.yaml'])(
    'keeps %p a file reference, so the project jail still judges it',
    (value) => {
      expect(isFileRefValue(value)).toBe(true)
    }
  )

  // A value with no separator and no dot is a bare name: it is never joined to
  // a directory, so it cannot reach the filesystem at all — and the schema's
  // kebab-case name grammar refuses it before the placement check can echo it.
  test.each(['C:foo', '~', 'Auth'])('reads %p as a bare name, never read from disk', (value) => {
    expect(isFileRefValue(value)).toBe(false)
  })
})
