/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { LAYOUT_MEMBER_KEYS, LAYOUT_SINGLE_KEYS } from '@/domain/models/app/app-file-layout'
import { CanaryFailure, runCanaries } from '../lib/drift/canaries'
import { FloorViolation } from '../lib/drift/floors'
import {
  canariesOf,
  editedFile,
  evaluateLayout,
  partId,
  readLayout,
  readTemplates,
  runTemplateFileLayout,
  THE_LAYOUT,
  type FileLayout,
  type Template,
} from './check-template-file-layout'

const template = (files: Readonly<Record<string, string>>): Template => ({
  slug: 'shop',
  files: new Map(Object.entries(files)),
})

const faults = (files: Readonly<Record<string, string>>, layout?: FileLayout): readonly string[] =>
  readLayout([template(files)], layout).misplaced.map(({ at, fault }) => `${at}: ${fault}`)

const IN_PLACE = {
  'app.yaml':
    'name: shop\nauth:\n  $ref: ./config/auth.yaml\ntables:\n  - $ref: ./config/tables/site_visits.yaml\n',
  'config/auth.yaml': 'strategies: [{ type: emailAndPassword }]\n',
  'config/tables/site_visits.yaml': 'name: site_visits\n',
}

const scratch: string[] = []
const onDisk = (files: Readonly<Record<string, string>>): string => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-template-layout-'))
  scratch.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}
afterAll(() => scratch.forEach((root) => rmSync(root, { recursive: true, force: true })))

describe('the layout it holds', () => {
  test('is the module, not a copy of it', () => {
    expect(THE_LAYOUT.memberKeys).toBe(LAYOUT_MEMBER_KEYS)
    expect(THE_LAYOUT.singleKeys).toBe(LAYOUT_SINGLE_KEYS)
  })

  test('grows with the module: a key that gains a file turns red where it has not moved', () => {
    const files = {
      ...IN_PLACE,
      'app.yaml': `${IN_PLACE['app.yaml']}crates:\n  - name: exports\nclock:\n  zone: utc\n`,
    }
    expect(faults(files)).toEqual([])
    const grown: FileLayout = {
      ...THE_LAYOUT,
      memberKeys: [...THE_LAYOUT.memberKeys, 'crates'],
      singleKeys: [...THE_LAYOUT.singleKeys, 'clock'],
    }
    expect(faults(files, grown)).toEqual([
      'app.yaml: `exports` of `crates` belongs in config/crates/exports.yaml',
      'app.yaml: `clock` belongs in config/clock.yaml',
    ])
    // The canaries grow too, so the reader is proved on the new keys.
    expect(canariesOf(grown).length).toBe(canariesOf(THE_LAYOUT).length + 3)
  })
})

describe('readLayout', () => {
  test('is silent on a template in the layout, and counts what it saw', () => {
    expect(readLayout([template(IN_PLACE)])).toEqual({
      roots: 1,
      parts: 2,
      installed: 0,
      misplaced: [],
    })
  })

  test('names the file and the place of a part that is somewhere else', () => {
    expect(
      faults({
        'app.yaml':
          'design:\n  colors: {}\npages:\n  - name: home\n  - $ref: ./config/pages/shop/cart.yaml\n  - $ref: ./config/pages/gone.yaml\ntables:\n  $ref: ./config/tables.yaml\n',
        'config/pages/shop/cart.yaml': 'name: cart\n',
        'config/tables.yaml': '- name: orders\n',
      })
    ).toEqual([
      'app.yaml: `design` belongs in config/design.yaml',
      'app.yaml: `home` of `pages` belongs in config/pages/home.yaml',
      'config/pages/shop/cart.yaml: `cart` of `pages` belongs in config/pages/cart.yaml',
      'app.yaml: `pages` names config/pages/gone.yaml, which is not there',
      'config/tables.yaml: the list of `tables` belongs in app.yaml, one line per file',
    ])
  })

  test('takes a numbered file only when another one stands at the name', () => {
    const beside = {
      'app.yaml':
        'tables:\n  - $ref: ./config/tables/Person.yaml\n  - $ref: ./config/tables/person-2.yaml\n',
      'config/tables/Person.yaml': 'name: Person\n',
      'config/tables/person-2.yaml': 'name: person\n',
    }
    expect(faults(beside)).toEqual([])
    expect(
      faults({
        'app.yaml': 'tables:\n  - $ref: ./config/tables/person-2.yaml\n',
        'config/tables/person-2.yaml': 'name: person\n',
      })
    ).toEqual([
      'config/tables/person-2.yaml: `person` of `tables` belongs in config/tables/person.yaml',
    ])
  })

  test('names a part that has no name by its id, and leaves a word where it is', () => {
    expect(faults({ 'app.yaml': 'tables:\n  - id: orders\nauth: true\n' })).toEqual([
      'app.yaml: `orders` of `tables` belongs in config/tables/orders.yaml',
    ])
  })

  test('sends back to the root file a key the layout gives no file', () => {
    expect(
      faults({ 'app.yaml': 'badge:\n  $ref: ./config/badge.yaml\n', 'config/badge.yaml': 'a: 1\n' })
    ).toEqual(['config/badge.yaml: `badge` belongs in app.yaml: the layout gives it no file'])
  })
})

