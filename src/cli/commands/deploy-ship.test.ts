/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { deployIdempotencyKey, intakeIdempotencyKey } from './deploy-intake'
import { promoteIdempotencyKey } from './deploy-promote'
import type { BundleManifest } from '@/application/use-cases/server/bundle-manifest'

const manifest = (overrides: Partial<BundleManifest> = {}): BundleManifest => ({
  format: 'sovrium-bundle',
  formatVersion: 1,
  engine: { minVersion: '0.32.0' },
  app: { name: '@atelier/crm', slug: 'atelier-crm' },
  configHash: 'a'.repeat(64),
  createdAt: '2026-10-08T09:15:00.000Z',
  entries: [{ path: 'project/app.json', sha256: 'a'.repeat(64), size: 120 }],
  ...overrides,
})

describe('deployIdempotencyKey', () => {
  test('is a lowercase hex sha256', () => {
    expect(deployIdempotencyKey('atelier-crm', manifest())).toMatch(/^[0-9a-f]{64}$/)
  })

  test('ignores when the bundle was written', () => {
    expect(deployIdempotencyKey('atelier-crm', manifest())).toBe(
      deployIdempotencyKey('atelier-crm', manifest({ createdAt: '2026-10-09T18:00:00.000Z' }))
    )
  })

  test('changes with the target app', () => {
    expect(deployIdempotencyKey('atelier-crm', manifest())).not.toBe(
      deployIdempotencyKey('atelier-crm-staging', manifest())
    )
  })

  test('changes with any entry', () => {
    const changed = manifest({
      entries: [{ path: 'project/app.json', sha256: 'b'.repeat(64), size: 120 }],
    })
    expect(deployIdempotencyKey('atelier-crm', manifest())).not.toBe(
      deployIdempotencyKey('atelier-crm', changed)
    )
  })
})

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

describe('intakeIdempotencyKey', () => {
  const { createdAt: _createdAt, ...content } = manifest()

  test("keeps a deploy's key unchanged", () => {
    expect(intakeIdempotencyKey('deploy', 'atelier-crm', manifest())).toBe(
      deployIdempotencyKey('atelier-crm', manifest())
    )
  })

  test('mixes the kind into a preview key, so a preview and a deploy of one bundle differ', () => {
    const preview = intakeIdempotencyKey('preview', 'atelier-crm', manifest())
    expect(preview).toBe(sha256(`atelier-crm\npreview\n${JSON.stringify(content)}`))
    expect(preview).not.toBe(deployIdempotencyKey('atelier-crm', manifest()))
  })

  test('ignores when a previewed bundle was written', () => {
    expect(intakeIdempotencyKey('preview', 'atelier-crm', manifest())).toBe(
      intakeIdempotencyKey(
        'preview',
        'atelier-crm',
        manifest({ createdAt: '2026-10-09T18:00:00.000Z' })
      )
    )
  })
})

describe('promoteIdempotencyKey', () => {
  test('is sha256 of the app, promote and the preview id', () => {
    expect(promoteIdempotencyKey('atelier-crm', '57')).toBe(sha256('atelier-crm\npromote\n57'))
    expect(promoteIdempotencyKey('atelier-crm', '57')).not.toBe(
      promoteIdempotencyKey('atelier-crm', '58')
    )
  })
})

describe('intakeIdempotencyKey for a branch preview', () => {
  test('hashes the app, preview, the branch and the manifest without its createdAt', () => {
    const { createdAt: _createdAt, ...content } = manifest()
    expect(
      intakeIdempotencyKey('preview', 'atelier-crm', manifest(), {
        name: 'feature/invoice-pdf',
        seed: false,
      })
    ).toBe(
      createHash('sha256')
        .update(`atelier-crm\npreview\nfeature/invoice-pdf\n${JSON.stringify(content)}`)
        .digest('hex')
    )
  })

  test('differs per branch, and from the plain preview of the same bundle', () => {
    const plain = intakeIdempotencyKey('preview', 'atelier-crm', manifest())
    const one = intakeIdempotencyKey('preview', 'atelier-crm', manifest(), {
      name: 'feature/a',
      seed: false,
    })
    const other = intakeIdempotencyKey('preview', 'atelier-crm', manifest(), {
      name: 'feature/b',
      seed: false,
    })
    expect(new Set([plain, one, other]).size).toBe(3)
  })

  test('a seeded request carries seed after the branch, so it never replays an unseeded one', () => {
    const { createdAt: _createdAt, ...content } = manifest()
    const seeded = intakeIdempotencyKey('preview', 'atelier-crm', manifest(), {
      name: 'feature/a',
      seed: true,
    })
    expect(seeded).toBe(
      createHash('sha256')
        .update(`atelier-crm\npreview\nfeature/a\nseed\n${JSON.stringify(content)}`)
        .digest('hex')
    )
    expect(seeded).not.toBe(
      intakeIdempotencyKey('preview', 'atelier-crm', manifest(), { name: 'feature/a', seed: false })
    )
  })
})
