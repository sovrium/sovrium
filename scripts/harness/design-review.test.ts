/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the design-system review CLI surface.
 *
 * Scope: the pure functions (`parseArgs`, `resolveTargets`, and `detectInvocation` /
 * `appConfigFileOf` from `design-review-records.ts`). Everything else in
 * `review.ts` spawns a server, a browser, or the Impeccable CLI, and is covered by
 * running the command rather than by a unit test. Importing `review.ts` is safe
 * because `main()` sits behind an `import.meta.main` guard.
 */

import { describe, expect, test } from 'bun:test'
import { parseArgs, resolveTargets } from './design-review'
import { appConfigFileOf, APP_CONFIG_NAMES, detectInvocation } from './design-review-records'

describe('parseArgs — existing flags (unchanged)', () => {
  test('defaults to every fixture page, human output, advisory exit', () => {
    expect(parseArgs([])).toEqual({ page: 'all', urls: [], json: false, strict: false })
  })

  test('accepts --page in both spellings', () => {
    expect(parseArgs(['--page', 'foundations']).page).toBe('foundations')
    expect(parseArgs(['--page=ui-kit']).page).toBe('ui-kit')
    expect(parseArgs(['--page', 'all']).page).toBe('all')
  })

  test('rejects an unknown --page value', () => {
    expect(() => parseArgs(['--page', 'website'])).toThrow(/Invalid --page value: website/)
    expect(() => parseArgs(['--page'])).toThrow(/Invalid --page value: \(missing\)/)
  })

  test('accepts --json and --strict', () => {
    const options = parseArgs(['--json', '--strict'])
    expect(options.json).toBe(true)
    expect(options.strict).toBe(true)
  })

  test('ignores unrecognised arguments rather than failing', () => {
    expect(parseArgs(['--nope', 'stray']).page).toBe('all')
  })
})

describe('parseArgs — --url', () => {
  test('accepts a single URL in both spellings', () => {
    expect(parseArgs(['--url', 'http://localhost:5002/']).urls).toEqual(['http://localhost:5002/'])
    expect(parseArgs(['--url=http://localhost:5002/']).urls).toEqual(['http://localhost:5002/'])
  })

  test('is repeatable and preserves order', () => {
    const options = parseArgs([
      '--url',
      'http://localhost:5002/',
      '--url',
      'http://localhost:5002/en/docs',
      '--url=https://sovrium.com/pricing',
    ])
    expect(options.urls).toEqual([
      'http://localhost:5002/',
      'http://localhost:5002/en/docs',
      'https://sovrium.com/pricing',
    ])
  })

  test('does NOT split on commas — a comma is a legal URL character', () => {
    const url = 'http://localhost:5002/search?tags=a,b'
    expect(parseArgs(['--url', url]).urls).toEqual([url])
  })

  test('returns the value verbatim rather than a normalised URL', () => {
    // `new URL('http://localhost:5002').toString()` would append a slash; the report
    // must label exactly what the operator typed.
    expect(parseArgs(['--url', 'http://localhost:5002']).urls).toEqual(['http://localhost:5002'])
  })

  test('combines with --json and --strict', () => {
    const options = parseArgs(['--url', 'http://localhost:5002/', '--json', '--strict'])
    expect(options.urls).toEqual(['http://localhost:5002/'])
    expect(options.json).toBe(true)
    expect(options.strict).toBe(true)
  })

  test('rejects a missing value', () => {
    expect(() => parseArgs(['--url'])).toThrow(/Missing --url value/)
    expect(() => parseArgs(['--url', '--json'])).toThrow(/Missing --url value/)
    expect(() => parseArgs(['--url='])).toThrow(/Missing --url value/)
  })

  test('rejects a non-absolute URL', () => {
    expect(() => parseArgs(['--url', '/foundations'])).toThrow(/Invalid --url value: \/foundations/)
    expect(() => parseArgs(['--url', 'localhost:5002'])).toThrow(/Invalid --url value/)
  })

  test('rejects a non-http(s) scheme', () => {
    expect(() => parseArgs(['--url', 'file:///tmp/page.html'])).toThrow(
      /only http:\/\/ and https:\/\/ URLs can be scanned/
    )
  })
})

describe('parseArgs — --page / --url exclusivity', () => {
  test('errors when both are passed, in either order', () => {
    expect(() => parseArgs(['--page', 'ui-kit', '--url', 'http://localhost:5002/'])).toThrow(
      /--page and --url are mutually exclusive/
    )
    expect(() => parseArgs(['--url', 'http://localhost:5002/', '--page', 'ui-kit'])).toThrow(
      /--page and --url are mutually exclusive/
    )
  })

  test('errors even for an explicit --page all, which is otherwise the default', () => {
    expect(() => parseArgs(['--page=all', '--url=http://localhost:5002/'])).toThrow(
      /--page and --url are mutually exclusive/
    )
  })

  test('does not error when --page is merely defaulted', () => {
    expect(() => parseArgs(['--url', 'http://localhost:5002/'])).not.toThrow()
  })
})

