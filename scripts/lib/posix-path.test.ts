/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { win32 } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { fileImportSpecifier, posixRelative, toPosixPath } from './posix-path'

/**
 * The four manifest keys `relative(TEMPLATES_ROOT, abs)` returns on Windows for
 * the `api-only` template, spelled the way `path.win32` spells them.
 *
 * The generator writes `templates/${key}` — a hardcoded forward slash, then the
 * platform-separated key — which is why the corrupted specifiers below keep
 * their FIRST slash and lose every later one.
 */
const WINDOWS_TEMPLATE_KEYS = [
  'api-only\\.buildpacks',
  'api-only\\app.yaml',
  'api-only\\config\\auth.yaml',
  'api-only\\config\\tables\\projects.yaml',
] as const

/** What the bundler reports on Windows for an unnormalised path. */
const REPORTED_FAILURES = [
  '../../../templates/api-only.buildpacks',
  '../../../templates/api-onlyapp.yaml',
  '../../../templates/api-onlyconfigauth.yaml',
  '../../../templates/api-onlyconfig\tablesprojects.yaml',
] as const

describe('toPosixPath', () => {
  test('folds a win32 path to forward slashes on every platform', () => {
    expect(toPosixPath('api-only\\config\\tables\\projects.yaml')).toBe(
      'api-only/config/tables/projects.yaml'
    )
  })

  test('folds mixed separators and keeps a drive letter', () => {
    expect(toPosixPath('src\\presentation/render\\page.tsx')).toBe(
      'src/presentation/render/page.tsx'
    )
    expect(toPosixPath('C:\\a\\sovrium\\src\\docs\\index.md')).toBe(
      'C:/a/sovrium/src/docs/index.md'
    )
  })

  test('leaves an already-POSIX path untouched, so committed output cannot move', () => {
    expect(toPosixPath('api-only/config/tables/projects.yaml')).toBe(
      'api-only/config/tables/projects.yaml'
    )
    expect(toPosixPath('')).toBe('')
    expect(toPosixPath('app.yaml')).toBe('app.yaml')
  })

  test('no emitted path can carry a character a JS string literal would escape', () => {
    // `\a` and `\c` are identity escapes (the backslash vanishes); `\t` is a
    // TAB. Each key below starts a segment with one of the three, so a
    // surviving backslash corrupts the path INVISIBLY rather than obviously.
    for (const key of WINDOWS_TEMPLATE_KEYS) {
      const posix = toPosixPath(key)
      expect(posix).not.toInclude('\\')
      expect(posix).not.toInclude('\t')
      // The property that matters: the path survives a round-trip through a JS
      // string literal unchanged — the generator writes one, the bundler reads
      // it back, and today those two disagree.
      expect(JSON.parse(JSON.stringify(posix))).toBe(posix)
      // `eval` here reproduces the bundler's own read of an emitted literal.
      expect(eval(`'${posix}'`)).toBe(posix)
    }
  })
})

describe('posixRelative', () => {
  test('renders a walked path root-relative with forward slashes', () => {
    expect(
      posixRelative('/repo/templates', '/repo/templates/crm/config/tables/contacts.yaml')
    ).toBe('crm/config/tables/contacts.yaml')
  })

  test('folds a Windows-spelled segment below a POSIX root (the corpus-key shape)', () => {
    // docs-corpus, e2e-selection and the binary fingerprint key walked files
    // this way; a backslash surviving the key makes a lookup silently miss.
    expect(posixRelative('/repo', '/repo/src\\docs\\tables/index.md')).toBe(
      'src/docs/tables/index.md'
    )
    expect(posixRelative('/repo', '/repo/specs\\tables\\a.spec.ts')).toBe('specs/tables/a.spec.ts')
  })

  test('folds the separator `path.relative` returns ON Windows', () => {
    const windowsRelative = win32.relative(
      'C:\\repo\\templates',
      'C:\\repo\\templates\\api-only\\config\\tables\\projects.yaml'
    )
    expect(windowsRelative).toBe('api-only\\config\\tables\\projects.yaml')
    expect(toPosixPath(windowsRelative)).toBe('api-only/config/tables/projects.yaml')
  })
})

describe('fileImportSpecifier', () => {
  test('the exact specifier the Windows lane failed to resolve', () => {
    expect(
      fileImportSpecifier('../../..', `templates/${'api-only\\config\\tables\\projects.yaml'}`)
    ).toBe('../../../templates/api-only/config/tables/projects.yaml')
  })

  test('every one of the four reported failures is repaired', () => {
    expect(
      WINDOWS_TEMPLATE_KEYS.map((key) => fileImportSpecifier('../../..', `templates/${key}`))
    ).toEqual([
      '../../../templates/api-only/.buildpacks',
      '../../../templates/api-only/app.yaml',
      '../../../templates/api-only/config/auth.yaml',
      '../../../templates/api-only/config/tables/projects.yaml',
    ])
  })

  test('positive control: the un-normalised form IS the reported failure', () => {
    // Without the fold, evaluating the emitted literal reproduces the four
    // strings the Windows job printed — including the TAB in the fourth. This
    // is what makes the test above a repair rather than an assertion of taste.
    const asBundlerReadsThem = WINDOWS_TEMPLATE_KEYS.map(
      // `eval` reproduces the bundler's own read of an emitted literal.
      (key) => eval(`'../../../templates/${key}'`) as string
    )
    expect(asBundlerReadsThem).toEqual([...REPORTED_FAILURES])
    expect(REPORTED_FAILURES[3]).toInclude('\t')
  })

  test('joins several segments without doubling a slash', () => {
    expect(fileImportSpecifier('../../..', 'dist', 'island-chunks/data-table-a1b2c3.js')).toBe(
      '../../../dist/island-chunks/data-table-a1b2c3.js'
    )
    expect(fileImportSpecifier('../../..', 'dist/', '/client-bundle.js')).toBe(
      '../../../dist/client-bundle.js'
    )
    expect(fileImportSpecifier('../../..', 'dist', 'island-chunks\\data-table-a1b2c3.js')).toBe(
      '../../../dist/island-chunks/data-table-a1b2c3.js'
    )
  })

  test('is a no-op on POSIX input, so the committed manifests cannot move', () => {
    expect(
      fileImportSpecifier('../../..', 'drizzle/20260602205447_icy_northstar/migration.sql')
    ).toBe('../../../drizzle/20260602205447_icy_northstar/migration.sql')
    expect(fileImportSpecifier('../../../..', 'node_modules/typescript/lib/lib.es5.d.ts')).toBe(
      '../../../../node_modules/typescript/lib/lib.es5.d.ts'
    )
    expect(fileImportSpecifier('../../..', 'src/docs/get-started/install.docs.md')).toBe(
      '../../../src/docs/get-started/install.docs.md'
    )
  })

  test('refuses an absolute path rather than embedding the wrong file', () => {
    expect(() => fileImportSpecifier('/Users/me/repo', 'templates/app.yaml')).toThrow(
      /not relative/
    )
    expect(() => fileImportSpecifier('C:\\repo', 'templates\\app.yaml')).toThrow(/not relative/)
  })
})
