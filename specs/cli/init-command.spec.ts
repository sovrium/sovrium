/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { templatesDir } from '@/specs/fixtures/templates'
import { projectBrief } from '@/specs/helpers/project-notes'

/**
 * E2E Tests for CLI Init Command
 *
 * Source: docs/user-stories/as-developer/cli/init-command.md
 */

const TEMPLATES_DIR = templatesDir()

/**
 * Loose floor on how many slugs each registry must list.
 *
 * A vacuity guard, not a coverage target: three EMPTY sets are trivially
 * identical, so an unreadable `src/templates/` tree, or an `init` refusal whose
 * `Available templates:` line the parse below no longer recognizes, would
 * otherwise turn CLI-INIT-021 into a test that cannot fail. The tree ships well over
 * ten templates; ten leaves room to add or retire templates without touching
 * this number.
 */
const MINIMUM_REGISTERED_TEMPLATES = 10

/**
 * Per-template subdirectories carrying an `app.yaml` (or `app.yml`) — the
 * templates that physically exist. Mirrors `listTemplates()` in
 * `specs/cli/template-claude-bundle.spec.ts`.
 */
function listTemplateDirs(): ReadonlyArray<string> {
  return readdirSync(TEMPLATES_DIR)
    .filter((entry) => statSync(join(TEMPLATES_DIR, entry)).isDirectory())
    .filter(
      (name) =>
        existsSync(join(TEMPLATES_DIR, name, 'app.yaml')) ||
        existsSync(join(TEMPLATES_DIR, name, 'app.yml'))
    )
}

/** Slugs declared in `src/templates/catalog.json` — the publish-side registry. */
function listCatalogSlugs(): ReadonlyArray<string> {
  const catalog = JSON.parse(readFileSync(join(TEMPLATES_DIR, 'catalog.json'), 'utf-8')) as Record<
    string,
    unknown
  >
  return Object.keys(catalog)
}

/** A template name no registry declares, used to make `init` list the ones it accepts. */
const UNKNOWN_TEMPLATE_PROBE = 'no-such-template-cli-init-021'

/**
 * The exact set `--template <slug>` accepts, read from the CLI's own answer.
 *
 * Behavioural rather than structural: `init` is asked for a template that does
 * not exist, and the slugs it lists after `Available templates: ` on stderr are
 * the ones it would scaffold. Reading the binary's answer, not its source,
 * keeps this registry true however `init` derives the list (it reads the
 * embedded `src/templates/catalog.json`), and catches an embedded catalog that
 * drifted from the one on disk.
 *
 * Throws rather than returning `[]` when the refusal changes shape: a silently
 * empty set here is precisely what `MINIMUM_REGISTERED_TEMPLATES` exists as a
 * second line of defence against.
 */
