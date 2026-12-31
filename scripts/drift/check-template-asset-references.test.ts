/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  assetPaths,
  engineServer,
  evaluateTemplateAssets,
  findMissingAssets,
  manifestKey,
  manifestKeys,
  referenceRoot,
  stringValues,
  type AssetReference,
} from './check-template-asset-references'

const ref = (path: string, root: 'public' | 'app' = 'public'): AssetReference => ({
  template: 'tally',
  file: 'src/templates/tally/config/forms/waitlist.yaml',
  path,
  root,
})

describe('assetPaths', () => {
  test('reads bare paths, paths in url() and in prose, never a host or a route', () => {
    expect(assetPaths('/lumen-tour.mp4')).toEqual(['/lumen-tour.mp4'])
    expect(assetPaths('background: url(/hero.avif) no-repeat')).toEqual(['/hero.avif'])
    expect(assetPaths('See /brand-guidelines.pdf, then /share/a.png.')).toEqual([
      '/brand-guidelines.pdf',
      '/share/a.png',
    ])
    expect(assetPaths('https://cdn.example/x.png')).toEqual([])
    expect(assetPaths('//cdn.example/x.png')).toEqual([])
    expect(assetPaths('/blog/:slug')).toEqual([])
    expect(assetPaths('/forms/:name/qr.svg')).toEqual([])
  })
})

describe('stringValues + referenceRoot', () => {
  test('every string value with its key path; knowledge documents live at the app root', () => {
    const values = stringValues(
      Bun.YAML.parse('knowledge:\n  documents:\n    - { path: /knowledge/a.md, label: A }\n')
    )
    expect(values).toEqual([
      { key: '.knowledge.documents.0.path', value: '/knowledge/a.md' },
      { key: '.knowledge.documents.0.label', value: 'A' },
    ])
    expect(referenceRoot('.knowledge.documents.0.path')).toBe('app')
    expect(referenceRoot('.forms.0.video.src')).toBe('public')
    expect(manifestKey(ref('/knowledge/a.md', 'app'))).toBe('tally/knowledge/a.md')
    expect(manifestKey(ref('/a%20b.png'))).toBe('tally/public/a b.png')
  })
})

describe('findMissingAssets', () => {
  test('the defect: a video on disk that the manifest never embedded', () => {
    const findings = findMissingAssets([ref('/lumen-tour.mp4')], () => true, new Set())
    expect(findings.map((f) => f.missing)).toEqual([['manifest']])
  })

  test('a shipped file and an engine-served path are silent', () => {
    expect(
      findMissingAssets(
        [ref('/waitlist-card.png'), ref('/forms/waitlist/qr.svg'), ref('/llms-full.txt')],
        () => true,
        new Set(['tally/public/waitlist-card.png'])
      )
    ).toEqual([])
    expect(engineServer('/api/openapi.json')).toBeDefined()
    expect(engineServer('/lumen-tour.mp4')).toBeUndefined()
  })
})

describe('manifestKeys', () => {
  test('reads only the TEMPLATE_FILES block', () => {
    const source = [
      'export const MIGRATION_FILES = {',
      '  "0001/migration.sql": _a1,',
      '}',
      'export const TEMPLATE_FILES = {',
      '  "tally/app.yaml": _a2,',
      '  "tally/public/favicon.svg": _a3,',
      '}',
      'export const BRAND_MARK_FILES = {',
      '  "mark.svg": _a4,',
      '}',
    ].join('\n')
    expect([...manifestKeys(source)]).toEqual(['tally/app.yaml', 'tally/public/favicon.svg'])
  })
})

describe('evaluateTemplateAssets', () => {
  test('names the file, the path and what is missing', () => {
    const outcome = evaluateTemplateAssets(
      [{ ...ref('/lumen-tour.mp4'), missing: ['manifest'] }],
      1
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(
      'src/templates/tally/config/forms/waitlist.yaml: /lumen-tour.mp4 (public/ file missing from manifest)'
    )
    expect(evaluateTemplateAssets([], 59).ok).toBe(true)
  })
})
