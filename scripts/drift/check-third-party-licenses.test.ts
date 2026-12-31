/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { DESKTOP_NOTICE_INPUTS, DESKTOP_NOTICES_PATH } from '../build/generate-desktop-notices'
import { THIRD_PARTY_NOTICES, type ThirdPartyNotice } from '../build/generate-embedded-licenses'
import { BUNDLE_EXCLUDED_PACKAGES } from '../lib/binary-excluded-packages'
import {
  DESKTOP_CARGO_LOCK,
  DESKTOP_CARGO_TOML,
  DESKTOP_PACKAGE_JSON,
} from '../lib/desktop-version'
import { REPO_ROOT } from '../lib/drift/walk'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  classifyLicense,
  walkProductionClosure,
  type ClosurePackage,
} from '../lib/third-party-licenses'
import { syncDesktopVersion } from '../release/sync-desktop-version'
import {
  assetFindings,
  desktopFindings,
  orphanPlatformPackages,
  runThirdPartyLicenses,
  uncoveredPackages,
} from './check-third-party-licenses'

const pkg = (
  name: string,
  license: string | undefined,
  hasNotice = false,
  platformSpecific = false
): ClosurePackage => ({
  name,
  version: '1.0.0',
  license,
  hasNotice,
  dir: '/nonexistent',
  platformSpecific,
})

describe('classifyLicense', () => {
  test.each([
    ['MIT', 'permissive'],
    ['MIT License', 'permissive'],
    ['(MIT OR CC0-1.0)', 'permissive'],
    ['MIT OR Apache', 'permissive'],
    ['MIT and ISC', 'permissive'],
    ['(MPL-2.0 OR Apache-2.0)', 'permissive'],
    ['MPL-2.0', 'attribution'],
    ['OFL-1.1', 'attribution'],
    ['PSF-2.0', 'attribution'],
    ['LGPL-3.0-or-later', 'attribution'],
    ['MIT AND MPL-2.0', 'attribution'],
    ['MIT/Apache-2.0', 'permissive'],
    ['Apache-2.0 WITH LLVM-exception OR MIT', 'permissive'],
    ['Unicode-3.0', 'permissive'],
    ['SEE LICENSE IN LICENSE', 'unknown'],
    [undefined, 'unknown'],
  ] as const)('%p is %p', (expression, expected) => {
    expect(classifyLicense(expression)).toBe(expected)
  })
})

describe('uncoveredPackages', () => {
  test('an MPL package without a row is reported', () => {
    expect(uncoveredPackages([pkg('some-mpl-lib', 'MPL-2.0')]).map((u) => u.pkg.name)).toEqual([
      'some-mpl-lib',
    ])
  })

  test('a covered package and its per-platform siblings pass', () => {
    expect(
      uncoveredPackages([
        pkg('lightningcss', 'MPL-2.0'),
        pkg('lightningcss-linux-x64-gnu', 'MPL-2.0'),
        pkg('@resvg/resvg-wasm', 'MPL-2.0'),
      ])
    ).toEqual([])
  })

  test('an Apache package with a NOTICE file needs a row', () => {
    expect(uncoveredPackages([pkg('noticed', 'Apache-2.0', true)])).toHaveLength(1)
  })

  test('removing a row makes its package uncovered — the rows are load-bearing', () => {
    const withoutResvg = THIRD_PARTY_NOTICES.filter(
      (n) => !(n.kind === 'package' && n.package === '@resvg/resvg-wasm')
    )
    expect(uncoveredPackages([pkg('@resvg/resvg-wasm', 'MPL-2.0')], withoutResvg)).toHaveLength(1)
  })
})

describe('orphanPlatformPackages', () => {
  test('a platform package with its family present passes; one without is reported', () => {
    const closure = [
      pkg('sqlite-vec', 'MIT'),
      pkg('sqlite-vec-linux-x64', 'MIT', false, true),
      pkg('lonely-darwin-arm64', 'MIT', false, true),
    ]
    expect(orphanPlatformPackages(closure).map((p) => p.name)).toEqual(['lonely-darwin-arm64'])
  })
})

const MODULE = 'src/infrastructure/assets/some-font.ts'
const importing = (license: string): string =>
  `// ${license}\nimport P from './fonts/some.woff2' with { type: 'file' }\nexport default P\n`
const row = (embeddedIn: readonly string[]): ThirdPartyNotice => ({
  kind: 'asset',
  file: 'OFL-1.1-some.txt',
  name: 'Some (font)',
  license: 'OFL-1.1',
  source: 'test',
  embeddedIn,
})

