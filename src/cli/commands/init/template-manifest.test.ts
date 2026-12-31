/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeTemplateManifest } from './template-manifest'

const MINIMAL = [
  'title: "Demo"',
  'tagline: "A demo."',
  'intro: "Intro.\\n"',
  'audience: "For a team that tracks its items."',
  'glance:',
  '  - "**Tables** (1): items"',
  'glanceClose: "Config is in app.yaml.\\n"',
  'assistant: "Run sovrium skills.\\n"',
  'whatsInside: "Things.\\n"',
  'env:',
  '  - name: "DEMO_TOKEN"',
  '    section: "Demo (optional)"',
  '    description: "The token."',
  '    example: "abc"',
  '',
].join('\n')

/** The minimal manifest with a `migrate` list naming these tools. */
const migrateList = (...tools: readonly string[]): string =>
  `${MINIMAL}migrate:\n${tools.map((tool) => `  - tool: "${tool}"\n    steps: ["Export"]\n`).join('')}`

describe('decodeTemplateManifest', () => {
  test('decodes a manifest with only the required fields', () => {
    const decoded = decodeTemplateManifest(MINIMAL)
    expect(decoded._tag).toBe('Success')
    if (decoded._tag !== 'Success') return
    expect(decoded.success.title).toBe('Demo')
    expect(decoded.success.audience).toBe('For a team that tracks its items.')
    expect(decoded.success.sections).toBeUndefined()
    expect(decoded.success.env[0]).toEqual({
      name: 'DEMO_TOKEN',
      section: 'Demo (optional)',
      description: 'The token.',
      example: 'abc',
    })
  })

  test('decodes the optional sections, readmeSections and whatToTry', () => {
    const decoded = decodeTemplateManifest(
      `${MINIMAL}sections:\n  - heading: "Assets"\n    body: "Logos.\\n"\nwhatToTry: "Sign in.\\n"\nreadmeSections:\n  - heading: "Call it"\n    body: "curl\\n"\n`
    )
    expect(decoded._tag).toBe('Success')
    if (decoded._tag !== 'Success') return
    expect(decoded.success.sections).toEqual([{ heading: 'Assets', body: 'Logos.\n' }])
    expect(decoded.success.readmeSections?.[0]?.heading).toBe('Call it')
    expect(decoded.success.whatToTry).toBe('Sign in.\n')
  })

  test('refuses text that is not YAML', () => {
    const decoded = decodeTemplateManifest('title: [unclosed')
    expect(decoded._tag).toBe('Failure')
    if (decoded._tag === 'Failure') expect(decoded.failure.message).toContain('template.yaml')
  })

  test('refuses a manifest missing a required field', () => {
    expect(decodeTemplateManifest(MINIMAL.replace('title: "Demo"\n', ''))._tag).toBe('Failure')
  })

  test('refuses a manifest missing its audience', () => {
    expect(
      decodeTemplateManifest(MINIMAL.replace('audience: "For a team that tracks its items."\n', ''))
        ._tag
    ).toBe('Failure')
  })

  test('tolerates an unknown extra key and drops it', () => {
    const decoded = decodeTemplateManifest(`${MINIMAL}futureField: "later"\n`)
    expect(decoded._tag).toBe('Success')
    if (decoded._tag !== 'Success') return
    expect(decoded.success).not.toHaveProperty('futureField')
  })

  test('refuses an env entry whose name is not an environment variable name', () => {
    expect(decodeTemplateManifest(MINIMAL.replace('DEMO_TOKEN', 'demo-token'))._tag).toBe('Failure')
  })

  test('refuses an env example or section that would end its commented line', () => {
    expect(
      decodeTemplateManifest(MINIMAL.replace('example: "abc"', 'example: "abc\\nSECRET=x"'))._tag
    ).toBe('Failure')
    expect(
      decodeTemplateManifest(
        MINIMAL.replace('section: "Demo (optional)"', 'section: "Demo\\nSECRET=x"')
      )._tag
    ).toBe('Failure')
  })
})

