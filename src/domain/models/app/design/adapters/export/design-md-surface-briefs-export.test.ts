/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  inferSurfaceMode,
  renderSurfaceBriefs,
  surfaceSlugOf,
} from './design-md-surface-briefs-export'

describe('inferSurfaceMode', () => {
  test('reads the zone name first', () => {
    expect(inferSurfaceMode('product', ['/studio'])).toBe('Operate')
    expect(inferSurfaceMode('help-center', [])).toBe('Read')
    expect(inferSurfaceMode('lookbook', [])).toBe('Experience')
    expect(inferSurfaceMode('marketing', ['/app/*'])).toBe('Persuade')
  })

  test('falls back on any of the zone patterns', () => {
    expect(inferSurfaceMode('reference', ['/docs/*'])).toBe('Read')
    expect(inferSurfaceMode('inside', ['/studio', '/admin/*'])).toBe('Operate')
  })

  test('infers nothing when neither tells', () => {
    expect(inferSurfaceMode('atelier', ['/studio'])).toBeUndefined()
  })
})

describe('surfaceSlugOf', () => {
  test('lowercases and turns every run of other characters into one hyphen', () => {
    expect(surfaceSlugOf('config/pages/Dashboard.yaml')).toBe('config-pages-dashboard-yaml')
    expect(surfaceSlugOf('../app.json')).toBe('app-json')
  })
})

const ZONES = [
  { pattern: '/app/*', zone: 'product' },
  { pattern: '/triage', zone: 'product' },
  { pattern: '/studio', zone: 'atelier' },
  { pattern: 'everything else', zone: 'marketing' },
]

describe('renderSurfaceBriefs', () => {
  test('writes one brief per zone name, targeting its first page file', () => {
    const { briefs, skipped } = renderSurfaceBriefs({
      zones: ZONES,
      pages: [
        { name: 'dashboard', path: '/app/dashboard', file: 'pages/dashboard.yaml' },
        { name: 'triage', path: '/triage', file: 'pages/triage.yaml' },
        { name: 'studio', path: '/studio', file: 'pages/studio.yaml' },
        { name: 'home', path: '/', file: 'pages/home.yaml' },
      ],
    })
    expect(briefs.map((brief) => brief.path)).toEqual([
      '.impeccable/surfaces/pages-dashboard-yaml.md',
      '.impeccable/surfaces/pages-studio-yaml.md',
      '.impeccable/surfaces/pages-home-yaml.md',
    ])
    expect(briefs[0]?.content).toContain('related_targets: ["pages/triage.yaml"]')
    expect(briefs[0]?.content).toContain('\nMode: Operate\n')
    expect(briefs[1]?.content).toContain(
      'Mode: not inferred. Choose Operate, Read, Persuade or Experience.'
    )
    expect(skipped).toEqual([])
  })

  test('skips zones sharing a page file, and zones no page renders in', () => {
    const { briefs, skipped } = renderSurfaceBriefs({
      zones: ZONES,
      pages: [
        { name: 'dashboard', path: '/app/dashboard', file: 'app.json' },
        { name: 'home', path: '/', file: 'app.json' },
      ],
    })
    expect(briefs).toEqual([])
    expect(skipped).toEqual([
      { zone: 'product', reason: 'shared-file' },
      { zone: 'atelier', reason: 'no-page' },
      { zone: 'marketing', reason: 'shared-file' },
    ])
  })

  test('writes nothing for an app with no zone map', () => {
    expect(renderSurfaceBriefs({ zones: undefined, pages: [] })).toEqual({
      briefs: [],
      skipped: [],
    })
  })
})
