/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { buildDesignSystem } from '@/domain/models/app/design/design-system-service'
import { exportProviderAdapters, PROVIDER_ADAPTER_NAMES } from './provider-adapters-export'

const config = (primary: string) => ({
  name: 'harbour-ops',
  design: {
    colors: { primary, background: '#ffffff', signal: '#d97706' },
    darkColors: { primary: '#93c5fd', background: '#0a0a0a' },
    radius: { md: '0.625rem' },
  },
})

const exportFor = (primary: string) => {
  const app = Schema.decodeSync(AppSchema)(config(primary))
  return exportProviderAdapters({
    appName: app.name,
    light: buildDesignSystem(app, 'light'),
    dark: buildDesignSystem(app, 'dark'),
    components: [],
  })
}

describe('exportProviderAdapters', () => {
  test('every file sits under the directory of one of the five adapters, in manifest order', () => {
    const files = exportFor('#1d4ed8')
    const adapters = files.map((file) => /^adapters\/([^/]+)\//.exec(file.path)?.[1])
    expect([...new Set(adapters)]).toEqual([...PROVIDER_ADAPTER_NAMES])
  })

  test('the adapters are the five design tools, in the order the manifest lists them', () => {
    expect([...PROVIDER_ADAPTER_NAMES]).toEqual([
      'claude-design',
      'design-md',
      'figma',
      'style-dictionary',
      'tokens-studio',
    ])
  })

  test('the design-md adapter is a DESIGN.md and its sidecar, and no surface brief', () => {
    const paths = exportFor('#1d4ed8')
      .map((file) => file.path)
      .filter((path) => path.startsWith('adapters/design-md/'))
    expect(paths).toEqual([
      'adapters/design-md/DESIGN.md',
      'adapters/design-md/.impeccable/design.json',
    ])
  })

  test('no two files share a path', () => {
    const paths = exportFor('#1d4ed8').map((file) => file.path)
    expect(new Set(paths).size).toBe(paths.length)
  })

  test('the same input gives the same bytes, file for file', () => {
    expect(exportFor('#1d4ed8')).toEqual(exportFor('#1d4ed8'))
  })

  test('a changed colour reaches every adapter that carries colours, and nothing keeps the old one', () => {
    const recoloured = exportFor('#0f766e')
    for (const path of [
      'adapters/claude-design/project/tokens.json',
      'adapters/design-md/DESIGN.md',
      'adapters/figma/light.tokens.json',
      'adapters/tokens-studio/tokens.json',
    ]) {
      const content = recoloured.find((file) => file.path === path)?.content ?? ''
      expect(content, path).toContain('#0f766e')
      expect(content, path).not.toContain('#1d4ed8')
    }
  })
})
