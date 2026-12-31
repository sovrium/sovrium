/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { componentKitEntrySchema, componentKitManifestSchema } from './component-kit-manifest'

const button = {
  type: 'button',
  category: 'interactive',
  purpose: 'A clickable control that runs one action or follows one link.',
  slots: ['root'],
  variants: ['default', 'destructive', 'outline', 'secondary', 'ghost', 'link'],
  guidance: { usage: 'One primary per view.', do: ['Lead with the verb.'], dont: [] },
  renders: true,
  page: 'components/button.html',
}

const form = {
  type: 'form',
  category: 'data',
  purpose: 'Collects fields and submits them, or writes a record back to a table.',
  slots: ['root', 'field', 'submit'],
  variants: [],
  guidance: { do: [], dont: [] },
  renders: false,
  reason: 'Renders a live submit control; a static page may carry no write path.',
}

describe('componentKitEntrySchema', () => {
  test('accepts a drawn type naming its page', () => {
    expect(decodeSafe(componentKitEntrySchema)(button).success).toBe(true)
  })

  test('accepts a refused type carrying its own reason', () => {
    expect(decodeSafe(componentKitEntrySchema)(form).success).toBe(true)
  })

  test('refuses a drawn type with no page', () => {
    const { page: _page, ...pageless } = button
    expect(decodeSafe(componentKitEntrySchema)(pageless).success).toBe(false)
  })

  test('refuses a drawn type that also claims a reason', () => {
    expect(decodeSafe(componentKitEntrySchema)({ ...button, reason: 'Why not' }).success).toBe(
      false
    )
  })

  test('refuses a refused type that names a page, or gives an empty reason', () => {
    expect(
      decodeSafe(componentKitEntrySchema)({ ...form, page: 'components/form.html' }).success
    ).toBe(false)
    expect(decodeSafe(componentKitEntrySchema)({ ...form, reason: '' }).success).toBe(false)
  })

  test('refuses a page outside the kit directory', () => {
    for (const page of ['button.html', 'components/../manifest.json', 'https://cdn.test/b.html']) {
      expect(decodeSafe(componentKitEntrySchema)({ ...button, page }).success).toBe(false)
    }
  })
})

describe('componentKitManifestSchema', () => {
  test('accepts the gallery, the stylesheet and one entry per type', () => {
    expect(
      decodeSafe(componentKitManifestSchema)({
        index: 'components/index.html',
        stylesheet: 'components/kit.css',
        types: [button, form],
      }).success
    ).toBe(true)
  })

  test('refuses a stylesheet the bundle does not carry', () => {
    expect(
      decodeSafe(componentKitManifestSchema)({
        index: 'components/index.html',
        stylesheet: 'https://cdn.test/kit.css',
        types: [button],
      }).success
    ).toBe(false)
  })
})