async function listInitAcceptedSlugs(): Promise<ReadonlyArray<string>> {
  const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-021-'))
  try {
    const { exitCode, stderr } = await captureCliCommand('init', [
      '--template',
      UNKNOWN_TEMPLATE_PROBE,
      tempDir,
    ])
    if (exitCode !== 1) {
      throw new Error(
        `init --template ${UNKNOWN_TEMPLATE_PROBE} exited ${exitCode}, expected 1. stderr:\n${stderr}`
      )
    }
    const listed = stderr.match(/Available templates: (.+)/)?.[1]
    if (listed === undefined) {
      throw new Error(
        `init refused ${UNKNOWN_TEMPLATE_PROBE} without an "Available templates:" line. stderr:\n${stderr}`
      )
    }
    return listed
      .split(',')
      .map((slug) => slug.trim())
      .filter((slug) => slug.length > 0)
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
}

interface TemplateRegistry {
  readonly label: string
  readonly slugs: ReadonlyArray<string>
}

/**
 * The three places a template slug must be registered, and what each unlocks.
 *
 * Divergence is not cosmetic. `sovrium templates` is CATALOG-driven, so
 * declaring a slug in `catalog.json` advertises it whether or not `init` can
 * scaffold it. Nothing in the build gates these three lists against each
 * other; this spec is that gate.
 */
async function templateRegistries(): Promise<ReadonlyArray<TemplateRegistry>> {
  return [
    { label: 'src/templates/<slug>/app.yaml (on disk)', slugs: listTemplateDirs() },
    {
      label: 'src/templates/catalog.json (advertised by sovrium templates)',
      slugs: listCatalogSlugs(),
    },
    {
      label: 'sovrium init --template <slug> (accepts)',
      slugs: await listInitAcceptedSlugs(),
    },
  ]
}

/**
 * One line per DIVERGENT slug, naming the registries it is missing from.
 *
 * A bare `toEqual` on two sorted arrays of every slug prints both lists in full and
 * leaves the reader to diff them by eye; this names the offender directly.
 * Returns the empty string when the three registries agree.
 */
function describeRegistryDrift(registries: ReadonlyArray<TemplateRegistry>): string {
  const everySlug = [...new Set(registries.flatMap((registry) => registry.slugs))].toSorted()
  return everySlug
    .flatMap((slug) => {
      const missingFrom = registries.filter((registry) => !registry.slugs.includes(slug))
      if (missingFrom.length === 0) return []
      const presentIn = registries.filter((registry) => registry.slugs.includes(slug))
      return [
        `  ${slug} — registered in [${presentIn.map((r) => r.label).join('; ')}] but MISSING ` +
          `from [${missingFrom.map((r) => r.label).join('; ')}]`,
      ]
    })
    .join('\n')
}

/**
 * CLI-INIT-029: the `sovrium-report-issue` skill a scaffold receives carries the
 * reporting rules, which the brief does not repeat: the feature forms, the
 * Domain and Kind of bug, the Agent brief, the form-only rule and the signature
 * search. A fact counts only inside one block of the skill (text between blank
 * lines), so two unrelated mentions cannot add up to a rule.
 */
function expectReportingRulesInSkill(skill: string): void {
  const blocks = skill.split(/\n\s*\n/)
  const blockWith = (...needles: readonly (string | RegExp)[]): string | undefined =>
    blocks.find((block) =>
      needles.every((needle) =>
        typeof needle === 'string' ? block.includes(needle) : needle.test(block)
      )
    )

  // THEN: a feature idea goes to its own form
  expect(blockWith('sovrium report --feature'), 'a block naming --feature').toBeDefined()

  // AND: the form's two required choices are named together
  expect(blockWith('Domain', 'Kind of bug'), 'a block naming Domain and Kind of bug').toBeDefined()

  // AND: the brief a fix starts from is asked for, with its criteria shape
  expect(blockWith('Agent brief', /Given/), 'a block asking for the Agent brief').toBeDefined()

  // AND: the issue is submitted through the form, never created through the
  // API or `gh issue create` — the rule and its reason in one block
  expect(
    blockWith(/form/i, 'gh issue create', /\bAPI\b/),
    'a block saying to submit through the form, never gh issue create or the API'
  ).toBeDefined()

  // AND: the signature search comes before any new report
  expect(skill).toContain('sig:')
}

/** The `sovrium-report-issue` skill a scaffold in `dir` received. */
async function scaffoldReportIssueSkill(dir: string): Promise<string> {
  return readFile(join(dir, '.claude', 'skills', 'sovrium-report-issue', 'SKILL.md'), 'utf-8')
}

/**
 * The comment block written directly above `# BASE_URL=` in a scaffolded
 * `.env.example`, top line first: every `#` line above it that is not itself a
 * commented-out variable. Throws when the file carries no `# BASE_URL=` line.
 */
function baseUrlNoteLines(envExample: string): ReadonlyArray<string> {
  const lines = envExample.split('\n')
  const at = lines.findIndex((line) => line.startsWith('# BASE_URL='))
  if (at === -1) throw new Error('no `# BASE_URL=` line in the scaffolded .env.example')
  const above = lines.slice(0, at).toReversed()
  const end = above.findIndex((line) => !line.startsWith('#') || /^# ?[A-Z][A-Z0-9_]*=/.test(line))
  return (end === -1 ? above : above.slice(0, end)).toReversed()
}

/**
 * Asserts the note every scaffold shares above `BASE_URL`, starting `offset`
 * lines into the block (a template may lead with a line of its own), and an
 * https example value. Stable phrases only, so a re-wrap does not break it.
 */
function expectSharedBaseUrlNote(envExample: string, offset: number): void {
  const note = baseUrlNoteLines(envExample)
  expect(note[offset]).toContain('The public https address of the app')
  const shared = note.slice(offset).join(' ')
  expect(shared).toContain('links in emails, sign-in callbacks and')
  expect(shared).toContain('the sitemap start with it')
  expect(shared).toContain('A localhost BASE_URL on a server turns off the')
  expect(shared).toContain('(CSRF) check and drops the Secure cookie flag')
  expect(envExample).toMatch(/^# BASE_URL=https:\/\/\S+$/m)
}

/**
 * Asserts the website template's own note above `BASE_URL`: it names the RSS
 * feed the address feeds, and still carries the localhost warning every
 * scaffold owes a server operator. Stable phrases only.
 */
function expectWebsiteBaseUrlNote(envExample: string): void {
  const note = baseUrlNoteLines(envExample).join(' ')
  expect(note).toContain('the RSS feed')
  expect(note).toContain('A localhost BASE_URL on a server turns off the')
  expect(note).toContain('(CSRF) check and drops the Secure cookie flag')
  expect(envExample).toMatch(/^# BASE_URL=https:\/\/\S+$/m)
}

test.describe('US-CLI-INIT-COMMAND: Project Initialization', () => {
  test(
    'CLI-INIT-001: should create app.yaml in the current directory, and in the home directory only when asked with init .',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a fresh terminal opened in the home directory, run from a script
      //         (no terminal to answer a question)
      const homeDir = await mkdtemp(join(tmpdir(), 'sovrium-init-001-home-'))
      // Bun running from source keeps its transpiler cache under HOME (on
      // macOS `~/Library/Caches/bun`); turned off so the folder holds only
      // what `init` writes. The compiled binary keeps no such cache.
      const env = { HOME: homeDir, BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0' }

      try {
        // WHEN: the person types `sovrium init` with no folder name
        const bare = await captureCliCommand('init', [], { cwd: homeDir, env })

        // THEN: nothing lands in the home directory, the command fails, and it
        //       names the command to run instead
        expect(bare.exitCode).not.toBe(0)
        expect(readdirSync(homeDir)).toEqual([])
        expect(`${bare.stdout}${bare.stderr}`).toContain('sovrium init <name>')

        // WHEN: the same thing is asked with a template
        const templated = await captureCliCommand('init', ['--template', 'hello-world'], {
          cwd: homeDir,
          env,
        })

        // THEN: it is refused the same way, and still nothing is written
        expect(templated.exitCode).not.toBe(0)
        expect(readdirSync(homeDir)).toEqual([])

        // WHEN: the person asks for the current folder on purpose
        const explicit = await captureCliCommand('init', ['.'], { cwd: homeDir, env })

        // THEN: it scaffolds there, and the next step is `sovrium dev` with no `cd`
        expect(explicit.exitCode).toBe(0)
        expect(existsSync(join(homeDir, 'app.yaml'))).toBe(true)
        expect(explicit.stdout).toContain('sovrium dev')
        expect(explicit.stdout).not.toMatch(/^\s*cd /m)
      } finally {
        await rm(homeDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-002: should create CLAUDE.md in current directory',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty temporary directory
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-'))

      try {
        // WHEN: sovrium init is executed targeting the directory
        const { exitCode } = await captureCliCommand('init', [tempDir])

        // THEN: CLAUDE.md is created in the directory with project-specific instructions
        expect(exitCode).toBe(0)
        const claudeMdPath = join(tempDir, 'CLAUDE.md')
        const exists = await stat(claudeMdPath)
          .then(() => true)
          .catch(() => false)
        expect(exists).toBe(true)
        const content = await readFile(claudeMdPath, 'utf-8')
        expect(content.length).toBeGreaterThan(0)
        expect(content).toContain('sovrium')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-016: the manual a scaffold points at documents the multi-file config convention and the typed app.ts, the brief names the published index and a page .md form, and the sovrium-app skill names a browser to review the app with',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty temporary directory
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-'))

      try {
        // WHEN: sovrium init is executed targeting the directory, and the two
        //       manual articles its brief leaves the detail to are read
        const { exitCode } = await captureCliCommand('init', [tempDir])
        expect(exitCode).toBe(0)
        const refs = await captureCliCommand('docs', ['configuration/configuration-refs'])
        const typed = await captureCliCommand('docs', ['configuration/configuration-typescript'])
        expect(refs.exitCode, refs.stderr).toBe(0)
        expect(typed.exitCode, typed.stderr).toBe(0)

        // THEN: the refs article carries the split mechanism and its primary rule
        expect(refs.stdout).toContain('$ref')
        expect(refs.stdout).toMatch(/one purpose per file/i)
        // AND: the two shapes, collections one file per entity and singletons
        //      one file each, with representative paths
        expect(refs.stdout.toLowerCase()).toMatch(/singleton/)
        expect(refs.stdout.toLowerCase()).toMatch(/collection/)
        expect(refs.stdout).toMatch(/config\/tables\/[a-z-]+\.yaml/)
        expect(refs.stdout).toMatch(/config\/pages\/[a-z-]+\.yaml/)
        expect(refs.stdout).toMatch(/config\/automations\/[a-z-]+\.yaml/)
        expect(refs.stdout).toMatch(/config\/components\/[a-z-]+\.yaml/)
        // `design`, not `theme`: a config named after the current key is the
        // only one that boots
        expect(refs.stdout).toMatch(/config\/design\.yaml/)
        expect(refs.stdout).not.toMatch(/config\/theme\.yaml/)
        expect(refs.stdout).toMatch(/config\/auth\.yaml/)
        // AND: a file for each member, the first one included
        expect(refs.stdout).toMatch(/one file per member/i)

        // AND: the typed article carries the shape that boots — a type-only
        //      import checked with `satisfies`, never a value import
        expect(typed.stdout).toContain('sovrium types')
        expect(typed.stdout).toContain("import type { AppConfig } from 'sovrium'")
        expect(typed.stdout).toContain('satisfies AppConfig')

        // AND: the brief names the published corpus for a client without a
        //      shell: the index, and a page's raw-markdown form, about 30 times
        //      smaller than its HTML
        const brief = await projectBrief(tempDir)
        expect(brief).toContain('https://sovrium.com/llms.txt')
        expect(brief).toMatch(/https:\/\/sovrium\.com\/[a-z]{2}\/docs\/[a-z0-9-]+\.md\b/)

        // AND: the core skill's browser reference names a browser the AI can
        //      drive to review the running app, Claude in Chrome among them
        const browserLoop = await readFile(
          join(tempDir, '.claude', 'skills', 'sovrium-app', 'references', 'browser-loop.md'),
          'utf-8'
        )
        expect(browserLoop).toContain('claude-in-chrome')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-018: should write the agent skills and the config editor agent file on the bare (no --template) path',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty temporary directory, and a second one holding only what
      //        `sovrium skills` writes on its own
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-'))
      const reference = await mkdtemp(join(tmpdir(), 'sovrium-init-skills-ref-'))

      try {
        // WHEN: sovrium init is executed with no --template
        const { exitCode } = await captureCliCommand('init', [tempDir])
        expect(exitCode).toBe(0)

        // THEN: The binary's skills are written with their manifest, and
        //       `sovrium-app/SKILL.md` is non-empty and opens with frontmatter
        const skillPath = join(tempDir, '.claude', 'skills', 'sovrium-app', 'SKILL.md')
        const content = await readFile(skillPath, 'utf-8')
        expect(content).toMatch(/^---\nname: sovrium-app\n/)
        expect(existsSync(join(tempDir, '.claude', 'skills', '.sovrium-skills.json'))).toBe(true)

        // AND: It is byte-identical to what `sovrium skills` writes — the bare
        //      path and the verb serve one embedded source
        const refresh = await captureCliCommand('skills', [], { cwd: reference })
        expect(refresh.exitCode).toBe(0)
        const written = await readFile(
          join(reference, '.claude', 'skills', 'sovrium-app', 'SKILL.md')
        )
        expect(Buffer.from(content, 'utf-8').equals(written)).toBe(true)

        // AND: The config editor agent file lands beside them, byte-identical to what
        //      `sovrium skills` writes — one source, two projections — and it is the
        //      only file in `.claude/agents/`: there is no per-template agent
        const agent = await readFile(join(tempDir, '.claude', 'agents', 'sovrium-config-editor.md'))
        const refreshed = await readFile(
          join(reference, '.claude', 'agents', 'sovrium-config-editor.md')
        )
        expect(agent.equals(refreshed)).toBe(true)
        expect(agent.toString('utf-8')).toMatch(/^---\nname: sovrium-config-editor\n/)
        expect(readdirSync(join(tempDir, '.claude', 'agents'))).toEqual([
          'sovrium-config-editor.md',
        ])
      } finally {
        await rm(tempDir, { recursive: true, force: true })
        await rm(reference, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-003: should generate app.yaml that passes sovrium validate',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: sovrium init has been executed in an empty directory
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-'))

      try {
        const { exitCode: initExitCode } = await captureCliCommand('init', [tempDir])
        expect(initExitCode).toBe(0)

        // WHEN: sovrium validate is run against the generated app.yaml
        const appYamlPath = join(tempDir, 'app.yaml')
        const { exitCode, stdout } = await captureCliCommand('validate', [appYamlPath])

        // THEN: Validation passes with exit code 0
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-004: should create named directory with sovrium init my-project',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A parent directory where the project does not yet exist
      const parentDir = await mkdtemp(join(tmpdir(), 'sovrium-init-'))
      const projectName = 'my-test-project'
      const projectDir = join(parentDir, projectName)

      try {
        // WHEN: sovrium init my-project is executed
        const { exitCode } = await captureCliCommand('init', [projectDir])

        // THEN: A new directory named my-project is created
        expect(exitCode).toBe(0)
        const dirExists = await stat(projectDir)
          .then((s) => s.isDirectory())
          .catch(() => false)
        expect(dirExists).toBe(true)
      } finally {
        await rm(parentDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-005: should create app.yaml and CLAUDE.md inside new directory',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A parent directory where the project does not yet exist
      const parentDir = await mkdtemp(join(tmpdir(), 'sovrium-init-'))
      const projectName = 'my-test-project'
      const projectDir = join(parentDir, projectName)

      try {
        // WHEN: sovrium init my-project is executed
        const { exitCode } = await captureCliCommand('init', [projectDir])

        // THEN: app.yaml and CLAUDE.md are created inside the my-project directory
        expect(exitCode).toBe(0)
        const appYamlExists = await stat(join(projectDir, 'app.yaml'))
          .then(() => true)
          .catch(() => false)
        const claudeMdExists = await stat(join(projectDir, 'CLAUDE.md'))
          .then(() => true)
          .catch(() => false)
        expect(appYamlExists).toBe(true)
        expect(claudeMdExists).toBe(true)
      } finally {
        await rm(parentDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-006: should print a success message, then the next steps to copy: cd into the folder, quoted and relative, then sovrium dev',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a parent folder to run from, and a home directory elsewhere so
      //         the home-directory guard cannot be what answers
      const parentDir = await mkdtemp(join(tmpdir(), 'sovrium-init-006-'))
      const homeDir = await mkdtemp(join(tmpdir(), 'sovrium-init-006-home-'))
      const env = { HOME: homeDir }

      try {
        // WHEN: a newcomer names a project folder with a space in it
        const named = await captureCliCommand('init', ['projet test'], { cwd: parentDir, env })

        // THEN: the next steps can be pasted as they are: the folder quoted, then
        //       the command the quick start teaches, never `sovrium start`
        expect(named.exitCode).toBe(0)
        expect(named.stdout).toContain('Created')
        expect(named.stdout).toContain("cd 'projet test'")
        expect(named.stdout).toContain('sovrium dev')
        expect(named.stdout).not.toContain('sovrium start')

        // WHEN: a template is scaffolded into a folder given as an absolute path
        const shopDir = join(parentDir, 'my shop')
        const templated = await captureCliCommand('init', [shopDir, '--template', 'hello-world'], {
          cwd: parentDir,
          env,
        })

        // THEN: the same steps follow, with the folder relative to where the
        //       command ran rather than its absolute path
        expect(templated.exitCode).toBe(0)
        expect(templated.stdout).toContain("cd 'my shop'")
        expect(templated.stdout).toContain('sovrium dev')
        expect(templated.stdout).not.toContain(`cd '${shopDir}'`)
        expect(templated.stdout).not.toContain('sovrium start')

        // WHEN: the project is scaffolded into the empty folder the person is in
        const hereDir = join(parentDir, 'already-here')
        await mkdir(hereDir)
        const here = await captureCliCommand('init', [], { cwd: hereDir, env })

        // THEN: it scaffolds there, and the only step left is `sovrium dev`
        expect(here.exitCode).toBe(0)
        expect(existsSync(join(hereDir, 'app.yaml'))).toBe(true)
        expect(here.stdout).toContain('sovrium dev')
        expect(here.stdout).not.toMatch(/^\s*cd /m)
      } finally {
        await rm(parentDir, { recursive: true, force: true })
        await rm(homeDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-007: should exit with error if app.yaml already exists',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A directory that already contains an app.yaml file
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-'))
      await writeFile(join(tempDir, 'app.yaml'), 'name: existing-app', 'utf-8')

      try {
        // WHEN: sovrium init is executed in that directory
        const { exitCode, stderr } = await captureCliCommand('init', [tempDir])

        // THEN: CLI exits with code 1 and reports that app.yaml already exists
        expect(exitCode).toBe(1)
        expect(stderr).toContain('already exists')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-008: should overwrite existing app.yaml with --force flag',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A directory that already contains an app.yaml file
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-'))
      await writeFile(join(tempDir, 'app.yaml'), 'name: old-app', 'utf-8')

      try {
        // WHEN: sovrium init --force is executed in that directory
        const { exitCode } = await captureCliCommand('init', ['--force', tempDir])

        // THEN: The existing app.yaml is overwritten with a fresh template
        expect(exitCode).toBe(0)
        const content = await readFile(join(tempDir, 'app.yaml'), 'utf-8')
        expect(content).not.toContain('old-app')
        expect(content).toContain('name:')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-009: should copy template from src/templates/ directory with --template flag',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty temporary directory and a valid template name
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-'))

      try {
        // WHEN: sovrium init --template hello-world is executed
        const { exitCode } = await captureCliCommand('init', ['--template', 'hello-world', tempDir])

        // THEN: app.yaml is created with content from src/templates/hello-world/app.yaml
        expect(exitCode).toBe(0)
        const content = await readFile(join(tempDir, 'app.yaml'), 'utf-8')
        expect(content.length).toBeGreaterThan(0)

        // The generated file should match the template content
        const templateContent = await readFile(
          join(templatesDir(), 'hello-world', 'app.yaml'),
          'utf-8'
        )
        expect(content).toContain(templateContent.split('\n')[0]!)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-010: should report error for unknown template name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty temporary directory
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-'))

      try {
        // WHEN: sovrium init --template nonexistent-template is executed
        const { exitCode, stderr } = await captureCliCommand('init', [
          '--template',
          'nonexistent-template',
          tempDir,
        ])

        // THEN: CLI exits with code 1 and reports the template was not found
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/not found|unknown|does not exist/i)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-021: every template slug is registered on disk, in catalog.json and among the slugs --template accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the three registries a template slug must appear in — the tree on
      // disk, the publish-side catalog, and the slugs `init --template` accepts
      const registries = await templateRegistries()

      // Positive control: an unreadable tree or an unrecognized `init` refusal
      // must fail HERE, loudly, rather than let three empty sets satisfy
      // the parity assertion below.
      for (const registry of registries) {
        expect(
          registry.slugs.length,
          `${registry.label} lists ${registry.slugs.length} slugs — the read or parse is broken`
        ).toBeGreaterThan(MINIMUM_REGISTERED_TEMPLATES)
      }

      // WHEN: the three slug sets are compared
      const drift = describeRegistryDrift(registries)

      // THEN: they are identical — a slug missing from any one of them ships a
      // broken promise (a published repo nobody can scaffold, a `--template`
      // name with no tree behind it, or a template no user can discover)
      expect(
        drift,
        `Template slug registries disagree. Every slug must be registered in all three:\n${drift}`
      ).toBe('')
    }
  )

  test(
    'CLI-INIT-011: should generate valid config when using --template flag',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: sovrium init --template hello-world has been executed in an empty directory
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-'))

      try {
        const { exitCode: initExitCode } = await captureCliCommand('init', [
          '--template',
          'hello-world',
          tempDir,
        ])
        expect(initExitCode).toBe(0)

        // WHEN: sovrium validate is run against the generated app.yaml
        const appYamlPath = join(tempDir, 'app.yaml')
        const { exitCode, stdout } = await captureCliCommand('validate', [appYamlPath])

        // THEN: Validation passes with exit code 0
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-012: should set name field in generated app.yaml with --name flag',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty temporary directory
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-'))

      try {
        // WHEN: sovrium init --name my-custom-app is executed
        const { exitCode } = await captureCliCommand('init', ['--name', 'my-custom-app', tempDir])

        // THEN: The generated app.yaml contains name: my-custom-app
        expect(exitCode).toBe(0)
        const content = await readFile(join(tempDir, 'app.yaml'), 'utf-8')
        expect(content).toContain('my-custom-app')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-013: should default to directory name if --name not provided',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty temporary directory with a known name
      const parentDir = await mkdtemp(join(tmpdir(), 'sovrium-init-'))
      const projectDir = join(parentDir, 'test-project')

      try {
        // WHEN: sovrium init is executed without --name flag
        const { exitCode } = await captureCliCommand('init', [projectDir])

        // THEN: The generated app.yaml contains the directory name as the app name
        expect(exitCode).toBe(0)
        const content = await readFile(join(projectDir, 'app.yaml'), 'utf-8')
        const dirName = basename(projectDir)
        expect(content).toContain(dirName)
      } finally {
        await rm(parentDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-014: should scaffold a .env.example with essential, eco-default vars',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty temporary directory
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-'))

      try {
        // WHEN: sovrium init is executed
        const { exitCode, stdout } = await captureCliCommand('init', [tempDir])

        // THEN: a .env.example is created and reported
        expect(exitCode).toBe(0)
        expect(stdout).toContain('.env.example')
        const content = await readFile(join(tempDir, '.env.example'), 'utf-8')

        // AND: it documents the essential vars with canonical names
        expect(content).toContain('DATABASE_URL')
        expect(content).toContain('AUTH_SECRET')
        expect(content).toContain('STORAGE_S3_BUCKET')
        // AND: it lists the ECO_* levers the binary actually enforces
        expect(content).toContain('ECO_PAGE_CACHE=on')
        expect(content).toContain('ECO_MODE=balanced')
        expect(content).toContain('ECO_INDEX_HEADER=on')
        // AND: it omits culled vars and legacy aliases
        expect(content).not.toContain('ECO_IMAGE_FORMAT')
        expect(content).not.toContain('ECO_AI_MAX_CARBON_CLASS')
        expect(content).not.toContain('ECO_RETENTION_PURGE_DAYS')
        expect(content).not.toContain('ECO_PAGE_WEIGHT_BUDGET_KB')
        expect(content).not.toMatch(/^# ?S3_BUCKET=/m)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-017: scaffolds a public/ for web-facing templates (additive, never clobbers)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a list of web-facing templates with a user-facing front-end
      // (website / crm / invoicing / social-media / hello-world /
      // projects / order-management). Each should
      // scaffold a public/ next to app.yaml so the convention is immediately
      // discoverable.
      const webTemplates = [
        'website',
        'crm',
        'invoicing',
        'social-media',
        'hello-world',
        'projects',
        'order-management',
      ] as const

      // PART 1: each web template scaffolds public/.gitkeep + public/README.md.
      for (const template of webTemplates) {
        const tempDir = await mkdtemp(join(tmpdir(), `sovrium-init-public-${template}-`))
        try {
          // WHEN: init --template <web-template> is run in an empty directory.
          const { exitCode } = await captureCliCommand('init', ['--template', template, tempDir])
          expect(exitCode).toBe(0)

          // THEN: public/.gitkeep exists (anchors the empty dir in git).
          const gitkeepExists = await stat(join(tempDir, 'public', '.gitkeep'))
            .then(() => true)
            .catch(() => false)
          expect(gitkeepExists).toBe(true)

          // THEN: public/README.md exists and documents the conventions:
          // the blocklist, the anchor-to-app.yaml rule, and the SSR > built-in
          // > publicDir > 404 precedence.
          const readmePath = join(tempDir, 'public', 'README.md')
          const readmeExists = await stat(readmePath)
            .then(() => true)
            .catch(() => false)
          expect(readmeExists).toBe(true)
          const readmeContent = await readFile(readmePath, 'utf-8')
          // Blocklist surface (any single representative pattern is enough to
          // prove the README mentions the blocklist by name).
          expect(readmeContent).toMatch(/blocklist|blockl?isted/i)
          // Anchor-to-app.yaml convention surfaced (rather than CWD).
          expect(readmeContent).toMatch(/app\.yaml/)
          // SSR precedence rule surfaced (publicDir loses to SSR + SEO routes).
          expect(readmeContent).toMatch(/precedence/i)
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      }

      // PART 2: additive contract — init must NOT overwrite a pre-existing
      // public/ (matches the .gitignore / .env.example "additive only" rule).
      const noclobberDir = await mkdtemp(join(tmpdir(), 'sovrium-init-public-noclobber-'))
      const noclobberPublic = join(noclobberDir, 'public')
      // node:fs/promises is already imported as `mkdtemp/readFile/rm/stat/writeFile`;
      // re-import `mkdir` here without touching the file-top import block.
      const { mkdir: mkdirFs } = await import('node:fs/promises')
      await mkdirFs(noclobberPublic, { recursive: true })
      await writeFile(join(noclobberPublic, 'logo.png'), 'preexisting-logo-bytes', 'utf-8')
      await writeFile(join(noclobberPublic, 'README.md'), 'user-authored README\n', 'utf-8')

      try {
        // WHEN: init --template website is run into the populated dir.
        const { exitCode } = await captureCliCommand('init', [
          '--template',
          'website',
          noclobberDir,
        ])
        expect(exitCode).toBe(0)

        // THEN: the pre-existing logo is untouched (byte content preserved).
        const logoContent = await readFile(join(noclobberPublic, 'logo.png'), 'utf-8')
        expect(logoContent).toBe('preexisting-logo-bytes')

        // THEN: the pre-existing README is preserved verbatim — additive
        // contract (same as .gitignore / .env.example).
        const readmeContent = await readFile(join(noclobberPublic, 'README.md'), 'utf-8')
        expect(readmeContent).toBe('user-authored README\n')
      } finally {
        await rm(noclobberDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-015: should not clobber an existing .env.example',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A directory that already contains a .env.example
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-'))
      await writeFile(join(tempDir, '.env.example'), 'CUSTOM_VAR=keepme\n', 'utf-8')

      try {
        // WHEN: sovrium init is executed in that directory
        const { exitCode } = await captureCliCommand('init', [tempDir])

        // THEN: init succeeds and the existing .env.example is preserved verbatim
        expect(exitCode).toBe(0)
        const content = await readFile(join(tempDir, '.env.example'), 'utf-8')
        expect(content).toBe('CUSTOM_VAR=keepme\n')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-019: `init --typescript` scaffolds a typed app.ts and the two files that make it check',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an empty directory.
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-ts-'))
      try {
        // WHEN: init runs with --typescript.
        const { exitCode } = await captureCliCommand('init', [tempDir, '--typescript'])
        expect(exitCode).toBe(0)

        // THEN: a typed config plus the declaration and tsconfig that let it
        // type-check with no package.json and no node_modules.
        expect(existsSync(join(tempDir, 'app.ts'))).toBe(true)
        expect(existsSync(join(tempDir, 'sovrium.d.ts'))).toBe(true)
        expect(existsSync(join(tempDir, 'tsconfig.json'))).toBe(true)

        // AND: NO app.yaml. This is the load-bearing half — config discovery
        // resolves app.yaml before app.ts, so scaffolding both would leave the
        // typed config permanently shadowed and silently unused.
        expect(existsSync(join(tempDir, 'app.yaml'))).toBe(false)

        // AND: the scaffolded config imports types ONLY. A value import is the
        // shape that type-checks and then fails to boot, because the binary
        // leaves bare-package specifiers unresolved while `import type` is
        // erased before it ever looks.
        const appTs = await readFile(join(tempDir, 'app.ts'), 'utf-8')
        expect(appTs).toContain("import type { AppConfig } from 'sovrium'")
        expect(appTs).toContain('satisfies AppConfig')
        expect(appTs).not.toMatch(/^import \{/m)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-020: `init --typescript --template <name>` is refused, naming both flags',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an empty directory.
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-ts-tpl-'))
      try {
        // WHEN: both flags are combined. A template ships its own app.yaml, so
        // honouring both would either overwrite the template's config or leave
        // the typed one shadowed.
        const { exitCode, stderr, stdout } = await captureCliCommand('init', [
          tempDir,
          '--typescript',
          '--template',
          'website',
        ])

        // THEN: refused outright rather than silently picking a winner, and the
        // message names both flags so it reads as operator error, not a bug.
        expect(exitCode).not.toBe(0)
        expect(`${stdout}${stderr}`).toContain('--typescript')
        expect(`${stdout}${stderr}`).toContain('--template')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  // ─── `--git`, and the field-id rule the scaffold has to teach ─────────────
  //
  // ADR-036 D7: the history is engine-owned and works without git, because the
  // desktop app serves people who have never made a commit. `--git` is the convenience
  // for people who HAVE — so a missing `git` costs them that convenience and
  // nothing else, and must not fail the scaffold.

  test(
    'CLI-INIT-022: --git initialises a repository with one Sovrium-authored commit',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an empty target directory on a host that has git
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-git-022-'))

      try {
        // WHEN: init scaffolds with --git
        const { exitCode } = await captureCliCommand('init', ['--git', tempDir])
        expect(exitCode).toBe(0)

        // THEN: a repository exists with exactly one commit, authored by
        // Sovrium. The identity is passed per-invocation rather than read from
        // the user config: a machine that has never run `git config --global
        // user.email` is precisely the machine this flag exists for, and
        // inheriting a missing identity would make the commit fail on it.
        expect(existsSync(join(tempDir, '.git'))).toBe(true)
        const author = execFileSync('git', ['log', '-1', '--pretty=%an <%ae>'], {
          cwd: tempDir,
          encoding: 'utf-8',
        }).trim()
        expect(author).toBe('Sovrium <local@sovrium>')

        const commitCount = execFileSync('git', ['rev-list', '--count', 'HEAD'], {
          cwd: tempDir,
          encoding: 'utf-8',
        }).trim()
        expect(commitCount).toBe('1')

        // AND: the commit carries the config but not the data dir or a secret.
        // The .gitignore init already writes is what makes that true, and this
        // asserts it held FOR THE COMMIT rather than merely existing on disk.
        const tracked = execFileSync('git', ['ls-files'], { cwd: tempDir, encoding: 'utf-8' })
        expect(tracked).toContain('app.yaml')
        expect(tracked).not.toContain('.sovrium/')
        expect(tracked).not.toMatch(/(^|\n)\.env(\n|$)/)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-023: --git on a host without git still scaffolds and says so',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a PATH carrying the bun binary and nothing else, so `git` is
      //        genuinely unresolvable for the child. Shadowing PATH rather than
      //        mocking a lookup is what makes this the real absence the flag has
      //        to survive on a fresh machine.
      const binDir = await mkdtemp(join(tmpdir(), 'sovrium-nogit-bin-'))
      await symlink(process.execPath, join(binDir, 'bun'))
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-git-023-'))

      try {
        // WHEN: init scaffolds with --git
        const { exitCode, stderr } = await captureCliCommand('init', ['--git', tempDir], {
          env: { PATH: binDir },
        })

        // THEN: the scaffold is complete and the run succeeded — a missing git
        // costs a convenience, not the project. Failing the whole scaffold over
        // it would be out of all proportion to the loss, because the history never
        // depended on git in the first place.
        expect(exitCode).toBe(0)
        expect(existsSync(join(tempDir, 'app.yaml'))).toBe(true)
        expect(existsSync(join(tempDir, 'CLAUDE.md'))).toBe(true)

        // AND: no half-made repository, and the user is told why
        expect(existsSync(join(tempDir, '.git'))).toBe(false)
        expect(stderr).toMatch(/git/i)
      } finally {
        await rm(binDir, { recursive: true, force: true })
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-024: the sovrium-data-model skill a scaffold carries states that an omitted field id is assigned by position',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an empty directory, so the skill read below can only be the one
      //         this run wrote
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-024-'))

      try {
        // WHEN: the operator scaffolds a default project into it
        const { exitCode } = await captureCliCommand('init', [tempDir])
        expect(exitCode).toBe(0)
        const content = await readFile(
          join(tempDir, '.claude', 'skills', 'sovrium-data-model', 'SKILL.md'),
          'utf-8'
        )

        // THEN: some line mentioning a field `id` also explains what OMITTING
        // one costs. The co-occurrence is the assertion: a bare substring check
        // for "id" in a multi-kilobyte document is satisfied by any unrelated
        // mention and proves nothing, and the rule only helps if the reason
        // travels with it — an agent told "always set an id" without being told
        // why drops it the first time the instruction is inconvenient.
        const idLines = content.split('\n').filter((line) => /\bid\b/.test(line))
        expect(idLines.length).toBeGreaterThan(0)
        expect(
          idLines.some((line) => /position|omit|next unused|renumber|order/i.test(line)),
          `No line in the scaffolded sovrium-data-model skill explains what omitting a field id costs:\n${idLines.join('\n')}`
        ).toBe(true)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-025: the scaffolded .env.example carries a commented-out speech-to-text block naming every STT_* variable',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty temporary directory
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-'))

      try {
        // WHEN: sovrium init is executed
        const { exitCode } = await captureCliCommand('init', [tempDir])
        expect(exitCode).toBe(0)
        const content = await readFile(join(tempDir, '.env.example'), 'utf-8')

        // THEN: An operator reading the template learns that transcription is
        // configured by its own STT_* block, separate from AI_*, and which
        // variables that block holds
        for (const variable of [
          'STT_PROVIDER',
          'STT_BASE_URL',
          'STT_API_KEY',
          'STT_MODEL',
          'STT_MODEL_FAST',
          'STT_MODEL_ACCURATE',
        ]) {
          expect(content).toMatch(new RegExp(`^# ?${variable}=`, 'm'))
        }

        // AND: Every line of it is commented out, like the AI block — speech
        // stays off until the operator opts in
        expect(content).not.toMatch(/^STT_/m)

        // AND: The provider line names the four supported providers
        const providerLine = content.split('\n').find((line) => /^# ?STT_PROVIDER=/.test(line))
        expect(providerLine).toMatch(/openai-compatible/)
        expect(providerLine).toMatch(/whisper-cpp/)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-026: a bare init writes the same public/README.md a template scaffold gets, with no internal reference in it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two empty directories, and a web-facing template (every
      // web-facing template gets the same public/README.md; hello-world stands
      // for all)
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-public-readme-'))
      const templateDir = await mkdtemp(join(tmpdir(), 'sovrium-init-public-readme-tpl-'))

      try {
        // WHEN: sovrium init runs once with no template and once with
        // --template hello-world — both read through the CLI, never from a
        // file in the template tree
        const { exitCode } = await captureCliCommand('init', [tempDir])
        expect(exitCode).toBe(0)
        const scaffold = await captureCliCommand('init', [
          join(templateDir, 'app'),
          '--template',
          'hello-world',
        ])
        expect(scaffold.exitCode).toBe(0)
        const written = await readFile(join(tempDir, 'public', 'README.md'))
        const shipped = await readFile(join(templateDir, 'app', 'public', 'README.md'))

        // THEN: the two READMEs are the same, byte for byte, so a project
        // reads the same guidance however it was started
        expect(written.toString('utf-8')).toBe(shipped.toString('utf-8'))

        // AND: it names no internal reference — no upper-case hyphenated id of
        // three or more segments, which a stranger's project cannot resolve
        expect(written.toString('utf-8')).not.toMatch(/\b[A-Z]{2,}(?:-[A-Z0-9]+){2,}\b/)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
        await rm(templateDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-027: the scaffolded brief names the sovrium dev loop, and the config-editor agent file beside it says it runs on the session model, how to move small edits to Haiku, and where the decisions register lives',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an empty directory, so the files read below can only be the ones
      //         this run wrote
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-027-'))

      try {
        // WHEN: the operator scaffolds a default project into it
        const { exitCode } = await captureCliCommand('init', [tempDir])
        expect(exitCode).toBe(0)

        // THEN: the brief a client loads names the dev loop as the way to run
        // the app while editing
        expect(await projectBrief(tempDir)).toContain('sovrium dev app.yaml')

        // AND: the config-editor agent file is written where Claude Code reads it
        const agentPath = join(tempDir, '.claude', 'agents', 'sovrium-config-editor.md')
        expect(existsSync(agentPath)).toBe(true)
        const agent = await readFile(agentPath, 'utf-8')

        // AND: it runs on the session's model, and says how to move small edits
        // to Haiku without pinning a model id
        expect(agent).toContain('model: inherit')
        expect(agent).toContain('Haiku')

        // AND: it tells the assistant where the app's architecture decisions live
        expect(agent).toContain('decisions:')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-028: a bare init, the crm template and the website template each write the BASE_URL note directly above it in .env.example, the website note naming its RSS feed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: three empty directories, so each .env.example read below can only
      //         be the one its own run wrote
      const parentDir = await mkdtemp(join(tmpdir(), 'sovrium-init-028-'))

      try {
        // WHEN: the operator scaffolds a bare project, the crm template and the website template
        const bare = await captureCliCommand('init', [join(parentDir, 'bare')])
        const crm = await captureCliCommand('init', [join(parentDir, 'crm'), '--template', 'crm'])
        const website = await captureCliCommand('init', [
          join(parentDir, 'website'),
          '--template',
          'website',
        ])
        expect(bare.exitCode).toBe(0)
        expect(crm.exitCode).toBe(0)
        expect(website.exitCode).toBe(0)

        // THEN: the bare scaffold explains BASE_URL directly above it — what the
        // public address is used for, and what a localhost value costs on a server
        const bareEnv = await readFile(join(parentDir, 'bare', '.env.example'), 'utf-8')
        expectSharedBaseUrlNote(bareEnv, 0)

        // AND: a template scaffold carries the same note
        const crmEnv = await readFile(join(parentDir, 'crm', '.env.example'), 'utf-8')
        expectSharedBaseUrlNote(crmEnv, 0)

        // AND: the website's note names its RSS feed and keeps the localhost warning
        const websiteEnv = await readFile(join(parentDir, 'website', '.env.example'), 'utf-8')
        expectWebsiteBaseUrlNote(websiteEnv)
      } finally {
        await rm(parentDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-029: the reporting rules a scaffold carries live in its sovrium-report-issue skill: the feature forms, the Domain and Kind of bug, the Agent brief, the form-only rule and the signature search',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an empty directory, so the skill read below can only be the one
      //         this run wrote
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-029-'))

      try {
        // WHEN: the operator scaffolds a default project into it
        const { exitCode } = await captureCliCommand('init', [tempDir])
        expect(exitCode).toBe(0)

        // THEN: see expectReportingRulesInSkill
        expectReportingRulesInSkill(await scaffoldReportIssueSkill(tempDir))
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying the init command works end-to-end.
  // Generated from 21 @spec tests - each becomes a test.step() with isolated
  // temp directories (init scaffolds real files; reusing dirs would collide).
  // ==========================================================================

  test(
    'CLI-INIT-REGRESSION: user can complete full init command workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await test.step('CLI-INIT-001: Create app.yaml in the current directory, and in the home directory only with init .', async () => {
        const homeDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-001-home-'))
        // Bun running from source keeps its transpiler cache under HOME (on
        // macOS `~/Library/Caches/bun`); turned off so the folder holds only
        // what `init` writes. The compiled binary keeps no such cache.
        const env = { HOME: homeDir, BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0' }
        try {
          const bare = await captureCliCommand('init', [], { cwd: homeDir, env })
          expect(bare.exitCode).not.toBe(0)
          expect(readdirSync(homeDir)).toEqual([])
          expect(`${bare.stdout}${bare.stderr}`).toContain('sovrium init <name>')

          const templated = await captureCliCommand('init', ['--template', 'hello-world'], {
            cwd: homeDir,
            env,
          })
          expect(templated.exitCode).not.toBe(0)
          expect(readdirSync(homeDir)).toEqual([])

          const explicit = await captureCliCommand('init', ['.'], { cwd: homeDir, env })
          expect(explicit.exitCode).toBe(0)
          expect(existsSync(join(homeDir, 'app.yaml'))).toBe(true)
          expect(explicit.stdout).toContain('sovrium dev')
          expect(explicit.stdout).not.toMatch(/^\s*cd /m)
        } finally {
          await rm(homeDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-002: Create CLAUDE.md in current directory', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-002-'))
        try {
          const { exitCode } = await captureCliCommand('init', [tempDir])
          expect(exitCode).toBe(0)
          const claudeMdPath = join(tempDir, 'CLAUDE.md')
          const exists = await stat(claudeMdPath)
            .then(() => true)
            .catch(() => false)
          expect(exists).toBe(true)
          const content = await readFile(claudeMdPath, 'utf-8')
          expect(content.length).toBeGreaterThan(0)
          expect(content).toContain('sovrium')
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-003: Generated app.yaml passes sovrium validate', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-003-'))
        try {
          const { exitCode: initExitCode } = await captureCliCommand('init', [tempDir])
          expect(initExitCode).toBe(0)
          const appYamlPath = join(tempDir, 'app.yaml')
          const { exitCode, stdout } = await captureCliCommand('validate', [appYamlPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-004: Create named directory with sovrium init my-project', async () => {
        const parentDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-004-'))
        const projectDir = join(parentDir, 'my-test-project')
        try {
          const { exitCode } = await captureCliCommand('init', [projectDir])
          expect(exitCode).toBe(0)
          const dirExists = await stat(projectDir)
            .then((s) => s.isDirectory())
            .catch(() => false)
          expect(dirExists).toBe(true)
        } finally {
          await rm(parentDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-005: Create app.yaml and CLAUDE.md inside new directory', async () => {
        const parentDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-005-'))
        const projectDir = join(parentDir, 'my-test-project')
        try {
          const { exitCode } = await captureCliCommand('init', [projectDir])
          expect(exitCode).toBe(0)
          const appYamlExists = await stat(join(projectDir, 'app.yaml'))
            .then(() => true)
            .catch(() => false)
          const claudeMdExists = await stat(join(projectDir, 'CLAUDE.md'))
            .then(() => true)
            .catch(() => false)
          expect(appYamlExists).toBe(true)
          expect(claudeMdExists).toBe(true)
        } finally {
          await rm(parentDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-006: Print the next steps to copy: cd quoted and relative, then sovrium dev', async () => {
        const parentDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-006-'))
        const homeDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-006-home-'))
        const env = { HOME: homeDir }
        try {
          const named = await captureCliCommand('init', ['projet test'], { cwd: parentDir, env })
          expect(named.exitCode).toBe(0)
          expect(named.stdout).toContain('Created')
          expect(named.stdout).toContain("cd 'projet test'")
          expect(named.stdout).toContain('sovrium dev')
          expect(named.stdout).not.toContain('sovrium start')

          const shopDir = join(parentDir, 'my shop')
          const templated = await captureCliCommand(
            'init',
            [shopDir, '--template', 'hello-world'],
            { cwd: parentDir, env }
          )
          expect(templated.exitCode).toBe(0)
          expect(templated.stdout).toContain("cd 'my shop'")
          expect(templated.stdout).toContain('sovrium dev')
          expect(templated.stdout).not.toContain(`cd '${shopDir}'`)
          expect(templated.stdout).not.toContain('sovrium start')

          const hereDir = join(parentDir, 'already-here')
          await mkdir(hereDir)
          const here = await captureCliCommand('init', [], { cwd: hereDir, env })
          expect(here.exitCode).toBe(0)
          expect(existsSync(join(hereDir, 'app.yaml'))).toBe(true)
          expect(here.stdout).toContain('sovrium dev')
          expect(here.stdout).not.toMatch(/^\s*cd /m)
        } finally {
          await rm(parentDir, { recursive: true, force: true })
          await rm(homeDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-007: Exit with error if app.yaml already exists', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-007-'))
        await writeFile(join(tempDir, 'app.yaml'), 'name: existing-app', 'utf-8')
        try {
          const { exitCode, stderr } = await captureCliCommand('init', [tempDir])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('already exists')
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-008: Overwrite existing app.yaml with --force flag', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-008-'))
        await writeFile(join(tempDir, 'app.yaml'), 'name: old-app', 'utf-8')
        try {
          const { exitCode } = await captureCliCommand('init', ['--force', tempDir])
          expect(exitCode).toBe(0)
          const content = await readFile(join(tempDir, 'app.yaml'), 'utf-8')
          expect(content).not.toContain('old-app')
          expect(content).toContain('name:')
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-009: Copy template from src/templates/ directory with --template flag', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-009-'))
        try {
          const { exitCode } = await captureCliCommand('init', [
            '--template',
            'hello-world',
            tempDir,
          ])
          expect(exitCode).toBe(0)
          const content = await readFile(join(tempDir, 'app.yaml'), 'utf-8')
          expect(content.length).toBeGreaterThan(0)
          const templateContent = await readFile(
            join(templatesDir(), 'hello-world', 'app.yaml'),
            'utf-8'
          )
          expect(content).toContain(templateContent.split('\n')[0]!)
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-010: Report error for unknown template name', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-010-'))
        try {
          const { exitCode, stderr } = await captureCliCommand('init', [
            '--template',
            'nonexistent-template',
            tempDir,
          ])
          expect(exitCode).toBe(1)
          expect(stderr).toMatch(/not found|unknown|does not exist/i)
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-011: Generate valid config when using --template flag', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-011-'))
        try {
          const { exitCode: initExitCode } = await captureCliCommand('init', [
            '--template',
            'hello-world',
            tempDir,
          ])
          expect(initExitCode).toBe(0)
          const appYamlPath = join(tempDir, 'app.yaml')
          const { exitCode, stdout } = await captureCliCommand('validate', [appYamlPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-012: Set name field in generated app.yaml with --name flag', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-012-'))
        try {
          const { exitCode } = await captureCliCommand('init', ['--name', 'my-custom-app', tempDir])
          expect(exitCode).toBe(0)
          const content = await readFile(join(tempDir, 'app.yaml'), 'utf-8')
          expect(content).toContain('my-custom-app')
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-013: Default to directory name if --name not provided', async () => {
        const parentDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-013-'))
        const projectDir = join(parentDir, 'test-project')
        try {
          const { exitCode } = await captureCliCommand('init', [projectDir])
          expect(exitCode).toBe(0)
          const content = await readFile(join(projectDir, 'app.yaml'), 'utf-8')
          const dirName = basename(projectDir)
          expect(content).toContain(dirName)
        } finally {
          await rm(parentDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-014: Scaffold a .env.example with essential, eco-default vars', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-014-'))
        try {
          const { exitCode } = await captureCliCommand('init', [tempDir])
          expect(exitCode).toBe(0)
          const content = await readFile(join(tempDir, '.env.example'), 'utf-8')
          expect(content).toContain('DATABASE_URL')
          expect(content).toContain('AUTH_SECRET')
          expect(content).toContain('STORAGE_S3_BUCKET')
          expect(content).toContain('ECO_PAGE_CACHE=on')
          expect(content).toContain('ECO_MODE=balanced')
          expect(content).not.toContain('ECO_IMAGE_FORMAT')
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-015: Do not clobber an existing .env.example', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-015-'))
        await writeFile(join(tempDir, '.env.example'), 'CUSTOM_VAR=keepme\n', 'utf-8')
        try {
          const { exitCode } = await captureCliCommand('init', [tempDir])
          expect(exitCode).toBe(0)
          const content = await readFile(join(tempDir, '.env.example'), 'utf-8')
          expect(content).toBe('CUSTOM_VAR=keepme\n')
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-017: Scaffolds public/ for web-facing templates (additive, never clobbers)', async () => {
        // PART 1: each web template scaffolds public/.gitkeep + public/README.md.
        const webTemplates = [
          'website',
          'crm',
          'invoicing',
          'social-media',
          'hello-world',
          'projects',
          'order-management',
        ] as const
        for (const template of webTemplates) {
          const tempDir = await mkdtemp(join(tmpdir(), `sovrium-init-reg-017-${template}-`))
          try {
            const { exitCode } = await captureCliCommand('init', ['--template', template, tempDir])
            expect(exitCode).toBe(0)
            const gitkeepExists = await stat(join(tempDir, 'public', '.gitkeep'))
              .then(() => true)
              .catch(() => false)
            expect(gitkeepExists).toBe(true)
            const readmeContent = await readFile(join(tempDir, 'public', 'README.md'), 'utf-8')
            expect(readmeContent).toMatch(/blocklist|blockl?isted/i)
            expect(readmeContent).toMatch(/app\.yaml/)
            expect(readmeContent).toMatch(/precedence/i)
          } finally {
            await rm(tempDir, { recursive: true, force: true })
          }
        }

        // PART 2: additive — init does NOT overwrite a pre-existing public/.
        const noclobberDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-017-noclobber-'))
        const noclobberPublic = join(noclobberDir, 'public')
        const { mkdir: mkdirFs } = await import('node:fs/promises')
        await mkdirFs(noclobberPublic, { recursive: true })
        await writeFile(join(noclobberPublic, 'logo.png'), 'preexisting-logo-bytes', 'utf-8')
        await writeFile(join(noclobberPublic, 'README.md'), 'user-authored README\n', 'utf-8')
        try {
          const { exitCode } = await captureCliCommand('init', [
            '--template',
            'website',
            noclobberDir,
          ])
          expect(exitCode).toBe(0)
          const logoContent = await readFile(join(noclobberPublic, 'logo.png'), 'utf-8')
          expect(logoContent).toBe('preexisting-logo-bytes')
          const readmeContent = await readFile(join(noclobberPublic, 'README.md'), 'utf-8')
          expect(readmeContent).toBe('user-authored README\n')
        } finally {
          await rm(noclobberDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-016: the manual a scaffold points at documents the multi-file config convention and the typed app.ts, the brief names the published index and a page .md form, and the sovrium-app skill names a browser to review the app with', async () => {
        // GIVEN: An empty temporary directory
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-'))

        try {
          // WHEN: sovrium init is executed targeting the directory, and the two
          //       manual articles its brief leaves the detail to are read
          const { exitCode } = await captureCliCommand('init', [tempDir])
          expect(exitCode).toBe(0)
          const refs = await captureCliCommand('docs', ['configuration/configuration-refs'])
          const typed = await captureCliCommand('docs', ['configuration/configuration-typescript'])
          expect(refs.exitCode, refs.stderr).toBe(0)
          expect(typed.exitCode, typed.stderr).toBe(0)

          // THEN: the refs article carries the split mechanism and its primary rule
          expect(refs.stdout).toContain('$ref')
          expect(refs.stdout).toMatch(/one purpose per file/i)
          // AND: the two shapes, collections one file per entity and singletons
          //      one file each, with representative paths
          expect(refs.stdout.toLowerCase()).toMatch(/singleton/)
          expect(refs.stdout.toLowerCase()).toMatch(/collection/)
          expect(refs.stdout).toMatch(/config\/tables\/[a-z-]+\.yaml/)
          expect(refs.stdout).toMatch(/config\/pages\/[a-z-]+\.yaml/)
          expect(refs.stdout).toMatch(/config\/automations\/[a-z-]+\.yaml/)
          expect(refs.stdout).toMatch(/config\/components\/[a-z-]+\.yaml/)
          // `design`, not `theme`: a config named after the current key is the
          // only one that boots
          expect(refs.stdout).toMatch(/config\/design\.yaml/)
          expect(refs.stdout).not.toMatch(/config\/theme\.yaml/)
          expect(refs.stdout).toMatch(/config\/auth\.yaml/)
          // AND: a file for each member, the first one included
          expect(refs.stdout).toMatch(/one file per member/i)

          // AND: the typed article carries the shape that boots — a type-only
          //      import checked with `satisfies`, never a value import
          expect(typed.stdout).toContain('sovrium types')
          expect(typed.stdout).toContain("import type { AppConfig } from 'sovrium'")
          expect(typed.stdout).toContain('satisfies AppConfig')

          // AND: the brief names the published corpus for a client without a
          //      shell: the index, and a page's raw-markdown form, about 30 times
          //      smaller than its HTML
          const brief = await projectBrief(tempDir)
          expect(brief).toContain('https://sovrium.com/llms.txt')
          expect(brief).toMatch(/https:\/\/sovrium\.com\/[a-z]{2}\/docs\/[a-z0-9-]+\.md\b/)

          // AND: the core skill's browser reference names a browser the AI can
          //      drive to review the running app, Claude in Chrome among them
          const browserLoop = await readFile(
            join(tempDir, '.claude', 'skills', 'sovrium-app', 'references', 'browser-loop.md'),
            'utf-8'
          )
          expect(browserLoop).toContain('claude-in-chrome')
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      // ----------------------------------------------------------------------
      // TYPED-CONFIG PATH (--typescript). A distinct scaffold branch: it emits
      // app.ts instead of app.yaml, and refuses to combine with --template.
      // ----------------------------------------------------------------------

      await test.step('CLI-INIT-019: `init --typescript` scaffolds a typed app.ts and the two files that make it check', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-019-'))
        try {
          const { exitCode } = await captureCliCommand('init', [tempDir, '--typescript'])
          expect(exitCode).toBe(0)

          // The typed config plus the declaration and tsconfig that let it
          // type-check with no package.json and no node_modules.
          expect(existsSync(join(tempDir, 'app.ts'))).toBe(true)
          expect(existsSync(join(tempDir, 'sovrium.d.ts'))).toBe(true)
          expect(existsSync(join(tempDir, 'tsconfig.json'))).toBe(true)

          // NO app.yaml — config discovery resolves app.yaml before app.ts, so
          // scaffolding both would leave the typed config permanently shadowed.
          expect(existsSync(join(tempDir, 'app.yaml'))).toBe(false)

          // Types-only import. A value import type-checks and then fails to
          // boot, because the binary leaves bare-package specifiers unresolved
          // while `import type` is erased before it ever looks.
          const appTs = await readFile(join(tempDir, 'app.ts'), 'utf-8')
          expect(appTs).toContain("import type { AppConfig } from 'sovrium'")
          expect(appTs).toContain('satisfies AppConfig')
          expect(appTs).not.toMatch(/^import \{/m)
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-020: `init --typescript --template <name>` is refused, naming both flags', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-020-'))
        try {
          // A template ships its own app.yaml, so honouring both would either
          // overwrite the template's config or leave the typed one shadowed.
          const { exitCode, stderr, stdout } = await captureCliCommand('init', [
            tempDir,
            '--typescript',
            '--template',
            'website',
          ])

          // Refused outright rather than silently picking a winner, and the
          // message names both flags so it reads as operator error, not a bug.
          expect(exitCode).not.toBe(0)
          expect(`${stdout}${stderr}`).toContain('--typescript')
          expect(`${stdout}${stderr}`).toContain('--template')
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-021: src/templates/, catalog.json and init --template register the same slugs', async () => {
        const registries = await templateRegistries()

        for (const registry of registries) {
          expect(
            registry.slugs.length,
            `${registry.label} lists ${registry.slugs.length} slugs — the read or parse is broken`
          ).toBeGreaterThan(MINIMUM_REGISTERED_TEMPLATES)
        }

        const drift = describeRegistryDrift(registries)
        expect(
          drift,
          `Template slug registries disagree. Every slug must be registered in all three:\n${drift}`
        ).toBe('')
      })

      {
        await test.step('CLI-INIT-REGRESSION-2: a scaffold can carry its own repository, and teaches the field-id rule either way — CLI-INIT-022: --git lands one Sovrium-authored commit', async () => {
          const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-022-'))
          try {
            const { exitCode } = await captureCliCommand('init', ['--git', tempDir])
            expect(exitCode).toBe(0)
            expect(existsSync(join(tempDir, '.git'))).toBe(true)
            const author = execFileSync('git', ['log', '-1', '--pretty=%an <%ae>'], {
              cwd: tempDir,
              encoding: 'utf-8',
            }).trim()
            expect(author).toBe('Sovrium <local@sovrium>')
            const tracked = execFileSync('git', ['ls-files'], { cwd: tempDir, encoding: 'utf-8' })
            expect(tracked).toContain('app.yaml')
            expect(tracked).not.toContain('.sovrium/')
          } finally {
            await rm(tempDir, { recursive: true, force: true })
          }
        })

        await test.step('CLI-INIT-023: a host without git still scaffolds', async () => {
          const binDir = await mkdtemp(join(tmpdir(), 'sovrium-nogit-bin-reg-'))
          await symlink(process.execPath, join(binDir, 'bun'))
          const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-023-'))
          try {
            const { exitCode, stderr } = await captureCliCommand('init', ['--git', tempDir], {
              env: { PATH: binDir },
            })
            expect(exitCode).toBe(0)
            expect(existsSync(join(tempDir, 'app.yaml'))).toBe(true)
            expect(existsSync(join(tempDir, '.git'))).toBe(false)
            expect(stderr).toMatch(/git/i)
          } finally {
            await rm(binDir, { recursive: true, force: true })
            await rm(tempDir, { recursive: true, force: true })
          }
        })

        await test.step('CLI-INIT-024: the scaffolded sovrium-data-model skill explains what omitting a field id costs', async () => {
          const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-024-'))
          try {
            const { exitCode } = await captureCliCommand('init', [tempDir])
            expect(exitCode).toBe(0)
            const content = await readFile(
              join(tempDir, '.claude', 'skills', 'sovrium-data-model', 'SKILL.md'),
              'utf-8'
            )
            const idLines = content.split('\n').filter((line) => /\bid\b/.test(line))
            expect(
              idLines.some((line) => /position|omit|next unused|renumber|order/i.test(line))
            ).toBe(true)
          } finally {
            await rm(tempDir, { recursive: true, force: true })
          }
        })
      }

      {
        await test.step('CLI-INIT-REGRESSION-3: the scaffolded .env.example documents speech-to-text — CLI-INIT-025: the .env.example carries a commented-out STT_* block', async () => {
          const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-025-'))
          try {
            const { exitCode } = await captureCliCommand('init', [tempDir])
            expect(exitCode).toBe(0)
            const content = await readFile(join(tempDir, '.env.example'), 'utf-8')
            expect(content).toMatch(/^# ?STT_PROVIDER=/m)
            expect(content).toMatch(/^# ?STT_MODEL_FAST=/m)
            expect(content).not.toMatch(/^STT_/m)
          } finally {
            await rm(tempDir, { recursive: true, force: true })
          }
        })
      }

      {
        await test.step('CLI-INIT-REGRESSION-4: a bare scaffold carries the binary agent skills — CLI-INIT-018: Write the agent skills and the agent file on the bare (no --template) path', async () => {
          const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-018-'))
          const reference = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-018-ref-'))
          try {
            const { exitCode } = await captureCliCommand('init', [tempDir])
            expect(exitCode).toBe(0)
            const content = await readFile(
              join(tempDir, '.claude', 'skills', 'sovrium-app', 'SKILL.md')
            )
            expect((await captureCliCommand('skills', [], { cwd: reference })).exitCode).toBe(0)
            const written = await readFile(
              join(reference, '.claude', 'skills', 'sovrium-app', 'SKILL.md')
            )
            expect(content.equals(written)).toBe(true)
            const agent = await readFile(
              join(tempDir, '.claude', 'agents', 'sovrium-config-editor.md')
            )
            expect(
              agent.equals(
                await readFile(join(reference, '.claude', 'agents', 'sovrium-config-editor.md'))
              )
            ).toBe(true)
            expect(readdirSync(join(tempDir, '.claude', 'agents'))).toEqual([
              'sovrium-config-editor.md',
            ])
          } finally {
            await rm(tempDir, { recursive: true, force: true })
            await rm(reference, { recursive: true, force: true })
          }
        })
      }

      {
        await test.step('CLI-INIT-REGRESSION-5: a bare scaffold explains its public folder as a template does — CLI-INIT-026: the bare public/README.md is the template scaffold one', async () => {
          const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-026-'))
          const templateDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-026-tpl-'))
          try {
            const { exitCode } = await captureCliCommand('init', [tempDir])
            expect(exitCode).toBe(0)
            const scaffold = await captureCliCommand('init', [
              join(templateDir, 'app'),
              '--template',
              'hello-world',
            ])
            expect(scaffold.exitCode).toBe(0)
            const written = await readFile(join(tempDir, 'public', 'README.md'), 'utf-8')
            const shipped = await readFile(join(templateDir, 'app', 'public', 'README.md'), 'utf-8')
            expect(written).toBe(shipped)
            expect(written).not.toMatch(/\b[A-Z]{2,}(?:-[A-Z0-9]+){2,}\b/)
          } finally {
            await rm(tempDir, { recursive: true, force: true })
            await rm(templateDir, { recursive: true, force: true })
          }
        })
      }

      await test.step('CLI-INIT-027: the scaffolded brief names sovrium dev, and the agent file its model, Haiku and the decisions register', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-027-'))
        try {
          const { exitCode } = await captureCliCommand('init', [tempDir])
          expect(exitCode).toBe(0)
          expect(await projectBrief(tempDir)).toContain('sovrium dev app.yaml')
          const agent = await readFile(
            join(tempDir, '.claude', 'agents', 'sovrium-config-editor.md'),
            'utf-8'
          )
          expect(agent).toContain('model: inherit')
          expect(agent).toContain('Haiku')
          expect(agent).toContain('decisions:')
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-028: bare, crm and website scaffolds write the BASE_URL note directly above it', async () => {
        const parentDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-028-'))
        try {
          for (const [dir, args] of [
            ['bare', []],
            ['crm', ['--template', 'crm']],
            ['website', ['--template', 'website']],
          ] as const) {
            const { exitCode } = await captureCliCommand('init', [join(parentDir, dir), ...args])
            expect(exitCode).toBe(0)
          }
          expectSharedBaseUrlNote(
            await readFile(join(parentDir, 'bare', '.env.example'), 'utf-8'),
            0
          )
          expectSharedBaseUrlNote(
            await readFile(join(parentDir, 'crm', '.env.example'), 'utf-8'),
            0
          )
          expectWebsiteBaseUrlNote(
            await readFile(join(parentDir, 'website', '.env.example'), 'utf-8')
          )
        } finally {
          await rm(parentDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-INIT-029: the scaffolded sovrium-report-issue skill carries the reporting rules', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-init-reg-029-'))
        try {
          const { exitCode } = await captureCliCommand('init', [tempDir])
          expect(exitCode).toBe(0)
          expectReportingRulesInSkill(await scaffoldReportIssueSkill(tempDir))
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })
    }
  )
})
