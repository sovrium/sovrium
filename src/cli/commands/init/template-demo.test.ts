/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { declaresDemo, demoNotice, isDemoFile } from './template-demo'
import type { TemplateManifest } from './template-manifest'

const BASE: TemplateManifest = {
  title: 'T',
  tagline: 't\n',
  intro: 'i\n',
  audience: 'a',
  glance: [],
  glanceClose: 'c\n',
  assistant: 'a\n',
  whatsInside: 'w\n',
  env: [],
}

describe('isDemoFile', () => {
  test('a template with no manifest or no demo block declares no demo file', () => {
    expect(isDemoFile(undefined, 'seed/users.yaml')).toBe(false)
    expect(isDemoFile(BASE, 'seed/users.yaml')).toBe(false)
    expect(declaresDemo(BASE)).toBe(false)
    expect(declaresDemo(undefined)).toBe(false)
  })

  test('demo.seed covers everything under seed/ and nothing else', () => {
    const manifest = { ...BASE, demo: { seed: true } }
    expect(declaresDemo(manifest)).toBe(true)
    expect(isDemoFile(manifest, 'seed/users.yaml')).toBe(true)
    expect(isDemoFile(manifest, 'seed/nested/deals.yaml')).toBe(true)
    expect(isDemoFile(manifest, 'seeds.yaml')).toBe(false)
    expect(isDemoFile(manifest, 'config/seed/x.yaml')).toBe(false)
    expect(isDemoFile(manifest, 'app.yaml')).toBe(false)
  })

  test('demo.seed false keeps seed/', () => {
    expect(isDemoFile({ ...BASE, demo: { seed: false } }, 'seed/users.yaml')).toBe(false)
  })

  test('demo.paths names an exact file or a folder, with or without a trailing slash', () => {
    const manifest = {
      ...BASE,
      demo: { seed: false, paths: ['config/pages/tour.yaml', 'public/demo/', 'public/media'] },
    }
    expect(isDemoFile(manifest, 'config/pages/tour.yaml')).toBe(true)
    expect(isDemoFile(manifest, 'config/pages/tour.yaml.bak')).toBe(false)
    expect(isDemoFile(manifest, 'public/demo/a.avif')).toBe(true)
    expect(isDemoFile(manifest, 'public/demos/a.avif')).toBe(false)
    expect(isDemoFile(manifest, 'public/media/x/y.avif')).toBe(true)
    expect(isDemoFile(manifest, 'public/favicon.svg')).toBe(false)
  })
})

describe('demoNotice', () => {
  test('names the template and the flag', () => {
    expect(demoNotice('hello-world')).toContain('hello-world')
    expect(demoNotice('hello-world')).toContain('--no-demo')
    expect(demoNotice('hello-world')).toMatch(/no demo/i)
  })
})