describe('resolveTargets', () => {
  test('defaults to both fixtures, in declaration order', () => {
    expect(resolveTargets(parseArgs([]))).toEqual([
      {
        kind: 'fixture',
        target: {
          id: 'foundations',
          exportName: 'designSystemReferenceApp',
          route: '/foundations',
        },
      },
      {
        kind: 'fixture',
        target: { id: 'ui-kit', exportName: 'uiKitReferenceApp', route: '/ui-kit' },
      },
    ])
  })

  test('narrows to one fixture under --page', () => {
    const targets = resolveTargets(parseArgs(['--page', 'ui-kit']))
    expect(targets).toHaveLength(1)
    expect(targets[0]).toEqual({
      kind: 'fixture',
      target: { id: 'ui-kit', exportName: 'uiKitReferenceApp', route: '/ui-kit' },
    })
  })

  test('yields url targets — and no fixture target — under --url', () => {
    const targets = resolveTargets(parseArgs(['--url', 'http://localhost:5002/']))
    expect(targets).toEqual([{ kind: 'url', url: 'http://localhost:5002/' }])
    expect(targets.some((t) => t.kind === 'fixture')).toBe(false)
  })

  test('yields one target per repeated --url, in order', () => {
    const targets = resolveTargets(
      parseArgs(['--url', 'http://localhost:5002/', '--url', 'http://localhost:5004/'])
    )
    expect(targets).toEqual([
      { kind: 'url', url: 'http://localhost:5002/' },
      { kind: 'url', url: 'http://localhost:5004/' },
    ])
  })

  test('a duplicate --url is scanned twice rather than de-duplicated', () => {
    const targets = resolveTargets(
      parseArgs(['--url', 'http://localhost:5002/', '--url', 'http://localhost:5002/'])
    )
    expect(targets).toHaveLength(2)
  })
})

describe('parseArgs — --cookie', () => {
  test('accepts a cookie in both spellings alongside --url', () => {
    const url = 'http://localhost:5002/'
    expect(parseArgs(['--url', url, '--cookie', 'session=abc']).cookie).toBe('session=abc')
    expect(parseArgs(['--url', url, '--cookie=a=1; b=2']).cookie).toBe('a=1; b=2')
  })

  test('is absent unless given', () => {
    expect('cookie' in parseArgs(['--url', 'http://localhost:5002/'])).toBe(false)
  })

  test('refuses a missing value, and refuses fixture mode', () => {
    expect(() => parseArgs(['--url', 'http://localhost:5002/', '--cookie'])).toThrow(
      /Missing --cookie value/
    )
    expect(() => parseArgs(['--cookie', 'session=abc'])).toThrow(/--cookie applies to --url/)
  })
})

describe('parseArgs — --app', () => {
  const url = 'http://127.0.0.1:5002/'

  test('accepts an app in both spellings alongside --url', () => {
    expect(parseArgs(['--url', url, '--app', 'src/templates/webflow']).app).toBe(
      'src/templates/webflow'
    )
    expect(parseArgs(['--url', url, '--app=src/admin/app.ts']).app).toBe('src/admin/app.ts')
  })

  test('is absent unless given', () => {
    expect('app' in parseArgs(['--url', url])).toBe(false)
  })

  test('requires --url, and excludes --page', () => {
    expect(() => parseArgs(['--app', 'src/admin/app.ts'])).toThrow(/--app applies to --url/)
    expect(() => parseArgs(['--page', 'ui-kit', '--app', 'src/admin/app.ts'])).toThrow(
      /excludes --page/
    )
  })

  test('refuses a missing value', () => {
    expect(() => parseArgs(['--url', url, '--app'])).toThrow(/Missing --app value/)
    expect(() => parseArgs(['--url', url, '--app', '--json'])).toThrow(/Missing --app value/)
  })
})

describe('detectInvocation', () => {
  const url = 'http://127.0.0.1:40123/'

  test("a --url scan with --app runs in the directory holding that app's DESIGN.md", () => {
    expect(detectInvocation('url', '/tmp/sovrium-dsr-ds-x', url)).toEqual({
      args: ['detect', '--json', url],
      cwd: '/tmp/sovrium-dsr-ds-x',
    })
  })

  test('a --url scan without --app loads no design system, and keeps the project config', () => {
    const invocation = detectInvocation('url', undefined, url)
    expect(invocation).toEqual({ args: ['detect', '--json', '--no-design-system', url] })
    expect(invocation.args).not.toContain('--no-config')
  })

  test('a fixture scan keeps the repository root, whose DESIGN.md is the engine default', () => {
    expect(detectInvocation('fixture', undefined, url)).toEqual({ args: ['detect', '--json', url] })
  })
})

/** A stand-in filesystem: these files, these directories, nothing else. */
const tree = (files: readonly string[], dirs: readonly string[]) => ({
  isFile: (path: string) => files.includes(path),
  isDir: (path: string) => dirs.includes(path),
})

describe('appConfigFileOf', () => {
  test('a file is its own config', () => {
    expect(appConfigFileOf('a/app.yaml', tree(['a/app.yaml'], ['a']))).toBe('a/app.yaml')
  })

  test('a directory yields the first config name it holds', () => {
    expect(appConfigFileOf('t', tree(['t/app.yaml', 't/app.json'], ['t']))).toBe('t/app.yaml')
    expect(APP_CONFIG_NAMES[0]).toBe('app.ts')
  })

  test('nothing there, or a directory with no config, yields undefined', () => {
    expect(appConfigFileOf('missing', tree([], []))).toBeUndefined()
    expect(appConfigFileOf('t', tree(['t/readme.md'], ['t']))).toBeUndefined()
  })
})
