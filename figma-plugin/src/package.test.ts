/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The plugin's ADR-022 A13 conditions, held where a test can hold them:
 *
 * - it never talks to a Sovrium instance or to anything at all: the manifest
 *   allows no domain, and no network primitive appears in its own source;
 * - it never changes a layer outside a build: the export and check modules
 *   reach no Figma write (the fake's mutation counter proves it at runtime,
 *   in `round-trip.test.ts` and `check-board.test.ts`; this is the static half);
 * - its typings pin is the fixture's.
 */

import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isUiMessage } from './messages'

const ROOT = join(import.meta.dir, '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const sources = readdirSync(join(ROOT, 'src'))
  .filter((file) => /\.(ts|html)$/.test(file) && !file.endsWith('.test.ts'))
  .map((file) => [file, read(join('src', file))] as const)

describe('the plugin talks to nothing', () => {
  test('its manifest allows no network domain', () => {
    const manifest = JSON.parse(read('manifest.json')) as {
      networkAccess: { allowedDomains: readonly string[] }
      documentAccess: string
    }
    expect(manifest.networkAccess.allowedDomains).toEqual(['none'])
    expect(manifest.documentAccess).toBe('dynamic-page')
  })

  test('no network primitive appears in its own source', () => {
    const network =
      /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|navigator\.sendBeacon|https?:\/\//
    expect(sources.filter(([, text]) => network.test(text)).map(([file]) => file)).toEqual([])
  })
})

describe('the export and the check never change a layer', () => {
  test('neither module reaches a Figma write', () => {
    const write =
      /setPluginData|setBoundVariable|appendChild|\.resize\(|\.create[A-Z]\w*\(|\.group\(|selection\s*=|addComponentProperty/
    const readOnly = sources.filter(
      ([file]) => file === 'read-board.ts' || file === 'check-board.ts'
    )
    expect(readOnly.map(([file]) => file).toSorted()).toEqual(['check-board.ts', 'read-board.ts'])
    expect(readOnly.filter(([, text]) => write.test(text)).map(([file]) => file)).toEqual([])
  })
})

describe('the plugin ID', () => {
  test('is the one Figma assigned: plugin data is private to it, so changing it orphans every tag', () => {
    const manifest = JSON.parse(read('manifest.json')) as { id: string; name: string }
    expect(manifest.id).toBe('1694357084021040891')
    expect(manifest.name).toBe('Sovrium pages')
  })
})

describe('the typings pin', () => {
  test('is the version the plugin-API fixture holds', () => {
    const pkg = JSON.parse(read('../package.json')) as { devDependencies: Record<string, string> }
    const fixture = JSON.parse(
      read(
        '../scripts/baselines/design-system-adapters/figma-plugin/1.143.0/reference/package.json'
      )
    ) as { version: string }
    expect(pkg.devDependencies['@figma/plugin-typings']).toBe(fixture.version)
  })
})

describe('isUiMessage', () => {
  test('accepts the four UI messages and nothing else', () => {
    expect(isUiMessage({ type: 'import', fileName: 'home.figma.json', text: '{}' })).toBe(true)
    expect(isUiMessage({ type: 'export' })).toBe(true)
    expect(isUiMessage({ type: 'check' })).toBe(true)
    expect(isUiMessage({ type: 'select', layerIds: ['1:1'] })).toBe(true)
    expect(isUiMessage({ type: 'select', layerIds: [1] })).toBe(false)
    expect(isUiMessage({ type: 'snap' })).toBe(false)
    expect(isUiMessage(null)).toBe(false)
  })
})
