/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { verifyBundle } from './bundle-verification'
import type { BundleManifest } from './bundle-manifest'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

const CONFIG = encode('{"name":"atelier-crm"}\n')
const ROBOTS = encode('User-agent: *\n')

const manifestFor = (files: ReadonlyMap<string, Uint8Array>): BundleManifest => ({
  format: 'sovrium-bundle',
  formatVersion: 1,
  engine: { minVersion: '0.32.0' },
  app: { name: 'atelier-crm', slug: 'atelier-crm' },
  configHash: sha(CONFIG),
  createdAt: '2026-10-08T09:15:00.000Z',
  entries: [...files].map(([path, bytes]) => ({ path, sha256: sha(bytes), size: bytes.length })),
})

const FILES = new Map([
  ['project/app.json', CONFIG],
  ['public/robots.txt', ROBOTS],
])

describe('verifyBundle', () => {
  test('an archive holding exactly the listed entries verifies', () => {
    expect(
      verifyBundle(manifestFor(FILES), new Map([...FILES, ['manifest.json', CONFIG]]))
    ).toEqual([])
  })

  test('a missing, resized or altered entry is reported by path', () => {
    const manifest = manifestFor(FILES)
    expect(verifyBundle(manifest, new Map([['project/app.json', CONFIG]]))).toEqual([
      'public/robots.txt is listed but missing',
    ])
    const resized = new Map([...FILES, ['public/robots.txt', encode('User-agent: *\nAllow: /\n')]])
    expect(verifyBundle(manifest, resized)[0]).toContain('public/robots.txt is ')
    const altered = new Map([...FILES, ['public/robots.txt', encode('User-agent: X\n')]])
    expect(verifyBundle(manifest, altered)).toEqual(['public/robots.txt does not match its sha256'])
  })

  test('a declared asset under project/ verifies like any other entry, and is checked like one', () => {
    const TEMPLATE = encode('<p>Hello {{trigger.data.name}}</p>\n')
    const withAsset = new Map([...FILES, ['project/templates/hello.html', TEMPLATE]])
    expect(verifyBundle(manifestFor(withAsset), withAsset)).toEqual([])
    const altered = new Map([...withAsset, ['project/templates/hello.html', encode('<p>Hi</p>\n')]])
    expect(verifyBundle(manifestFor(withAsset), altered)[0]).toContain(
      'project/templates/hello.html is '
    )
  })

  test('an entry the manifest does not list is reported', () => {
    const extra = new Map([...FILES, ['seed/clients.yaml', ROBOTS]])
    expect(verifyBundle(manifestFor(FILES), extra)).toEqual([
      'seed/clients.yaml is in the archive but not in the manifest',
    ])
  })

  test('a configHash that is not the config entry hash is reported', () => {
    const manifest = { ...manifestFor(FILES), configHash: sha(ROBOTS) }
    expect(verifyBundle(manifest, FILES)).toEqual([
      'configHash is not the sha256 of project/app.json',
    ])
  })
})