describe('assetFindings — embedded font files', () => {
  const roots: string[] = []
  afterEach(() => {
    roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true }))
  })
  const tree = (files: Readonly<Record<string, string>>): string => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-third-party-assets-'))
    roots.push(root)
    Object.entries(files).forEach(([path, text]) => {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    })
    return root
  }
  test('an imported, attributed font file passes', () => {
    const root = tree({
      [MODULE]: importing('licenses/OFL-1.1-some.txt'),
      'src/infrastructure/assets/fonts/some.woff2': '',
    })
    expect(assetFindings(root, [row([MODULE])])).toEqual([])
  })

  test('a font file no module imports is reported', () => {
    const root = tree({
      [MODULE]: importing('licenses/OFL-1.1-some.txt'),
      'src/infrastructure/assets/fonts/some.woff2': '',
      'src/infrastructure/assets/fonts/stray.ttf': '',
    })
    expect(assetFindings(root, [row([MODULE])])).toEqual([
      expect.stringContaining('fonts/stray.ttf is imported by no module'),
    ])
  })

  test('a module embedding a font file that no asset row lists is reported', () => {
    const root = tree({
      [MODULE]: importing('licenses/OFL-1.1-some.txt'),
      'src/infrastructure/assets/fonts/some.woff2': '',
    })
    expect(assetFindings(root, [row([])])).toEqual([
      expect.stringContaining(`${MODULE} embeds a font file but names no licenses/ file`),
    ])
  })

  test('a listed module that does not name its license file is reported', () => {
    const root = tree({
      [MODULE]: importing('no license named here'),
      'src/infrastructure/assets/fonts/some.woff2': '',
    })
    expect(assetFindings(root, [row([MODULE])])).toEqual([
      `[asset] ${MODULE} does not name licenses/OFL-1.1-some.txt`,
      expect.stringContaining(`${MODULE} embeds a font file`),
    ])
  })
})

describe('the real tree', () => {
  test('the SVG text font is attributed under the Geist row', () => {
    const geist = THIRD_PARTY_NOTICES.find(
      (n) => n.kind === 'asset' && n.file === 'OFL-1.1-geist.txt'
    )
    expect(geist?.kind === 'asset' ? geist.embeddedIn : []).toContain(
      'src/infrastructure/assets/geist-sans-woff2.ts'
    )
  })

  test('the closure walk leaves out the packages the binary never bundles', () => {
    const closure = walkProductionClosure(REPO_ROOT)
    for (const name of BUNDLE_EXCLUDED_PACKAGES) {
      // Installed, so leaving it out is the walk's doing, not an absent package.
      expect(existsSync(join(REPO_ROOT, 'node_modules', name, 'package.json'))).toBe(true)
      expect(closure.map((p) => p.name)).not.toContain(name)
      // Nor anything reached only through it.
      expect(closure.filter((p) => p.dir.includes(`/node_modules/${name}/`))).toEqual([])
    }
  })

  test('the closure walk reaches the known MPL dependency', () => {
    const names = walkProductionClosure(REPO_ROOT).map((p) => p.name)
    expect(names).toContain('@resvg/resvg-wasm')
    expect(names).toContain('lightningcss')
  })

  test(
    'passes on the committed tree',
    () => {
      const outcome = runThirdPartyLicenses()
      expect(outcome.report).toContain('passed')
      expect(outcome.ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})

const stale = (root: string): readonly string[] =>
  desktopFindings(root).filter((finding) => finding.includes('is stale'))

const edit = (root: string, path: string, change: (content: string) => string): void => {
  const full = join(root, path)
  const before = readFileSync(full, 'utf8')
  const after = change(before)
  expect(after).not.toBe(before)
  writeFileSync(full, after)
}

describe('desktop notices freshness', () => {
  const roots: string[] = []
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })

  /** A scratch root holding the committed notices file and every input it hashes. */
  const fixture = (): string => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-desktop-notices-'))
    roots.push(root)
    for (const path of [...DESKTOP_NOTICE_INPUTS, DESKTOP_CARGO_TOML, DESKTOP_NOTICES_PATH]) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      cpSync(join(REPO_ROOT, path), join(root, path))
    }
    return root
  }

  test('the committed notices are current against the committed inputs', () => {
    expect(desktopFindings(fixture())).toEqual([])
  })

  test('a release version bump of both manifests keeps the notices current', () => {
    const root = fixture()
    expect(syncDesktopVersion('987.65.4', root)).toEqual([
      DESKTOP_PACKAGE_JSON,
      DESKTOP_CARGO_TOML,
      DESKTOP_CARGO_LOCK,
    ])
    expect(desktopFindings(root)).toEqual([])
  })

  test('a crate change in Cargo.lock still flags, even alongside a version bump', () => {
    const root = fixture()
    syncDesktopVersion('987.65.4', root)
    edit(root, DESKTOP_CARGO_LOCK, (content) =>
      content.replace(/(\[\[package\]\]\nname = "serde"\nversion = ")[^"]*/, '$1999.0.0')
    )
    expect(stale(root)).toEqual([expect.stringContaining(`${DESKTOP_CARGO_LOCK} changed`)])
  })

  test('a front-end dependency change in package.json still flags', () => {
    const root = fixture()
    syncDesktopVersion('987.65.4', root)
    edit(root, DESKTOP_PACKAGE_JSON, (content) =>
      content.replace('"dependencies": {', '"dependencies": {\n    "left-pad": "1.3.0",')
    )
    expect(stale(root)).toEqual([expect.stringContaining(`${DESKTOP_PACKAGE_JSON} changed`)])
  })

  test('a manifest the version rewrite cannot anchor in does not throw, and reads stale', () => {
    const root = fixture()
    edit(root, DESKTOP_PACKAGE_JSON, (content) =>
      content.replace(/"version"/, '"version": "1.0.0",\n  "version"')
    )
    expect(stale(root)).toEqual([expect.stringContaining(`${DESKTOP_PACKAGE_JSON} changed`)])
  })
})
