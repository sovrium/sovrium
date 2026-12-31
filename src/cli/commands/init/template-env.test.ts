/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { ENV_EXAMPLE_CONTENT } from '@/cli/commands/env-example-template'
import { FEATURE_BLOCK_DEFAULTS, renderTemplateEnvExample } from './template-env'
import { collectTemplateFacts } from './template-facts'
import { decodeTemplateManifest } from './template-manifest'
import type { TemplateFacts } from './template-facts'
import type { TemplateManifest } from './template-manifest'

const TEMPLATES_DIR = resolve(import.meta.dir, '../../../templates')

/**
 * How many templates the catalogue registers: the floor every walk below must
 * reach. Read from `catalog.json` rather than written as a number, so adding
 * or retiring a template never leaves a stale floor behind.
 */
const CATALOG_TEMPLATE_COUNT = Object.keys(
  JSON.parse(readFileSync(join(TEMPLATES_DIR, 'catalog.json'), 'utf-8')) as Record<string, unknown>
).length

const MANIFEST: TemplateManifest = {
  title: 'Demo',
  tagline: 'A demo.\n',
  intro: 'Intro.\n',
  audience: 'For a demo team.',
  glance: [],
  glanceClose: 'Close.\n',
  assistant: 'Assistant.\n',
  whatsInside: 'Things.\n',
  env: [],
}

const FACTS: TemplateFacts = {
  slug: 'demo',
  appName: 'demo',
  rootKeys: ['name'],
  envReads: [],
  hasSeed: false,
  hasSeedUsers: false,
  hasPublic: false,
  hasAuth: false,
  hasAgents: false,
  hasMcp: false,
  hasBuckets: false,
  usesSmtp: false,
  usesAi: false,
}

/** Every variable name the file writes, one per `NAME=` line, in order. */
const names = (text: string): readonly string[] =>
  [...text.matchAll(/^#? ?([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1] ?? '')

const countOf = (text: string, name: string): number =>
  names(text).filter((entry) => entry === name).length

const walk = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]
  )

/** Render a shipped template's `.env.example`, with the facts it was rendered from. */
const renderShipped = (slug: string): { readonly facts: TemplateFacts; readonly out: string } => {
  const dir = join(TEMPLATES_DIR, slug)
  const decoded = decodeTemplateManifest(readFileSync(join(dir, 'template.yaml'), 'utf-8'))
  if (decoded._tag === 'Failure') throw new Error(`${slug}: ${decoded.failure.message}`)
  const files = Object.fromEntries(
    walk(dir).map((path) => [
      relative(dir, path),
      /\.(?:ya?ml|json)$/.test(path) ? readFileSync(path, 'utf-8') : '',
    ])
  )
  const facts = collectTemplateFacts(slug, files)
  return { facts, out: renderTemplateEnvExample(decoded.success, facts) }
}

