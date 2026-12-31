/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { templatesDir } from '@/specs/fixtures/templates'

const TEMPLATES_DIR = templatesDir()

/**
 * Enumerate per-template subdirectories that contain an `app.yaml` (or
 * `app.yml`). The src/templates/ layout is per-template subdirs (each holding an
 * `app.yaml` and its config), NOT flat YAML files in `src/templates/`.
 * Returns the absolute path to each template's `app.yaml`, indexed by the
 * subdir name (the canonical "template name" for `sovrium init --template`).
 */
function listExampleTemplates(): ReadonlyArray<{ name: string; yamlPath: string }> {
  return readdirSync(TEMPLATES_DIR)
    .filter((entry) => {
      const entryPath = join(TEMPLATES_DIR, entry)
      return statSync(entryPath).isDirectory()
    })
    .map((name) => {
      const yamlCandidate = join(TEMPLATES_DIR, name, 'app.yaml')
      const ymlCandidate = join(TEMPLATES_DIR, name, 'app.yml')
      if (existsSync(yamlCandidate)) return { name, yamlPath: yamlCandidate }
      if (existsSync(ymlCandidate)) return { name, yamlPath: ymlCandidate }
      return { name, yamlPath: '' }
    })
    .filter((entry) => entry.yamlPath !== '')
}

/**
 * E2E Tests for Code Examples in Package
 *
 * Source: docs/user-stories/as-developer/cli/code-examples.md
 */

/**
 * The files a template directory never carries.
 *
 * A template directory is config only: `app.yaml`, `config/`, `seed/`, its
 * `public/` assets and one `template.yaml` of hand-written prose. `sovrium init`
 * renders `CLAUDE.md` and `.env.example` (and `public/README.md` for a website)
 * from the config and that prose. A template is read in the Sovrium repository
 * at `src/templates/<slug>/`. The three Scalingo manifests are never written:
 * Sovrium Cloud (`sovrium deploy`) is the deploy path, and any other host runs
 * the binary with the config.
 */
const HAND_KEPT_WRAPPER_FILES = [
  'README.md',
  'LICENSE',
  'CLAUDE.md',
  '.env.example',
  'scalingo.json',
  '.buildpacks',
  'Procfile',
  join('public', 'README.md'),
] as const

/** The one prose file a template directory keeps, read by `init` and never copied. */
const TEMPLATE_MANIFEST = 'template.yaml'

/** What `init --template` writes into the project beside the template's config. */
const SCAFFOLD_WRITES = ['app.yaml', 'CLAUDE.md', '.env.example', '.gitignore'] as const

/** What `init --template` never writes: a README and licence, the Scalingo trio, the manifest. */
const SCAFFOLD_NEVER_WRITES = [
  'README.md',
  'LICENSE',
  'scalingo.json',
  '.buildpacks',
  'Procfile',
  TEMPLATE_MANIFEST,
] as const

/**
 * The contract `src/templates/catalog.json` owes every template gallery.
 *
 * The desktop start screen, `sovrium templates` and the public website all read
 * the catalog, so this pins what they read from it: a display name, a one-line
 * tagline, and one of the category keys the start screen orders by. The catalog
 * lists every template and nothing else, so no name is kept for an app that is
 * not a template; CLI-EXAMPLES-009 holds it to the template directories.
 */
const GALLERY_CATEGORY_KEYS = [
  'starter',
  'tables',
  'forms',
  'automations',
  'website',
  'workspace',
  'internal',
  'backend',
] as const
const GALLERY_TAGLINE_MAX_LENGTH = 80

type CatalogEntry = { name?: string; description?: string; category?: string }

/** Assert every catalog entry carries what the template gallery reads from it. */
function expectCatalogHonoursGalleryContract(catalog: Record<string, CatalogEntry>): void {
  expect(Object.keys(catalog).length, 'the catalog must list the templates').toBeGreaterThan(0)
  for (const [slug, entry] of Object.entries(catalog)) {
    expect(entry.name?.trim(), `${slug} needs a display name`).toBeTruthy()
    const description = entry.description ?? ''
    expect(description.trim(), `${slug} needs a tagline`).not.toBe('')
    expect(description, `${slug} tagline must be one line`).not.toContain('\n')
    expect(description.length, `${slug} tagline is too long`).toBeLessThanOrEqual(
      GALLERY_TAGLINE_MAX_LENGTH
    )
    expect(GALLERY_CATEGORY_KEYS as ReadonlyArray<string>, slug).toContain(entry.category)
  }
}

