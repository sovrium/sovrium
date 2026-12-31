/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { templatesDir } from '@/specs/fixtures/templates'
import { projectNotes } from '@/specs/helpers/project-notes'

/**
 * E2E Tests for `sovrium init --no-demo`
 *
 * Source: docs/user-stories/as-developer/cli/init-no-demo.md
 *
 * A template declares its demo in `template.yaml` (`demo.seed`, `demo.paths`,
 * `demo.glance`); `--no-demo` scaffolds the template without it and writes the
 * rest exactly as the scaffold without the flag does.
 *
 * THE ORACLE IS THE TEMPLATE'S OWN DECLARATION. CLI-INIT-NO-DEMO-003 reads each
 * template's `template.yaml` off the tree and compares two scaffolds of the same
 * template: what the flag removes must be exactly what the template declared as
 * demo, nothing more and nothing less. A template with no `demo` block must come
 * out identical, which keeps the loop non-vacuous before the first tool template
 * declares one.
 */

const TEMPLATES_DIR = templatesDir()

interface TemplateDemo {
  readonly seed: boolean
  readonly glance?: string
  readonly paths?: readonly string[]
}

/** The catalogue slugs, in gallery order. */
function catalogSlugs(): readonly string[] {
  return Object.keys(
    JSON.parse(readFileSync(join(TEMPLATES_DIR, 'catalog.json'), 'utf-8')) as Record<
      string,
      unknown
    >
  )
}

/** The `demo` block a template declares in its `template.yaml`, if any. */
function declaredDemo(slug: string): TemplateDemo | undefined {
  const manifestPath = join(TEMPLATES_DIR, slug, 'template.yaml')
  if (!existsSync(manifestPath)) return undefined
  const manifest = Bun.YAML.parse(readFileSync(manifestPath, 'utf-8')) as {
    readonly demo?: TemplateDemo
  }
  return manifest.demo
}

/** True when a scaffold-relative file belongs to the template's declared demo. */
function isDemoFile(file: string, demo: TemplateDemo | undefined): boolean {
  if (demo === undefined) return false
  if (demo.seed && (file === 'seed' || file.startsWith('seed/'))) return true
  return (demo.paths ?? []).some(
    (path) => file === path || file.startsWith(`${path.replace(/\/$/, '')}/`)
  )
}

/** Every FILE under a directory, relative and sorted. */
async function listFiles(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .toSorted()
}

/** Scaffold `slug` into a fresh directory, with or without `--no-demo`. */
async function scaffold(
  slug: string,
  options: { readonly noDemo: boolean }
): Promise<{
  readonly dir: string
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number | null
}> {
  const parent = await mkdtemp(join(tmpdir(), `sovrium-no-demo-${slug}-`))
  const dir = join(parent, 'app')
  const args = ['--template', slug, ...(options.noDemo ? ['--no-demo'] : []), dir]
  const result = await captureCliCommand('init', args, { timeout: 60_000 })
  return { dir, ...result }
}

/** CLI-INIT-NO-DEMO-001: the flag alone is refused, naming both flags, and nothing is written. */
async function expectRefusedWithoutTemplate(): Promise<void> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-no-demo-refused-'))
  const target = join(parent, 'my-app')
  try {
    const { stdout, stderr, exitCode } = await captureCliCommand('init', ['--no-demo', target])
    expect(exitCode).toBe(1)
    const output = `${stdout}\n${stderr}`
    expect(output).toContain('--no-demo')
    expect(output).toContain('--template')
    expect(existsSync(target), 'a refused init wrote the target directory').toBe(false)
  } finally {
    await rm(parent, { recursive: true, force: true })
  }
}

/** CLI-INIT-NO-DEMO-002: the starter declares no demo, so it comes out unchanged, with a notice. */
async function expectStarterUnchanged(): Promise<void> {
  // The control: the starter really declares no demo, so this is the "nothing
  // to leave out" case and not a template whose demo was silently kept.
  expect(declaredDemo('hello-world')).toBeUndefined()

  const plain = await scaffold('hello-world', { noDemo: false })
  const bare = await scaffold('hello-world', { noDemo: true })
  try {
    expect(plain.exitCode, plain.stderr).toBe(0)
    expect(bare.exitCode, bare.stderr).toBe(0)
    expect(await listFiles(bare.dir)).toEqual(await listFiles(plain.dir))
    expect(await readFile(join(bare.dir, 'app.yaml'), 'utf-8')).toBe(
      await readFile(join(plain.dir, 'app.yaml'), 'utf-8')
    )
    expect(`${bare.stdout}\n${bare.stderr}`).toMatch(/no demo/i)
  } finally {
    await rm(join(plain.dir, '..'), { recursive: true, force: true })
    await rm(join(bare.dir, '..'), { recursive: true, force: true })
  }
}

