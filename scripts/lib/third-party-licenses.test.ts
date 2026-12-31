/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { REPO_ROOT } from './drift/walk'
import {
  classifyLicense,
  extractNotice,
  groupNotices,
  normalizeLicense,
  resolveNotice,
  splitNotice,
  walkProductionClosure,
  type ExtractedNotice,
} from './third-party-licenses'

/** Every scratch directory this file creates, removed once its tests finish. */
const scratchDirs: string[] = []
const trackScratch = (dir: string): string => {
  scratchDirs.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of scratchDirs) rmSync(dir, { recursive: true, force: true })
})

const MIT = (holder: string): string =>
  `MIT License\n\nCopyright (c) 2020 ${holder}\n\nPermission is hereby granted, free of charge.\n`

describe('splitNotice', () => {
  test('separates the copyright line from the body', () => {
    const { copyright, body } = splitNotice(MIT('Ada'))
    expect(copyright).toEqual(['Copyright (c) 2020 Ada'])
    expect(body).toBe('MIT License\n\nPermission is hereby granted, free of charge.')
  })

  test('keeps the Apache text’s own clauses in the body', () => {
    const apache =
      'Apache License\n   copyright notice that is included in or attached to the work\n   (c) You must retain, in the Source form\n   Copyright [yyyy] [name of copyright owner]\n'
    const { copyright, body } = splitNotice(apache)
    expect(copyright).toEqual([])
    expect(body).toContain('copyright notice that is included')
    expect(body).toContain('(c) You must retain')
  })
})

describe('extractNotice + groupNotices', () => {
  const dir = trackScratch(mkdtempSync(join(tmpdir(), 'sovrium-tpl-')))
  const mk = (name: string, text: string | undefined): string => {
    const d = join(dir, name)
    mkdirSync(d, { recursive: true })
    if (text !== undefined) writeFileSync(join(d, 'LICENSE'), text)
    return d
  }

  test('two MIT packages by different holders share one text and keep their own lines', () => {
    const a = extractNotice(mk('a', MIT('Ada'))) as ExtractedNotice
    const b = extractNotice(mk('b', MIT('Bob'))) as ExtractedNotice
    const grouped = groupNotices([
      { name: 'b', version: '1.0.0', declared: 'MIT', notice: b },
      { name: 'a', version: '1.0.0', declared: 'MIT', notice: a },
      { name: 'a', version: '1.0.0', declared: 'MIT', notice: a },
    ])
    expect(grouped.texts).toHaveLength(1)
    expect(grouped.components.map((c) => [c.name, c.copyright])).toEqual([
      ['a', ['Copyright (c) 2020 Ada']],
      ['b', ['Copyright (c) 2020 Bob']],
    ])
  })

  test('a package with no license file and no supplement resolves to nothing', () => {
    expect(resolveNotice('npm', 'nothing-here', mk('none', undefined), dir, [])).toBeUndefined()
  })

  test('a supplement with a holder replaces the canonical placeholder line', () => {
    writeFileSync(join(dir, 'spdx-mit.txt'), MIT('<year> <copyright holders>'))
    const found = resolveNotice('npm', 'bare', mk('bare', undefined), dir, [
      {
        ecosystem: 'npm',
        packages: ['bare'],
        files: ['spdx-mit.txt'],
        source: 'x',
        holder: 'Carol',
      },
    ])
    expect(found?.origin).toBe('supplement')
    expect(found?.notice.copyright).toEqual(['Copyright (c) Carol'])
  })
})