/** The engine's own BASE_URL note: the comment lines directly above `# BASE_URL=`. */
const SHARED_BASE_URL_NOTE = ((): string => {
  const lines = ENV_EXAMPLE_CONTENT.split('\n')
  const at = lines.findIndex((line) => line.startsWith('# BASE_URL='))
  const start = lines.slice(0, at).findLastIndex((line) => /^# [A-Z][A-Z0-9_]*=/.test(line))
  return lines.slice(start + 1, at + 1).join('\n')
})()

/**
 * The description printed above each variable line: the comment lines right
 * above it, less the section title when the run opens a section.
 */
const notesAbove = (text: string): readonly string[] => {
  const lines = text.split('\n')
  return lines.flatMap((line, at) => {
    if (!/^# [A-Z][A-Z0-9_]*=/.test(line)) return []
    const above = lines.slice(0, at)
    const start = above.findLastIndex(
      (prior) => !/^#(?: |$)/.test(prior) || /^# [A-Z][A-Z0-9_]*=/.test(prior)
    )
    const run = above.slice(start + 1)
    const note = above[start] === '' || start === -1 ? run.slice(1) : run
    return note.length > 0 ? [note.join('\n')] : []
  })
}

/**
 * The website manifest's own BASE_URL description: the site's RSS feed starts
 * with it, and it carries the localhost-on-a-server warning.
 */
const RSS_NOTE = [
  '# The public https address of the site: the RSS feed, the sitemap and links in emails start',
  '# with it. Leave it unset on your own machine; in production set your real origin.',
  '# A localhost BASE_URL on a server turns off the',
  '# cross-site request (CSRF) check and drops the Secure cookie flag.',
  '# BASE_URL=https://your-domain.example',
].join('\n')

describe('renderTemplateEnvExample', () => {
  test('writes the engine reference under a header naming the app, every line commented out', () => {
    const out = renderTemplateEnvExample(MANIFEST, FACTS)
    expect(out.startsWith('# Sovrium environment variables — Demo\n')).toBe(true)
    expect(out).toContain('\n\n# Core\n')
    expect(out).toContain('# DATABASE_URL=')
    expect(out.split('\n').filter((line) => /^[A-Z][A-Z0-9_]*=/.test(line))).toEqual([])
    expect(out.trimEnd().endsWith('https://sovrium.com/docs/configuration')).toBe(true)
    // The BASE_URL line keeps the note on what a wrong origin costs.
    expect(out).toMatch(/drops the Secure cookie flag\.\n# BASE_URL=/)
    // Section headers carry no rule characters (terminal-language.md T14).
    expect(out).not.toMatch(/[\u2500-\u257F]/)
  })

  test('writes each feature block its facts call for, with the block defaults', () => {
    const out = renderTemplateEnvExample(MANIFEST, {
      ...FACTS,
      hasAuth: true,
      hasSeed: true,
      hasSeedUsers: true,
      usesSmtp: true,
      usesAi: true,
      hasMcp: true,
    })
    Object.keys(FEATURE_BLOCK_DEFAULTS).forEach((name) => expect(countOf(out, name), name).toBe(1))
    expect(out).toContain('# SMTP_PORT=587')
    expect(out).toContain('# MCP_TRANSPORT=streamable-http')
    expect(out).toContain('# SOVRIUM_SELF_SEED=reset')
    expect(out).toContain('A reset also needs the password above.')
    expect(out).toContain('\n\n# Demo data\n')
  })

  test('says a reset needs the password only when the password line is written', () => {
    const out = renderTemplateEnvExample(MANIFEST, { ...FACTS, hasSeed: true })
    expect(countOf(out, 'SOVRIUM_SEED_PASSWORD')).toBe(0)
    expect(countOf(out, 'SOVRIUM_SELF_SEED')).toBe(1)
    expect(out).not.toContain('the password above')
  })

  test('leaves out the blocks no fact calls for', () => {
    const out = renderTemplateEnvExample(MANIFEST, FACTS)
    expect(countOf(out, 'SMTP_HOST')).toBe(0)
    expect(countOf(out, 'MCP_ENABLED')).toBe(0)
    expect(countOf(out, 'SOVRIUM_SEED_PASSWORD')).toBe(0)
  })

  test('a manifest entry overrides a generated entry in place, never duplicating it', () => {
    const generated = renderTemplateEnvExample(MANIFEST, { ...FACTS, usesSmtp: true })
    const out = renderTemplateEnvExample(
      {
        ...MANIFEST,
        env: [
          {
            name: 'SMTP_PORT',
            section: 'Email (the receipts)',
            description: 'Your provider’s submission port.',
            example: '2525',
          },
        ],
      },
      { ...FACTS, usesSmtp: true }
    )
    expect(countOf(out, 'SMTP_PORT')).toBe(1)
    expect(out).toContain('# SMTP_PORT=2525')
    expect(out).not.toContain('# SMTP_PORT=587')
    expect(out).toContain('Your provider’s submission port.')
    expect(names(out)).toEqual(names(generated))
  })

  test('prints a description shared by consecutive entries once', () => {
    const shared = 'Without SMTP_HOST, no email leaves the app.'
    const out = renderTemplateEnvExample(
      {
        ...MANIFEST,
        env: ['SMTP_HOST', 'SMTP_USER'].map((name) => ({
          name,
          section: 'Email',
          description: shared,
        })),
      },
      FACTS
    )
    expect(out.split(shared).length - 1).toBe(1)
  })

  test('writes an app variable under its section, and a variable the config reads that nothing names', () => {
    const out = renderTemplateEnvExample(
      {
        ...MANIFEST,
        env: [
          { name: 'SLACK_BOT_TOKEN', section: 'Slack (optional)', description: 'The bot token.' },
        ],
      },
      { ...FACTS, envReads: ['SLACK_BOT_TOKEN', 'UNDESCRIBED_TOKEN'] }
    )
    expect(out).toContain('\n\n# Slack (optional)\n')
    expect(countOf(out, 'SLACK_BOT_TOKEN')).toBe(1)
    expect(countOf(out, 'UNDESCRIBED_TOKEN')).toBe(1)
  })

  test('every shipped template: each variable its config reads is written exactly once, no host named', () => {
    const slugs = readdirSync(TEMPLATES_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((slug) => existsSync(join(TEMPLATES_DIR, slug, 'template.yaml')))
    expect(slugs.length).toBeGreaterThanOrEqual(CATALOG_TEMPLATE_COUNT)
    slugs.forEach((slug) => {
      const { facts, out } = renderShipped(slug)
      facts.envReads.forEach((name) => expect(countOf(out, name), `${slug} ${name}`).toBe(1))
      const written = names(out)
      expect(written.length, slug).toBe(new Set(written).size)
      expect(out.toLowerCase(), slug).not.toContain('scalingo')
    })
  })

  test('the website note carries the RSS feed and the localhost warning, in place of the shared note', () => {
    expect(SHARED_BASE_URL_NOTE).toContain('# BASE_URL=')
    const website = renderShipped('website').out
    expect(website).toContain(RSS_NOTE)
    expect(website).not.toContain(SHARED_BASE_URL_NOTE)
    expect(countOf(website, 'BASE_URL')).toBe(1)
    const tables = renderShipped('crm').out
    expect(tables).toContain(SHARED_BASE_URL_NOTE)
    expect(tables).not.toContain(RSS_NOTE)
    expect(renderTemplateEnvExample(MANIFEST, FACTS)).not.toContain(RSS_NOTE)
  })

  test('every shipped template prints each description once, above the variables it covers', () => {
    readdirSync(TEMPLATES_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((slug) => existsSync(join(TEMPLATES_DIR, slug, 'template.yaml')))
      .forEach((slug) => {
        const notes = notesAbove(renderShipped(slug).out)
        expect(notes.length, slug).toBe(new Set(notes).size)
      })
  })
})