/** CLI-INIT-NO-DEMO-003: one template, both scaffolds compared against its declaration. */
async function expectDemoLeftOut(slug: string): Promise<void> {
  const demo = declaredDemo(slug)
  const withDemo = await scaffold(slug, { noDemo: false })
  const withoutDemo = await scaffold(slug, { noDemo: true })
  try {
    expect(withDemo.exitCode, `${slug}: ${withDemo.stderr}`).toBe(0)
    expect(withoutDemo.exitCode, `${slug} --no-demo: ${withoutDemo.stderr}`).toBe(0)

    // THEN: the files written are exactly the full scaffold minus the declared demo
    const full = await listFiles(withDemo.dir)
    const expected = full.filter((file) => !isDemoFile(file, demo))
    expect(await listFiles(withoutDemo.dir), slug).toEqual(expected)

    // AND: a declared demo is really in the full scaffold, so the comparison
    // above removed something rather than nothing
    if (demo?.seed === true) {
      expect(
        full.some((file) => file.startsWith('seed/')),
        `${slug} declares demo.seed but its scaffold has no seed/`
      ).toBe(true)
    }

    // AND: the config left behind still validates
    const configPath = existsSync(join(withoutDemo.dir, 'app.yaml'))
      ? join(withoutDemo.dir, 'app.yaml')
      : join(withoutDemo.dir, 'app.ts')
    const validated = await captureCliCommand('validate', [configPath], { timeout: 60_000 })
    expect(validated.exitCode, `${slug} --no-demo does not validate:\n${validated.stderr}`).toBe(0)

    // AND: the demo line is in the scaffold's notes only when the demo is kept
    if (demo?.glance !== undefined) {
      expect(await projectNotes(withDemo.dir)).toContain(demo.glance)
      expect(await projectNotes(withoutDemo.dir)).not.toContain(demo.glance)
    }
  } finally {
    await rm(join(withDemo.dir, '..'), { recursive: true, force: true })
    await rm(join(withoutDemo.dir, '..'), { recursive: true, force: true })
  }
}

test.describe('US-CLI-INIT-NO-DEMO: sovrium init --no-demo', () => {
  test(
    'CLI-INIT-NO-DEMO-001: --no-demo without --template is refused before anything is written, naming both flags',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a directory that does not exist yet
      // WHEN: a developer asks for a bare scaffold without a demo
      // THEN: there is no template whose demo could be left out, so the run is
      // refused, names --no-demo and --template, and creates nothing
      await expectRefusedWithoutTemplate()
    }
  )

  test(
    'CLI-INIT-NO-DEMO-002: --template hello-world --no-demo scaffolds the starter unchanged, exits 0 and says it has no demo',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the starter, whose template.yaml declares no demo block
      // WHEN: it is scaffolded with and without --no-demo
      // THEN: both scaffolds hold the same files and the same app.yaml, and the
      // run with the flag says the template has no demo to leave out
      await expectStarterUnchanged()
    }
  )

  test(
    'CLI-INIT-NO-DEMO-003: every catalogued template scaffolds under --no-demo, minus exactly its declared demo, and validates',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(600_000)
      // GIVEN: every template the catalogue lists, each with the demo its own
      // template.yaml declares (or none)
      const slugs = catalogSlugs()
      expect(slugs.length, 'the catalogue lists no template').toBeGreaterThan(10)

      for (const slug of slugs) {
        // WHEN: it is scaffolded with and without --no-demo
        // THEN: the flag removes exactly the declared demo, the config left
        // behind validates, and the notes drop the demo line
        await expectDemoLeftOut(slug)
      }
    }
  )

  // ── @regression test ───────────────────────────────────────────────────────

  test(
    'CLI-INIT-NO-DEMO-REGRESSION: a developer can scaffold any template with or without its demo',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(600_000)

      await test.step('CLI-INIT-NO-DEMO-001: --no-demo without --template is refused', async () => {
        await expectRefusedWithoutTemplate()
      })

      await test.step('CLI-INIT-NO-DEMO-002: the starter comes out unchanged, with a notice', async () => {
        await expectStarterUnchanged()
      })

      await test.step('CLI-INIT-NO-DEMO-003: every template, minus exactly its declared demo', async () => {
        for (const slug of catalogSlugs()) await expectDemoLeftOut(slug)
      })
    }
  )
})