describe('normalizeLicense', () => {
  test.each([
    ['MIT', 'MIT'],
    ['MIT License', 'MIT'],
    ['The MIT License', 'MIT'],
    ['mit', 'MIT'],
    ['Apache 2.0', 'Apache-2.0'],
    ['Apache License, Version 2.0', 'Apache-2.0'],
    ['MIT OR Apache', 'MIT OR Apache-2.0'],
    ['MIT and ISC', 'MIT AND ISC'],
    ['(MIT OR CC0-1.0)', 'MIT OR CC0-1.0'],
    ['MIT/Apache-2.0', 'MIT OR Apache-2.0'],
    ['Apache-2.0 / MIT', 'Apache-2.0 OR MIT'],
    ['(Apache-2.0 OR MIT) AND BSD-3-Clause', '(Apache-2.0 OR MIT) AND BSD-3-Clause'],
    ['Apache-2.0 WITH LLVM-exception OR MIT', 'Apache-2.0 WITH LLVM-exception OR MIT'],
    ['MIT OR Apache-2.0 OR LGPL-2.1-or-later', 'MIT OR Apache-2.0 OR LGPL-2.1-or-later'],
  ])('%p reads %p', (declared, spdx) => {
    expect(normalizeLicense(declared)).toBe(spdx)
  })

  test.each([
    // Could mean several licenses: never guessed.
    'BSD',
    'GPL',
    'Apache 1.1',
    'SEE LICENSE IN LICENSE.txt',
    'Copyright (c) 2020 Ada',
    // A `/` beside another operator leaves precedence in doubt.
    'MIT/Apache-2.0 AND ISC',
    // Not well formed.
    'MIT)',
    'MIT OR',
    'Apache-2.0 WITH',
    '',
  ])('%p is not normalised', (declared) => {
    expect(normalizeLicense(declared)).toBeUndefined()
  })

  test('an unnormalisable license is unknown, never permissive', () => {
    expect(classifyLicense('BSD')).toBe('unknown')
    expect(classifyLicense('MIT OR something-custom')).toBe('unknown')
  })

  test('parentheses group: an AND outside them still applies', () => {
    expect(classifyLicense('(MIT OR MPL-2.0) AND GPL-3.0-only')).toBe('attribution')
    expect(classifyLicense('MIT OR MPL-2.0 AND GPL-3.0-only')).toBe('permissive')
  })

  test('groupNotices carries the SPDX expression and the declared string', () => {
    const notice = splitNotice('Permission is hereby granted.')
    const grouped = groupNotices([
      {
        name: 'x',
        version: '1.0.0',
        declared: 'MIT OR Apache',
        notice: { files: ['LICENSE'], ...notice, bodyId: 'id' },
      },
    ])
    expect(grouped.components[0]).toMatchObject({
      spdx: 'MIT OR Apache-2.0',
      declared: 'MIT OR Apache',
    })
  })
})

describe('walkProductionClosure', () => {
  const root = trackScratch(mkdtempSync(join(tmpdir(), 'sovrium-closure-')))
  const pkg = (dir: string, manifest: Record<string, unknown>): void => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ version: '1.0.0', ...manifest }))
  }
  pkg(root, { name: 'app', dependencies: { lib: '1' } })
  pkg(join(root, 'node_modules', 'lib'), {
    name: 'lib',
    peerDependencies: { engine: '1', tool: '1', '@types/engine': '1', absent: '1' },
    peerDependenciesMeta: { tool: { optional: true } },
  })
  pkg(join(root, 'node_modules', 'engine'), { name: 'engine' })
  pkg(join(root, 'node_modules', 'tool'), { name: 'tool' })
  pkg(join(root, 'node_modules', '@types', 'engine'), { name: '@types/engine' })

  test('follows an installed required peer, never an optional or @types/ one', () => {
    const names = walkProductionClosure(root).map((p) => p.name)
    expect(names.toSorted()).toEqual(['engine', 'lib'])
  })
})

/**
 * `@peculiar/asn1-schema` keeps its registry of ASN.1 types in module state. A
 * type registered in one installed copy is unknown to another, so two copies of
 * the same major make a parse throw `Cannot get schema for '…' target` at run
 * time, with every install, typecheck and build green: it is what kept ES256
 * passkeys from signing in. Different majors may sit side by side, since the
 * seal code (3.x) and the passkey code (2.x) exchange no object.
 *
 * Red here: a dependency moved and the installer nested a second copy. The four
 * devDependencies that keep the 2.x packages together, and when to drop them,
 * are in `knip.config.ts` (`ignoreDependencies`).
 */
describe('the installed ASN.1 registries', () => {
  test('there is one copy of @peculiar/asn1-schema per major', () => {
    const copies = walkProductionClosure(REPO_ROOT)
      .filter((p) => p.name === '@peculiar/asn1-schema')
      .map((p) => ({ major: p.version.split('.')[0] ?? '?', dir: p.dir }))
    // The passkey package reaches one: an empty list would mean nothing was read.
    expect(copies.length).toBeGreaterThan(0)
    const byMajor = Object.groupBy(copies, (copy) => copy.major)
    const split = Object.values(byMajor).filter((group) => (group?.length ?? 0) > 1)
    expect(split).toEqual([])
  })
})
