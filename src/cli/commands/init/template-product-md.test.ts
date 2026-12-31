/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderProductMd } from './template-product-md'
import type { TemplateManifest } from './template-manifest'

describe('renderProductMd', () => {
  const bare = renderProductMd({ appName: 'harbour', entryFile: 'app.yaml', hasConfigDir: true })

  test('opens with the heading and the schema comment, and names the platform bare', () => {
    expect(
      bare.startsWith('# Product\n\n<!-- impeccable:product-schema 1 -->\n\n## Platform\n\nweb\n')
    ).toBe(true)
    expect(bare.endsWith('claims.\n')).toBe(true)
  })

  test('names the config file and its config/ folder in the stack', () => {
    expect(bare).toContain(
      'Sovrium configuration (app.yaml + config/), rendered by the Sovrium binary'
    )
    expect(
      renderProductMd({ appName: 'harbour', entryFile: 'app.ts', hasConfigDir: false })
    ).toContain('Sovrium configuration (app.ts), rendered')
  })

  test('marks what the config does not say as not recorded', () => {
    expect(bare).toContain('## Users\n\nNot recorded yet.')
    expect(bare).toContain('## Product Purpose\n\nNot recorded yet. Write what harbour does')
  })

  test('takes the purpose from the description, else from a template tagline and intro', () => {
    expect(
      renderProductMd({
        appName: 'harbour',
        description: 'A port operations board.',
        entryFile: 'app.yaml',
        hasConfigDir: false,
      })
    ).toContain('## Product Purpose\n\nA port operations board.\n')
    const manifest = {
      tagline: 'Ship on time.',
      intro: 'Track every berth.',
      audience: '',
      glance: [],
    } as unknown as TemplateManifest
    expect(
      renderProductMd({ appName: 'harbour', manifest, entryFile: 'app.yaml', hasConfigDir: false })
    ).toContain('## Product Purpose\n\nShip on time.\n\nTrack every berth.\n')
  })

  test('states the brand commitments the config declares', () => {
    expect(
      renderProductMd({
        appName: 'harbour',
        entryFile: 'app.yaml',
        hasConfigDir: false,
        pronoun: 'tu',
        hasLogo: true,
      })
    ).toContain(
      'The product is named harbour. Copy addresses the reader as "tu". Its logo is declared under `design.logo`.'
    )
  })

  test('names the template audience as the users, and lists its glance as capabilities', () => {
    const manifest = {
      tagline: 'Ship on time.',
      intro: 'Track every berth.',
      audience: '  The harbour master and the pilots who book a berth.\n',
      glance: [
        '**Tables** (2): berths, ships',
        '**Pages** (3): board, berth,\nand a public timetable',
      ],
    } as unknown as TemplateManifest
    const product = renderProductMd({
      appName: 'harbour',
      manifest,
      entryFile: 'app.yaml',
      hasConfigDir: true,
    })
    expect(product).toContain(
      '## Users\n\nThe harbour master and the pilots who book a berth.\n\n## Product Purpose'
    )
    expect(product).toContain(
      '## Capabilities and Constraints\n\n- **Tables** (2): berths, ships\n- **Pages** (3): board, berth,\n  and a public timetable\n\nEvery page, table and automation of harbour is declared'
    )
  })

  test('falls back to the shared constraint alone when no template lists a glance', () => {
    expect(bare).toContain(
      '## Capabilities and Constraints\n\nEvery page, table and automation of harbour is declared'
    )
  })
})

describe('renderProductMd — the business brief init writes', () => {
  const manifest = {
    tagline: 'Ship on time.',
    intro: 'Track every berth.',
    audience: 'The harbour office.',
    glance: ['A berths table'],
    glanceClose: 'Config is a single inline `app.yaml`.\n',
    sections: [{ heading: 'Running it for real', body: 'Set BASE_URL.\n' }],
    assistant: 'Ask before renaming a table.\n',
    demo: { glance: 'Demo berths, ready to edit', paths: [] },
  } as unknown as TemplateManifest
  const input = { appName: 'harbour', manifest, entryFile: 'app.yaml', hasConfigDir: false }

  test('opens with the neutral marker, never the design agent schema comment', () => {
    const brief = renderProductMd({ ...input, brief: { demo: true } })
    expect(brief.startsWith('# Product\n\n<!-- sovrium:product-brief 1 -->\n')).toBe(true)
    expect(brief).not.toContain('impeccable:product-schema')
  })

  test('carries the template prose under its own headings, after the fixed ones', () => {
    const brief = renderProductMd({ ...input, brief: { demo: true } })
    const headings = [...brief.matchAll(/^## (.+)$/gm)].map((match) => match[1])
    expect(headings.slice(-3)).toEqual([
      'This app at a glance',
      'Running it for real',
      'Working on this app with an AI assistant',
    ])
    expect(brief).toContain('## Running it for real\n\nSet BASE_URL.\n')
    expect(brief).toContain('- Demo berths, ready to edit')
  })

  test('writes one "Coming from" section per tool, in order, before the notes for the AI', () => {
    const severalTools = {
      ...manifest,
      migrate: [
        { tool: 'Acme', fetch: 'acme:<id>', steps: ['Export a token'] },
        { tool: 'Bolt', steps: ['Save the file'] },
      ],
    } satisfies TemplateManifest
    const brief = renderProductMd({ ...input, manifest: severalTools, brief: { demo: true } })
    expect(brief).toContain(
      [
        '## Coming from Acme',
        '',
        '1. Export a token',
        '',
        'To start from nothing in one command: `sovrium init <dir> --from acme:<id>`',
        '',
        '## Coming from Bolt',
        '',
        '1. Save the file',
        '',
        '## Working on this app with an AI assistant',
      ].join('\n')
    )
  })

  test('leaves the demo line out under --no-demo, and the export never carries the extra prose', () => {
    expect(renderProductMd({ ...input, brief: { demo: false } })).not.toContain('Demo berths')
    const exported = renderProductMd(input)
    expect(exported).not.toContain('## Running it for real')
    expect(exported).not.toContain('Demo berths')
  })
})