describe('decodeTemplateManifest: demo and migrate', () => {
  const DEMO = [
    'demo:',
    '  seed: true',
    '  glance: "**Demo**: a sales team\'s pipeline with 40 deals"',
    '  paths:',
    '    - "config/pages/tour.yaml"',
    '    - "public/demo"',
    '',
  ].join('\n')

  const MIGRATE = [
    'migrate:',
    '  tool: "Airtable"',
    '  fetch: "airtable:<base-id>"',
    '  tokenEnv: "AIRTABLE_TOKEN"',
    '  steps:',
    '    - "sovrium import fetch airtable:<base-id> --out .sovrium/import/airtable"',
    '    - "sovrium import .sovrium/import/airtable --write --apply --pages"',
    '  notes: "Interfaces and automations are reported, not converted.\\n"',
    '',
  ].join('\n')

  test('leaves both blocks undefined when the manifest declares neither', () => {
    const decoded = decodeTemplateManifest(MINIMAL)
    expect(decoded._tag).toBe('Success')
    if (decoded._tag !== 'Success') return
    expect(decoded.success.demo).toBeUndefined()
    expect(decoded.success.migrate).toBeUndefined()
  })

  test('decodes a demo block with its glance line and demo-only paths', () => {
    const decoded = decodeTemplateManifest(`${MINIMAL}${DEMO}`)
    expect(decoded._tag).toBe('Success')
    if (decoded._tag !== 'Success') return
    expect(decoded.success.demo).toEqual({
      seed: true,
      glance: "**Demo**: a sales team's pipeline with 40 deals",
      paths: ['config/pages/tour.yaml', 'public/demo'],
    })
  })

  test('decodes a demo block holding only seed', () => {
    const decoded = decodeTemplateManifest(`${MINIMAL}demo:\n  seed: false\n`)
    expect(decoded._tag).toBe('Success')
    if (decoded._tag !== 'Success') return
    expect(decoded.success.demo).toEqual({ seed: false })
  })

  test('refuses a demo block without seed, or with a non-boolean seed', () => {
    expect(decodeTemplateManifest(`${MINIMAL}demo:\n  glance: "x"\n`)._tag).toBe('Failure')
    expect(decodeTemplateManifest(`${MINIMAL}demo:\n  seed: "yes"\n`)._tag).toBe('Failure')
  })

  test('refuses an empty demo path', () => {
    expect(decodeTemplateManifest(`${MINIMAL}demo:\n  seed: true\n  paths:\n    - ""\n`)._tag).toBe(
      'Failure'
    )
  })

  test('decodes a migrate block with every key', () => {
    const decoded = decodeTemplateManifest(`${MINIMAL}${MIGRATE}`)
    expect(decoded._tag).toBe('Success')
    if (decoded._tag !== 'Success') return
    expect(decoded.success.migrate).toEqual({
      tool: 'Airtable',
      fetch: 'airtable:<base-id>',
      tokenEnv: 'AIRTABLE_TOKEN',
      steps: [
        'sovrium import fetch airtable:<base-id> --out .sovrium/import/airtable',
        'sovrium import .sovrium/import/airtable --write --apply --pages',
      ],
      notes: 'Interfaces and automations are reported, not converted.\n',
    })
  })

  test('decodes a list of tools, in the order written', () => {
    const decoded = decodeTemplateManifest(migrateList('Tally', 'Airtable'))
    expect(decoded._tag).toBe('Success')
    if (decoded._tag !== 'Success') return
    expect(decoded.success.migrate).toEqual([
      { tool: 'Tally', steps: ['Export'] },
      { tool: 'Airtable', steps: ['Export'] },
    ])
  })

  test('refuses an empty list, saying what to do', () => {
    const decoded = decodeTemplateManifest(`${MINIMAL}migrate: []\n`)
    expect(decoded._tag).toBe('Failure')
    if (decoded._tag !== 'Failure') return
    expect(decoded.failure.message).toContain(
      'migrate is an empty list: add one entry per tool, or remove the key'
    )
  })

  test('refuses the same tool twice, case and edge spaces aside, and names it', () => {
    for (const again of ['Tally', 'tally ']) {
      const decoded = decodeTemplateManifest(migrateList('Tally', 'Airtable', again))
      expect(decoded._tag).toBe('Failure')
      if (decoded._tag !== 'Failure') continue
      expect(decoded.failure.message).toContain(
        `migrate lists the tool "${again}" twice: keep one entry per tool`
      )
    }
  })

  test('refuses a list entry without its steps, naming the entry', () => {
    const decoded = decodeTemplateManifest(`${migrateList('Tally')}  - tool: "Airtable"\n`)
    expect(decoded._tag).toBe('Failure')
    if (decoded._tag !== 'Failure') return
    expect(decoded.failure.message).toContain('["migrate"][1]["steps"]')
  })

  test('decodes a migrate block for a file-based tool, with no fetch and no token', () => {
    const decoded = decodeTemplateManifest(
      `${MINIMAL}migrate:\n  tool: "Zapier"\n  steps:\n    - "sovrium import Zapfile.json --write"\n`
    )
    expect(decoded._tag).toBe('Success')
    if (decoded._tag !== 'Success') return
    expect(decoded.success.migrate).toEqual({
      tool: 'Zapier',
      steps: ['sovrium import Zapfile.json --write'],
    })
  })

  test('refuses a migrate block without its tool or its steps', () => {
    expect(decodeTemplateManifest(`${MINIMAL}migrate:\n  steps: []\n`)._tag).toBe('Failure')
    expect(decodeTemplateManifest(`${MINIMAL}migrate:\n  tool: "Tally"\n`)._tag).toBe('Failure')
    expect(decodeTemplateManifest(`${MINIMAL}migrate:\n  tool: ""\n  steps: []\n`)._tag).toBe(
      'Failure'
    )
  })

  test('refuses a tokenEnv that is not an environment variable name', () => {
    expect(
      decodeTemplateManifest(MINIMAL + MIGRATE.replace('AIRTABLE_TOKEN', 'airtable-token'))._tag
    ).toBe('Failure')
  })
})
