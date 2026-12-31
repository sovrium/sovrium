/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  productNamesSection,
  renderTemplateReadme,
  TEMPLATE_LICENSE_MIT,
  THIRD_PARTY_TRADEMARK_NOTICE,
} from './template-mirror'
import type { TemplateFacts } from './template-facts'
import type { TemplateManifest } from './template-manifest'

const MANIFEST: TemplateManifest = {
  title: 'Kestrel Demo',
  tagline: 'A demo for a small team.\n',
  intro: 'Intro.\n',
  audience: 'For a demo team.',
  glance: [],
  glanceClose: 'Close.\n',
  assistant: 'Assistant.\n',
  whatsInside: 'A board and a list.\n',
  readmeSections: [
    { heading: 'Call it', body: 'curl localhost:3000\n' },
    { heading: 'Connect a client', body: 'Point it at /mcp.\n' },
  ],
  whatToTry: 'Sign in as the admin.\n',
  env: [],
}

const FACTS: TemplateFacts = {
  slug: 'demo',
  appName: 'demo',
  rootKeys: ['name', 'auth'],
  envReads: [],
  hasSeed: true,
  hasSeedUsers: true,
  hasPublic: true,
  hasAuth: true,
  hasAgents: false,
  hasMcp: false,
  hasBuckets: false,
  usesSmtp: false,
  usesAi: false,
}

const headings = (text: string): readonly string[] =>
  text.split('\n').filter((line) => /^#{1,2} /.test(line))

describe('renderTemplateReadme', () => {
  test('follows the fixed outline, the manifest sections in their places', () => {
    const out = renderTemplateReadme(MANIFEST, FACTS, 'demo')
    expect(headings(out)).toEqual([
      '# Kestrel Demo',
      '## Use this template',
      "## What's inside",
      '## Call it',
      '## Connect a client',
      '## What to try',
      '## Run locally',
      '## Deploy',
      '## About this repository',
    ])
    expect(out).toContain('> A demo for a small team.\n')
    expect(out).toContain('Built with [Sovrium](https://sovrium.com)')
    expect(out).toContain('sovrium init my-demo --template demo')
  })

  test('drops "What to try" when the manifest has none', () => {
    const { whatToTry: _omitted, ...withoutTry } = MANIFEST
    expect(headings(renderTemplateReadme(withoutTry, FACTS, 'demo'))).not.toContain(
      '## What to try'
    )
  })

  test('runs locally from facts: the seed line and the admin sentence only when they apply', () => {
    const full = renderTemplateReadme(MANIFEST, FACTS, 'demo')
    expect(full).toContain('cp .env.example .env')
    expect(full).toContain('sovrium seed app.yaml')
    expect(full).toContain('AUTH_ADMIN_EMAIL')
    expect(full).toContain('sovrium start app.yaml --watch')
    const bare = renderTemplateReadme(
      MANIFEST,
      { ...FACTS, hasSeed: false, hasAuth: false },
      'demo'
    )
    expect(bare).not.toContain('sovrium seed')
    expect(bare).not.toContain('AUTH_ADMIN_EMAIL')
    expect(bare).not.toContain('The demo accounts are for trying the app')
    expect(bare).toContain('sovrium start app.yaml --watch')
  })

  test('deploys with sovrium deploy and names no hosting provider', () => {
    const out = renderTemplateReadme(MANIFEST, FACTS, 'demo')
    expect(out).toContain('sovrium login')
    expect(out).toContain('sovrium deploy')
    expect(out).toContain('The demo accounts are for trying the app')
    expect(out.toLowerCase()).not.toContain('scalingo')
  })

  test('a template that takes in the data of a tool carries the non-affiliation notice after its migrate section', () => {
    const named = renderTemplateReadme(
      { ...MANIFEST, migrate: { tool: 'Acme', steps: ['Export a token'] } },
      FACTS,
      'demo'
    )
    const outline = headings(named)
    expect(outline.indexOf('## Product names')).toBe(outline.indexOf('## Coming from Acme') + 1)
    expect(named).toContain(THIRD_PARTY_TRADEMARK_NOTICE)
    expect(headings(renderTemplateReadme(MANIFEST, FACTS, 'demo'))).not.toContain(
      '## Product names'
    )
  })

  test('a template that takes in several tools has one section per tool, then the notice once', () => {
    const migrate = [
      { tool: 'Acme', steps: ['Export a token'] },
      { tool: 'Bolt', steps: ['Save the file'] },
    ]
    const out = renderTemplateReadme({ ...MANIFEST, migrate }, FACTS, 'demo')
    const outline = headings(out)
    const first = outline.indexOf('## Coming from Acme')
    expect(outline.slice(first, first + 3)).toEqual([
      '## Coming from Acme',
      '## Coming from Bolt',
      '## Product names',
    ])
    expect(out.split(THIRD_PARTY_TRADEMARK_NOTICE)).toHaveLength(2)
    expect(productNamesSection({ migrate })).toBe(productNamesSection({ migrate: migrate[0]! }))
  })

  test('links the template source in the engine repository and the MIT licence', () => {
    const out = renderTemplateReadme(MANIFEST, FACTS, 'demo')
    expect(out).toContain(
      '(source: [`src/templates/demo`](https://github.com/sovrium/sovrium/tree/main/src/templates/demo))'
    )
    expect(out).toContain('License: [MIT](./LICENSE)')
    expect(out.endsWith('\n')).toBe(true)
    expect(out.endsWith('\n\n')).toBe(false)
  })
})

describe('TEMPLATE_LICENSE_MIT', () => {
  test('is the MIT licence the published repositories carry', () => {
    expect(
      TEMPLATE_LICENSE_MIT.startsWith('MIT License\n\nCopyright (c) 2025-2026 ESSENTIAL SERVICES')
    ).toBe(true)
  })

  // No LICENSE file is kept by hand, so the constant is pinned by content: the MIT title, the
  // copyright holder, the grant, the warranty disclaimer, one trailing newline.
  test('carries the MIT title, the copyright line, the grant and the disclaimer', () => {
    const lines = TEMPLATE_LICENSE_MIT.split('\n')
    expect(lines[0]).toBe('MIT License')
    expect(lines).toContain('Copyright (c) 2025-2026 ESSENTIAL SERVICES')
    expect(TEMPLATE_LICENSE_MIT).toContain('Permission is hereby granted, free of charge')
    expect(TEMPLATE_LICENSE_MIT).toContain('THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY')
    expect(TEMPLATE_LICENSE_MIT.endsWith('SOFTWARE.\n')).toBe(true)
  })
})
