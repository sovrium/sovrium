/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { LICENSE_HEADER, inspectHeader, isLicensedPath, withLicenseHeader } from './license-header'

describe('isLicensedPath', () => {
  test('covers the trees bun run license walks', () => {
    expect(isLicensedPath('src/domain/a.ts')).toBe(true)
    expect(isLicensedPath('scripts/hooks/a.ts')).toBe(true)
    expect(isLicensedPath('specs/tables/a.spec.ts')).toBe(true)
    expect(isLicensedPath('src/presentation/x.tsx')).toBe(true)
  })

  test('skips generated files, other trees and other extensions', () => {
    expect(isLicensedPath('src/infrastructure/assets/x.generated.ts')).toBe(false)
    expect(isLicensedPath('docs/a.ts')).toBe(false)
    expect(isLicensedPath('scripts/a.md')).toBe(false)
  })
})

describe('withLicenseHeader', () => {
  test('adds a missing header, after a shebang', () => {
    expect(withLicenseHeader('export {}\n')).toBe(`${LICENSE_HEADER}export {}\n`)
    expect(withLicenseHeader('#!/usr/bin/env bun\nexport {}\n')).toBe(
      `#!/usr/bin/env bun\n${LICENSE_HEADER}export {}\n`
    )
  })

  test('leaves a current or a stale header alone', () => {
    expect(withLicenseHeader(`${LICENSE_HEADER}export {}\n`)).toBeUndefined()
    const stale = LICENSE_HEADER.replace(/\d{4}(-\d{4})?/, '2024')
    expect(withLicenseHeader(`${stale}export {}\n`)).toBeUndefined()
  })

  test('reads a header with no blank line after it as stale, never as missing', () => {
    const tight = `${LICENSE_HEADER.trimEnd()}\n/** What the module does. */\n`
    expect(inspectHeader(tight)).toEqual({
      state: 'stale',
      staleHeader: `${LICENSE_HEADER.trimEnd()}\n`,
    })
    expect(withLicenseHeader(tight)).toBeUndefined()
  })
})