const edited = (slug: string, path: string): string => `overlays/${slug}/tree/${path}`

describe('evaluateLayout', () => {
  const reading = readLayout([template({ 'app.yaml': 'pages:\n  - name: home\n' })])

  test('prints one line per part, naming the file to edit', () => {
    const outcome = evaluateLayout(reading, [], edited)
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(
      '  overlays/shop/tree/app.yaml: `home` of `pages` belongs in config/pages/home.yaml\n'
    )
  })

  test('lets a baselined part through, and says when it is in place', () => {
    const id = partId(reading.misplaced[0]!)
    expect(id).toBe('shop/app.yaml#pages/home')
    expect(evaluateLayout(reading, [id], edited).ok).toBe(true)
    const drained = evaluateLayout({ ...reading, misplaced: [] }, [id], edited)
    expect(drained.ok).toBe(true)
    expect(drained.report).toContain('--update-baseline')
  })
})

describe('a broken instrument', () => {
  test('throws when a canary stops being seen', () => {
    expect(() => runCanaries('probe', canariesOf(THE_LAYOUT), () => false)).toThrow(CanaryFailure)
    expect(() => runCanaries('probe', canariesOf(THE_LAYOUT), () => true)).toThrow(CanaryFailure)
  })

  test('throws when the layout names no key, or a catalogued template is not read', () => {
    const catalog = JSON.stringify(
      Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`t${String(index)}`, {}]))
    )
    const root = onDisk({
      'src/templates/catalog.json': catalog,
      'src/templates/t0/app.yaml': 'name: t0\n',
    })
    expect(() => runTemplateFileLayout({ root })).toThrow(/catalogued template\(s\) read/)
    expect(() =>
      runTemplateFileLayout({ root, layout: { ...THE_LAYOUT, singleKeys: [] } })
    ).toThrow(FloorViolation)
  })
})

describe('the disk', () => {
  const root = onDisk({
    'src/templates/shop/app.yaml': 'tables:\n  - $ref: ./config/tables/site-visits.yaml\n',
    'src/templates/shop/config/tables/site-visits.yaml': 'name: site_visits\n',
    'src/templates/shop/config/pages/home.yaml': 'name: home\n',
    'src/templates/plain/app.yaml': 'name: plain\n',
    'scripts/build/template-sources/overlays/shop/overlay.yaml': 'archetype: base\n',
    'scripts/build/template-sources/overlays/shop/tree/app.yaml': 'name: shop\n',
    'scripts/build/template-sources/archetypes/base/tree/config/pages/home.yaml': 'name: home\n',
  })

  test('a fault planted in a template turns it red', () => {
    const reading = readLayout(readTemplates(root))
    expect(reading.misplaced.map(partId)).toEqual(['shop/app.yaml#tables/site_visits'])
    expect(
      evaluateLayout(reading, [], (slug, path) => editedFile(slug, path, root)).report
    ).toContain(
      'scripts/build/template-sources/overlays/shop/tree/config/tables/site-visits.yaml: `site_visits` of `tables` belongs in config/tables/site_visits.yaml (named by app.yaml)'
    )
  })

  test('names the overlay, the archetype or the template itself', () => {
    expect(editedFile('shop', 'app.yaml', root)).toBe(
      'scripts/build/template-sources/overlays/shop/tree/app.yaml'
    )
    expect(editedFile('shop', 'config/pages/home.yaml', root)).toBe(
      'scripts/build/template-sources/archetypes/base/tree/config/pages/home.yaml'
    )
    expect(editedFile('plain', 'app.yaml', root)).toBe('src/templates/plain/app.yaml')
  })

  test('the shipped templates hold the layout', () => {
    expect(runTemplateFileLayout()).toMatchObject({ ok: true })
  })
})
