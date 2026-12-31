/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import {
  countByTopLevel,
  formatOffender,
  isArbitraryVariant,
  offendingTokens,
  parseRootArg,
  runTemplateArbitraryClasses,
  scanText,
  variantPart,
} from './check-template-arbitrary-classes'

const roots: string[] = []

/** A one-template tree with the given class list, the same shape the spec builds. */
const fixtureTree = (className: string, extra: Record<string, string> = {}): string => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-template-classes-unit-'))
  roots.push(root)
  mkdirSync(join(root, 'demo', 'config', 'pages'), { recursive: true })
  writeFileSync(
    join(root, 'demo', 'config', 'pages', 'home.yaml'),
    [
      'name: home',
      'path: /',
      'components:',
      '  - type: list',
      '    props:',
      `      className: '${className}'`,
      '',
    ].join('\n')
  )
  for (const [path, text] of Object.entries(extra)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

describe('variantPart', () => {
  test('a token with no top-level colon has no variant', () => {
    expect(variantPart('px-3')).toBe('')
    expect(variantPart('text-[13px]')).toBe('')
    expect(variantPart('bg-[url(https://example.com/a.png)]')).toBe('')
  })

  test('the variant is everything before the LAST top-level colon', () => {
    expect(variantPart('md:hover:px-3')).toBe('md:hover')
    expect(variantPart('[&_li]:px-3')).toBe('[&_li]')
    expect(variantPart('md:[&_[data-column=Won]]:w-24')).toBe('md:[&_[data-column=Won]]')
  })

  test('a colon inside brackets or parentheses is not a separator', () => {
    expect(variantPart('[&:hover]:underline')).toBe('[&:hover]')
    expect(variantPart('grid-cols-[minmax(0,1fr)_340px]')).toBe('')
  })
})

describe('isArbitraryVariant', () => {
  test.each([
    '[&_li]:px-3',
    '[&~div]:mt-2',
    'data-[state=open]:bg-muted',
    'aria-[current=page]:font-bold',
    'group-[.open]:block',
    'md:[&_[data-column=Won]]:w-24',
  ])('refuses %s', (token) => {
    expect(isArbitraryVariant(token)).toBe(true)
  })

  test.each([
    'text-[13px]',
    'text-[13.5px]',
    'grid-cols-[minmax(0,1fr)_340px]',
    'md:max-w-[653px]',
    'hover:bg-muted',
    'className:',
    '',
  ])('allows %s', (token) => {
    expect(isArbitraryVariant(token)).toBe(false)
  })
})

describe('offendingTokens and scanText', () => {
  test('split on whitespace, quotes and backticks, keep only the offenders', () => {
    expect(offendingTokens(`      className: 'rounded-lg border [&_li]:px-3'`)).toEqual([
      '[&_li]:px-3',
    ])
    expect(offendingTokens('const c = `p-2 [&_a]:underline`')).toEqual(['[&_a]:underline'])
    expect(offendingTokens('"md:max-w-[653px] text-[13px]"')).toEqual([])
  })

  test('report 1-based lines with the path they were given', () => {
    const offenders = scanText('t/a.yaml', 'name: x\nclassName: "[&_p]:m-0 p-2"\n')
    expect(offenders).toEqual([{ path: 't/a.yaml', line: 2, token: '[&_p]:m-0' }])
    expect(offenders.map(formatOffender)).toEqual(['t/a.yaml:2 [&_p]:m-0'])
  })

  test('count offenders per top-level directory', () => {
    const counts = countByTopLevel([
      { path: 'blog/a.yaml', line: 1, token: 'x' },
      { path: 'blog/b.yaml', line: 1, token: 'x' },
      { path: 'crm/a.yaml', line: 1, token: 'x' },
    ])
    expect([...counts]).toEqual([
      ['blog', 2],
      ['crm', 1],
    ])
  })
})

describe('runTemplateArbitraryClasses', () => {
  test('refuses a tree carrying an arbitrary variant, naming the file and line', () => {
    const outcome = runTemplateArbitraryClasses({
      root: fixtureTree('rounded-lg border [&_li]:px-3'),
    })
    expect(outcome.ok).toBe(false)
    expect(outcome.offenders.map(formatOffender)).toEqual([
      'demo/config/pages/home.yaml:6 [&_li]:px-3',
    ])
    expect(outcome.report).toContain('demo/config/pages/home.yaml:6 [&_li]:px-3')
    expect(outcome.report).toContain('bun run scripts/drift/check-template-arbitrary-classes.ts')
  })

  test('passes a tree carrying arbitrary values only', () => {
    const outcome = runTemplateArbitraryClasses({
      root: fixtureTree('grid-cols-[minmax(0,1fr)_340px] text-[13.5px] md:max-w-[653px]'),
    })
    expect(outcome.ok).toBe(true)
    expect(outcome.offenders).toEqual([])
    expect(outcome.report).toBe('')
  })

  test('report-only mode counts the offenders and still passes', () => {
    const outcome = runTemplateArbitraryClasses({
      root: fixtureTree('[&_li]:px-3'),
      enforce: false,
    })
    expect(outcome.ok).toBe(true)
    expect(outcome.offenders).toHaveLength(1)
  })

  test('reads .yml and .ts, skips node_modules, dot-directories and other extensions', () => {
    const root = fixtureTree('p-2', {
      'demo/app.ts': "export const c = '[&_a]:underline'\n",
      'demo/config/x.yml': 'className: "[&_b]:font-bold"\n',
      'demo/node_modules/pkg/index.ts': "'[&_c]:p-0'\n",
      'demo/.sovrium/cache.yaml': "'[&_d]:p-0'\n",
      'demo/README.md': '`[&_e]:p-0`\n',
    })
    const outcome = runTemplateArbitraryClasses({ root })
    expect(outcome.offenders.map(formatOffender)).toEqual([
      'demo/app.ts:1 [&_a]:underline',
      'demo/config/x.yml:1 [&_b]:font-bold',
    ])
  })

  test('an empty root is a broken instrument, not a clean tree', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-template-classes-empty-'))
    roots.push(root)
    expect(() => runTemplateArbitraryClasses({ root })).toThrow()
  })
})

describe('parseRootArg', () => {
  test('reads --root <dir>', () => {
    expect(parseRootArg(['--root', '/tmp/x'])).toBe('/tmp/x')
    expect(parseRootArg([])).toBeUndefined()
  })

  test('refuses --root without a directory', () => {
    expect(() => parseRootArg(['--root'])).toThrow()
    expect(() => parseRootArg(['--root', '--other'])).toThrow()
  })
})
