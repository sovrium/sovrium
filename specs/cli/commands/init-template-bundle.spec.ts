/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'
import {
  SHARED_PART_MARKER,
  projectBriefSync,
  projectNotesSync,
} from '@/specs/helpers/project-notes'

const CLAUDE_MD = 'CLAUDE.md'
/** Where `init` writes the binary's agent skills, as `sovrium skills` does. */
const SKILLS_DIR = join('.claude', 'skills')
const SKILLS_MANIFEST = '.sovrium-skills.json'
/** Where `init` writes the config editor agent file, from the binary — never from the template. */
const AGENT_FILE = join('.claude', 'agents', 'sovrium-config-editor.md')

/** Byte-exact comparison of two files. */
function sameBytes(a: string, b: string): boolean {
  return readFileSync(a).equals(readFileSync(b))
}

/** Every file below `root`, as sorted POSIX-style paths relative to it. */
function listFilesUnder(root: string): readonly string[] {
  if (!existsSync(root)) return []
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .toSorted()
}

/**
 * CLI-INIT-BUNDLE-003: the brief of a template scaffold is the one the
 * template's own config and prose render — read entirely through the CLI's
 * output, never from a file in the template tree:
 *
 *   - its heading names the app, as the scaffolded `app.yaml` names it;
 *   - the scaffold's notes (the brief, then `PRODUCT.md`) carry the template's
 *     `## This app at a glance`;
 *   - from the shared part's first line on, the brief is exactly what a bare
 *     `sovrium init` writes, so a template project and a bare one share every
 *     word of the platform guidance.
 */
function expectRenderedTemplateBrief(target: string, bare: string): void {
  const brief = projectBriefSync(target)
  const config = Bun.YAML.parse(readFileSync(join(target, 'app.yaml'), 'utf-8')) as {
    readonly name?: unknown
  }
  expect(typeof config.name, 'the scaffolded app.yaml names no app').toBe('string')
  expect(brief.split('\n')[0], 'the brief must open with the app name').toBe(
    `# ${String(config.name)}`
  )
  expect(projectNotesSync(target)).toContain('\n## This app at a glance\n')

  const shared = brief.indexOf(SHARED_PART_MARKER)
  expect(shared, 'the brief carries no shared part').toBeGreaterThan(0)
  const bareBrief = projectBriefSync(bare)
  const bareShared = bareBrief.slice(Math.max(0, bareBrief.indexOf(SHARED_PART_MARKER)))
  // A control on the oracle: the bare shared part is real platform guidance,
  // not an empty string two broken renders could agree on
  expect(bareShared.length).toBeGreaterThan(500)
  expect(
    brief.slice(shared),
    'from its shared part on, the brief must be what a bare init writes'
  ).toBe(bareShared)
}

/**
 * E2E Tests for `sovrium init` Template Bundle Contract
 *
 * Source: docs/user-stories/as-developer/cli/commands/init-template-bundle.md
 *
 * `--template <name>` copies the template's config tree into the target and
 * RENDERS its brief from that config and the template's own prose: the app's
 * name as the heading, the template's head, then the same platform guidance a
 * bare `sovrium init` writes. The binary's agent skills are written
 * beside it exactly as `sovrium skills` writes them. There is no agent pairing
 * step.
 *
 * Companion to `init.spec.ts` (invocation contract) — that file covers
 * positional args and flag parsing; this file covers the bundle artifacts.
 */