test.describe('US-CLI-CODE-EXAMPLES: Code Examples in Package', () => {
  test.describe('Examples Ship with Package', () => {
    test(
      'CLI-EXAMPLES-001: should include src/templates/ directory bundled with CLI',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: The sovrium project root directory
        // WHEN: The src/templates/ directory is inspected
        const dirExists = existsSync(TEMPLATES_DIR)

        // THEN: The src/templates/ directory exists and contains files
        expect(dirExists).toBe(true)
        const files = readdirSync(TEMPLATES_DIR)
        expect(files.length).toBeGreaterThan(0)

        // Verify package.json includes src/templates/ in the files field
        const packageJsonPath = join(process.cwd(), 'package.json')
        const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8'))
        const filesField = packageJson.files as string[] | undefined
        expect(filesField).toBeDefined()
        expect(filesField).toEqual(expect.arrayContaining([expect.stringContaining('templates')]))
      }
    )

    test(
      'CLI-EXAMPLES-002: should make examples accessible from the installed CLI',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: The examples directory in the project (per-template subdirs)
        // WHEN: The example app.yaml files are enumerated
        const templates = listExampleTemplates()

        // THEN: At least one example app.yaml exists and is readable
        expect(templates.length).toBeGreaterThan(0)
        for (const template of templates) {
          const content = readFileSync(template.yamlPath, 'utf-8')
          expect(content.length).toBeGreaterThan(0)
          expect(content).toContain('name:')
        }
      }
    )
  })

  test.describe('Example Index', () => {
    test(
      'CLI-EXAMPLES-003: should include README.md with list of all examples',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: The src/templates/ directory in the package
        const readmePath = join(TEMPLATES_DIR, 'README.md')

        // WHEN: src/templates/README.md is read
        const readmeExists = existsSync(readmePath)
        expect(readmeExists).toBe(true)

        const content = readFileSync(readmePath, 'utf-8')

        // THEN: It contains a list of all available example configurations
        expect(content.length).toBeGreaterThan(0)
        const templates = listExampleTemplates()
        for (const template of templates) {
          expect(content).toContain(template.name)
        }
      }
    )

    test(
      'CLI-EXAMPLES-004: should provide name and one-line description for each example',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: The src/templates/README.md file
        const readmePath = join(TEMPLATES_DIR, 'README.md')
        const content = readFileSync(readmePath, 'utf-8')

        // WHEN: The list of examples is parsed
        const templates = listExampleTemplates()

        // THEN: Each example entry has a name and a one-line description
        for (const template of templates) {
          expect(content).toContain(template.name)
          const lineWithExample = content.split('\n').find((line) => line.includes(template.name))
          expect(lineWithExample).toBeDefined()
          expect(lineWithExample!.length).toBeGreaterThan(template.name.length + 5)
        }
      }
    )
  })

  test.describe('Valid Examples', () => {
    test(
      'CLI-EXAMPLES-005: should pass sovrium validate for all example YAML files',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: All app.yaml files in per-template subdirs under src/templates/
        const templates = listExampleTemplates()
        expect(templates.length).toBeGreaterThan(0)

        // WHEN/THEN: Each example passes validation
        for (const template of templates) {
          const { exitCode, stdout, stderr } = await captureCliCommand('validate', [
            template.yamlPath,
          ])
          expect(exitCode, `Validation failed for ${template.name}: ${stderr}`).toBe(0)
          expect(stdout).toContain('Valid')
        }
      }
    )

    test(
      'CLI-EXAMPLES-006: should run validation against all examples in CI on every release',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: The CI release pipeline configuration
        const ciConfigDir = join(process.cwd(), '.github', 'workflows')
        const ciDirExists = existsSync(ciConfigDir)

        // WHEN: CI workflow files are inspected
        expect(ciDirExists).toBe(true)
        const workflowFiles = readdirSync(ciConfigDir).filter(
          (f) => f.endsWith('.yml') || f.endsWith('.yaml')
        )
        expect(workflowFiles.length).toBeGreaterThan(0)

        // THEN: At least one workflow references example validation
        let foundExampleValidation = false
        for (const file of workflowFiles) {
          const content = readFileSync(join(ciConfigDir, file), 'utf-8')
          if (content.includes('templates') && content.includes('validate')) {
            foundExampleValidation = true
            break
          }
        }
        expect(foundExampleValidation).toBe(true)
      }
    )
  })

  test.describe('Init Integration', () => {
    test(
      'CLI-EXAMPLES-007: should copy files from matching src/templates/ entry with --template flag',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: An empty temp dir and src/templates/hello-world/app.yaml exists
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-example-'))
        const templatePath = join(TEMPLATES_DIR, 'hello-world', 'app.yaml')
        const templateExists = existsSync(templatePath)
        expect(templateExists).toBe(true)

        try {
          // WHEN: sovrium init --template hello-world is executed
          const { exitCode } = await captureCliCommand('init', [
            '--template',
            'hello-world',
            tempDir,
          ])

          // THEN: The app.yaml from src/templates/hello-world/ is copied to the directory
          expect(exitCode).toBe(0)
          const generatedContent = await readFile(join(tempDir, 'app.yaml'), 'utf-8')
          const originalContent = await readFile(templatePath, 'utf-8')

          // Generated file should contain the same configuration as the template
          expect(generatedContent.length).toBeGreaterThan(0)
          expect(generatedContent).toContain(originalContent.split('\n')[0]!)
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-EXAMPLES-008: should list available templates when invalid name provided',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: An empty temporary directory
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-example-'))

        try {
          // WHEN: sovrium init --template nonexistent is executed
          const { exitCode, stderr } = await captureCliCommand('init', [
            '--template',
            'nonexistent',
            tempDir,
          ])

          // THEN: The error message includes a list of available template names
          expect(exitCode).toBe(1)
          expect(stderr).toMatch(/not found|unknown|does not exist/i)

          // The error should list available templates so the user knows what to choose
          const templateNames = listExampleTemplates().map((t) => t.name)
          const mentionsTemplate = templateNames.some((name) => stderr.includes(name))
          expect(mentionsTemplate).toBe(true)
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      }
    )
  })

  test.describe('Config-only Template Directories', () => {
    test(
      'CLI-EXAMPLES-009: every template directory is config-only',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: All per-template subdirs under src/templates/
        const templates = listExampleTemplates()
        expect(templates.length).toBeGreaterThan(0)

        // WHEN: Each template directory is searched for the files init renders
        const kept = templates.flatMap((template) =>
          HAND_KEPT_WRAPPER_FILES.filter((file) =>
            existsSync(join(TEMPLATES_DIR, template.name, file))
          ).map((file) => `${template.name}/${file}`)
        )

        // THEN: None of them is checked in
        expect(kept, `these wrapper files are still checked in:\n${kept.join('\n')}`).toEqual([])

        // AND: POSITIVE CONTROL — every template carries the one prose file the
        // renderers read, so an empty or unreadable tree cannot pass the line above
        const withoutManifest = templates
          .filter((template) => !existsSync(join(TEMPLATES_DIR, template.name, TEMPLATE_MANIFEST)))
          .map((template) => template.name)
        expect(withoutManifest, `these templates have no ${TEMPLATE_MANIFEST}`).toEqual([])

        // AND: The shared machine-readable catalog covers exactly the template set
        const catalog = JSON.parse(
          readFileSync(join(TEMPLATES_DIR, 'catalog.json'), 'utf-8')
        ) as Record<string, { description?: string }>
        const catalogSlugs = Object.keys(catalog).toSorted()
        const templateNames = templates.map((t) => t.name).toSorted()
        expect(catalogSlugs).toEqual(templateNames)
      }
    )

    test(
      'CLI-EXAMPLES-011: should give every catalog.json entry the name, tagline and category the template gallery reads',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: the machine-readable catalog every template gallery is built from
        const catalog = JSON.parse(
          readFileSync(join(TEMPLATES_DIR, 'catalog.json'), 'utf-8')
        ) as Record<string, CatalogEntry>

        // WHEN: each entry is read the way the gallery reads it
        // THEN: every entry carries a display name, a one-line tagline and a
        // known gallery category
        expectCatalogHonoursGalleryContract(catalog)
      }
    )

    test(
      'CLI-EXAMPLES-010: init --template writes CLAUDE.md, .env.example and .gitignore, and no README, LICENSE, Scalingo manifest or template.yaml',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: An empty temp dir and a template whose directory is config only
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-example-'))

        try {
          // WHEN: sovrium init --template crm is executed
          const { exitCode } = await captureCliCommand('init', ['--template', 'crm', tempDir])
          expect(exitCode).toBe(0)

          // THEN: The project gets its config and the files init renders for it
          for (const file of SCAFFOLD_WRITES) {
            expect(existsSync(join(tempDir, file)), `${file} should be scaffolded`).toBe(true)
          }

          // AND: no README or licence, no Scalingo manifest, and not the template's own
          // prose manifest
          for (const file of SCAFFOLD_NEVER_WRITES) {
            expect(existsSync(join(tempDir, file)), `${file} must not be scaffolded`).toBe(false)
          }
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      }
    )
  })

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying the code-examples workflow end-to-end.
  // Each GREEN @spec test is a test.step().
  // FS reads only (no servers).
  // ==========================================================================

  test(
    'CLI-CODE-EXAMPLES-REGRESSION: user can complete full code examples workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)

      await test.step('CLI-EXAMPLES-001: should include src/templates/ directory bundled with CLI', async () => {
        const dirExists = existsSync(TEMPLATES_DIR)
        expect(dirExists).toBe(true)
        const files = readdirSync(TEMPLATES_DIR)
        expect(files.length).toBeGreaterThan(0)

        const packageJsonPath = join(process.cwd(), 'package.json')
        const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf-8'))
        const filesField = packageJson.files as string[] | undefined
        expect(filesField).toBeDefined()
        expect(filesField).toEqual(expect.arrayContaining([expect.stringContaining('templates')]))
      })

      await test.step('CLI-EXAMPLES-002: should make examples accessible from the installed CLI', async () => {
        const templates = listExampleTemplates()
        expect(templates.length).toBeGreaterThan(0)
        for (const template of templates) {
          const content = readFileSync(template.yamlPath, 'utf-8')
          expect(content.length).toBeGreaterThan(0)
          expect(content).toContain('name:')
        }
      })

      await test.step('CLI-EXAMPLES-003: should include README.md with list of all examples', async () => {
        const readmePath = join(TEMPLATES_DIR, 'README.md')
        const readmeExists = existsSync(readmePath)
        expect(readmeExists).toBe(true)

        const content = readFileSync(readmePath, 'utf-8')
        expect(content.length).toBeGreaterThan(0)
        const templates = listExampleTemplates()
        for (const template of templates) {
          expect(content).toContain(template.name)
        }
      })

      await test.step('CLI-EXAMPLES-004: should provide name and one-line description for each example', async () => {
        const readmePath = join(TEMPLATES_DIR, 'README.md')
        const content = readFileSync(readmePath, 'utf-8')
        const templates = listExampleTemplates()

        for (const template of templates) {
          expect(content).toContain(template.name)
          const lineWithExample = content.split('\n').find((line) => line.includes(template.name))
          expect(lineWithExample).toBeDefined()
          expect(lineWithExample!.length).toBeGreaterThan(template.name.length + 5)
        }
      })

      await test.step('CLI-EXAMPLES-005: should pass sovrium validate for all example YAML files', async () => {
        const templates = listExampleTemplates()
        expect(templates.length).toBeGreaterThan(0)

        for (const template of templates) {
          const { exitCode, stdout, stderr } = await captureCliCommand('validate', [
            template.yamlPath,
          ])
          expect(exitCode, `Validation failed for ${template.name}: ${stderr}`).toBe(0)
          expect(stdout).toContain('Valid')
        }
      })

      await test.step('CLI-EXAMPLES-006: should run validation against all examples in CI on every release', async () => {
        const ciConfigDir = join(process.cwd(), '.github', 'workflows')
        const ciDirExists = existsSync(ciConfigDir)
        expect(ciDirExists).toBe(true)
        const workflowFiles = readdirSync(ciConfigDir).filter(
          (f) => f.endsWith('.yml') || f.endsWith('.yaml')
        )
        expect(workflowFiles.length).toBeGreaterThan(0)

        let foundExampleValidation = false
        for (const file of workflowFiles) {
          const content = readFileSync(join(ciConfigDir, file), 'utf-8')
          if (content.includes('templates') && content.includes('validate')) {
            foundExampleValidation = true
            break
          }
        }
        expect(foundExampleValidation).toBe(true)
      })

      await test.step('CLI-EXAMPLES-007: should copy files from matching src/templates/ entry with --template flag', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-example-reg-007-'))
        const templatePath = join(TEMPLATES_DIR, 'hello-world', 'app.yaml')
        expect(existsSync(templatePath)).toBe(true)

        try {
          const { exitCode } = await captureCliCommand('init', [
            '--template',
            'hello-world',
            tempDir,
          ])
          expect(exitCode).toBe(0)
          const generatedContent = await readFile(join(tempDir, 'app.yaml'), 'utf-8')
          const originalContent = await readFile(templatePath, 'utf-8')
          expect(generatedContent.length).toBeGreaterThan(0)
          expect(generatedContent).toContain(originalContent.split('\n')[0]!)
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-EXAMPLES-008: should list available templates when invalid name provided', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-example-reg-008-'))

        try {
          const { exitCode, stderr } = await captureCliCommand('init', [
            '--template',
            'nonexistent',
            tempDir,
          ])
          expect(exitCode).toBe(1)
          expect(stderr).toMatch(/not found|unknown|does not exist/i)

          const templateNames = listExampleTemplates().map((t) => t.name)
          const mentionsTemplate = templateNames.some((name) => stderr.includes(name))
          expect(mentionsTemplate).toBe(true)
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-EXAMPLES-009: every template directory is config-only', async () => {
        const templates = listExampleTemplates()
        expect(templates.length).toBeGreaterThan(0)
        const kept = templates.flatMap((template) =>
          HAND_KEPT_WRAPPER_FILES.filter((file) =>
            existsSync(join(TEMPLATES_DIR, template.name, file))
          ).map((file) => `${template.name}/${file}`)
        )
        expect(kept, `these wrapper files are still checked in:\n${kept.join('\n')}`).toEqual([])
        const withoutManifest = templates
          .filter((template) => !existsSync(join(TEMPLATES_DIR, template.name, TEMPLATE_MANIFEST)))
          .map((template) => template.name)
        expect(withoutManifest, `these templates have no ${TEMPLATE_MANIFEST}`).toEqual([])
        const catalog = JSON.parse(
          readFileSync(join(TEMPLATES_DIR, 'catalog.json'), 'utf-8')
        ) as Record<string, { description?: string }>
        expect(Object.keys(catalog).toSorted()).toEqual(templates.map((t) => t.name).toSorted())
      })

      await test.step('CLI-EXAMPLES-010: init --template writes CLAUDE.md, .env.example and .gitignore, and no README, LICENSE, Scalingo manifest or template.yaml', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-example-reg-010-'))

        try {
          const { exitCode } = await captureCliCommand('init', ['--template', 'crm', tempDir])
          expect(exitCode).toBe(0)
          for (const file of SCAFFOLD_WRITES) {
            expect(existsSync(join(tempDir, file)), `${file} should be scaffolded`).toBe(true)
          }
          for (const file of SCAFFOLD_NEVER_WRITES) {
            expect(existsSync(join(tempDir, file)), `${file} must not be scaffolded`).toBe(false)
          }
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-EXAMPLES-011: should give every catalog.json entry the name, tagline and category the template gallery reads', async () => {
        const catalog = JSON.parse(
          readFileSync(join(TEMPLATES_DIR, 'catalog.json'), 'utf-8')
        ) as Record<string, CatalogEntry>
        expectCatalogHonoursGalleryContract(catalog)
      })
    }
  )
})