test.describe('US-CLI-COMMANDS-INIT-TEMPLATE-BUNDLE: `sovrium init` Template Bundle Contract', () => {
  test(
    'CLI-INIT-BUNDLE-001: `--template crm` copies the full template tree',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty workspace and the bundled `crm` template
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-bundle-'))
      const target = join(workspace, 'app')

      try {
        // WHEN: sovrium init <dir> --template crm is executed
        const { exitCode } = await captureCliCommand('init', [target, '--template', 'crm'])

        // THEN: The whole config tree lands in the target
        expect(exitCode).toBe(0)
        expect(existsSync(join(target, 'app.yaml'))).toBe(true)
        expect(existsSync(join(target, 'config', 'auth.yaml'))).toBe(true)
        expect(existsSync(join(target, 'config', 'design.yaml'))).toBe(true)
        expect(existsSync(join(target, 'config', 'tables', 'contacts.yaml'))).toBe(true)
        expect(existsSync(join(target, 'config', 'tables', 'companies.yaml'))).toBe(true)
      } finally {
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-BUNDLE-002: the same run yields CLAUDE.md, the agent skills and the one config editor agent file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty workspace
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-bundle-claude-'))
      const target = join(workspace, 'app')

      try {
        // WHEN: sovrium init <dir> --template crm is executed
        const { exitCode } = await captureCliCommand('init', [target, '--template', 'crm'])

        // THEN: The template's CLAUDE.md rides along with the config tree, and
        //       the binary's skills are written beside it with their manifest —
        //       a scaffolded project is agent-ready with no second step
        expect(exitCode).toBe(0)
        expect(existsSync(join(target, CLAUDE_MD))).toBe(true)
        expect(existsSync(join(target, SKILLS_DIR, 'sovrium-app', 'SKILL.md'))).toBe(true)
        expect(existsSync(join(target, SKILLS_DIR, SKILLS_MANIFEST))).toBe(true)

        // AND: the config editor agent file is written beside them, and it is
        //      the only agent file — the template ships none of its own
        expect(existsSync(join(target, AGENT_FILE))).toBe(true)
        expect(readdirSync(join(target, '.claude', 'agents'))).toEqual(['sovrium-config-editor.md'])
      } finally {
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-BUNDLE-003: the brief names the app and ends with the shared part a bare init writes, the notes carry its glance, and the skills and agent file are what sovrium skills writes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty workspace, a second one holding only what `sovrium
      //        skills` writes on its own, and a third holding a bare `sovrium
      //        init` — the two reference outputs
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-bundle-bytes-'))
      const target = join(workspace, 'app')
      const bare = join(workspace, 'bare')
      const reference = await mkdtemp(join(tmpdir(), 'sovrium-init-bundle-reference-'))

      try {
        // WHEN: sovrium init <dir> --template crm is executed, a bare init runs
        //       beside it, and `sovrium skills` runs in the reference directory
        const { exitCode } = await captureCliCommand('init', [target, '--template', 'crm'])
        expect(exitCode).toBe(0)
        expect((await captureCliCommand('init', [bare])).exitCode).toBe(0)
        const skills = await captureCliCommand('skills', [], { cwd: reference })
        expect(skills.exitCode).toBe(0)

        // THEN: the brief is the CRM template's own: its name, its glance in the
        // notes, and from the shared part on exactly what a bare scaffold carries
        expectRenderedTemplateBrief(target, bare)

        // AND: every skill file init wrote is byte-identical to the verb's own
        //      output, so the two write paths cannot drift apart
        const written = listFilesUnder(join(target, SKILLS_DIR))
        expect(written.length, 'init wrote no skill files').toBeGreaterThan(1)
        expect(written).toEqual(listFilesUnder(join(reference, SKILLS_DIR)))
        for (const file of written) {
          expect(
            sameBytes(join(target, SKILLS_DIR, file), join(reference, SKILLS_DIR, file)),
            `${file} differs between init and sovrium skills`
          ).toBe(true)
        }

        // AND: so is the agent file — init and the verb project one source
        expect(
          sameBytes(join(target, AGENT_FILE), join(reference, AGENT_FILE)),
          'the agent file differs between init and sovrium skills'
        ).toBe(true)
      } finally {
        await rm(workspace, { recursive: true, force: true })
        await rm(reference, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-BUNDLE-005: nested config subpaths are preserved, never flattened',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty workspace and a template with two-level config nesting
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-bundle-tree-'))
      const target = join(workspace, 'app')

      try {
        // WHEN: sovrium init <dir> --template crm is executed
        const { exitCode } = await captureCliCommand('init', [target, '--template', 'crm'])
        expect(exitCode).toBe(0)

        // THEN: Nested paths keep their structure and nothing lands at the root
        expect(existsSync(join(target, 'config', 'tables', 'contacts.yaml'))).toBe(true)
        expect(existsSync(join(target, 'contacts.yaml'))).toBe(false)
        expect(existsSync(join(target, 'config', 'pages', 'companies.yaml'))).toBe(true)
        expect(existsSync(join(target, 'companies.yaml'))).toBe(false)
      } finally {
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying the init bundle contract end-to-end.
  // Generated from the GREEN @spec tests - each becomes a test.step() with its own
  // mkdtemp (init writes real files; reusing dirs would collide).
  // ==========================================================================

  test(
    'CLI-INIT-BUNDLE-REGRESSION: `sovrium init --template` delivers the full bundle verbatim',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await test.step('CLI-INIT-BUNDLE-001: `--template crm` copies the full template tree', async () => {
        const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-bundle-reg-001-'))
        const target = join(workspace, 'app')
        try {
          const { exitCode } = await captureCliCommand('init', [target, '--template', 'crm'])
          expect(exitCode).toBe(0)
          expect(existsSync(join(target, 'app.yaml'))).toBe(true)
          expect(existsSync(join(target, 'config', 'auth.yaml'))).toBe(true)
          expect(existsSync(join(target, 'config', 'design.yaml'))).toBe(true)
          expect(existsSync(join(target, 'config', 'tables', 'contacts.yaml'))).toBe(true)
          expect(existsSync(join(target, 'config', 'tables', 'companies.yaml'))).toBe(true)
        } finally {
          await rm(workspace, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-BUNDLE-005: nested config subpaths are preserved, never flattened', async () => {
        const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-bundle-reg-005-'))
        const target = join(workspace, 'app')
        try {
          const { exitCode } = await captureCliCommand('init', [target, '--template', 'crm'])
          expect(exitCode).toBe(0)
          expect(existsSync(join(target, 'config', 'tables', 'contacts.yaml'))).toBe(true)
          expect(existsSync(join(target, 'contacts.yaml'))).toBe(false)
          expect(existsSync(join(target, 'config', 'pages', 'companies.yaml'))).toBe(true)
          expect(existsSync(join(target, 'companies.yaml'))).toBe(false)
        } finally {
          await rm(workspace, { recursive: true, force: true })
        }
      })

      {
        await test.step('CLI-INIT-BUNDLE-REGRESSION-2: a template scaffold carries its rendered CLAUDE.md and the binary skills beside it — CLI-INIT-BUNDLE-002: the same run yields CLAUDE.md, the agent skills and the one config editor agent file', async () => {
          const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-bundle-reg-002-'))
          const target = join(workspace, 'app')
          try {
            const { exitCode } = await captureCliCommand('init', [target, '--template', 'crm'])
            expect(exitCode).toBe(0)
            expect(existsSync(join(target, CLAUDE_MD))).toBe(true)
            expect(existsSync(join(target, SKILLS_DIR, 'sovrium-app', 'SKILL.md'))).toBe(true)
            expect(existsSync(join(target, SKILLS_DIR, SKILLS_MANIFEST))).toBe(true)
            expect(readdirSync(join(target, '.claude', 'agents'))).toEqual([
              'sovrium-config-editor.md',
            ])
          } finally {
            await rm(workspace, { recursive: true, force: true })
          }
        })

        await test.step('CLI-INIT-BUNDLE-003: the brief names the app and ends with the shared part a bare init writes, the notes carry its glance, and the skills and agent file are what sovrium skills writes', async () => {
          const workspace = await mkdtemp(join(tmpdir(), 'sovrium-init-bundle-reg-003-'))
          const target = join(workspace, 'app')
          const bare = join(workspace, 'bare')
          const reference = await mkdtemp(join(tmpdir(), 'sovrium-init-bundle-reg-ref-'))
          try {
            const { exitCode } = await captureCliCommand('init', [target, '--template', 'crm'])
            expect(exitCode).toBe(0)
            expect((await captureCliCommand('init', [bare])).exitCode).toBe(0)
            expect((await captureCliCommand('skills', [], { cwd: reference })).exitCode).toBe(0)
            expectRenderedTemplateBrief(target, bare)
            const written = listFilesUnder(join(target, SKILLS_DIR))
            expect(written.length).toBeGreaterThan(1)
            expect(written).toEqual(listFilesUnder(join(reference, SKILLS_DIR)))
            for (const file of written) {
              expect(
                sameBytes(join(target, SKILLS_DIR, file), join(reference, SKILLS_DIR, file))
              ).toBe(true)
            }
            expect(sameBytes(join(target, AGENT_FILE), join(reference, AGENT_FILE))).toBe(true)
          } finally {
            await rm(workspace, { recursive: true, force: true })
            await rm(reference, { recursive: true, force: true })
          }
        })
      }
    }
  )
})
