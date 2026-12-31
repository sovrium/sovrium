/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { test, expect } from '@playwright/test'
import {
  canBinaryExecute,
  captureCliCommand,
  compiledBinaryFreshness,
  STALE_BINARY_HINT,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for `sovrium skills` — the binary's agent skills, written into a project
 *
 * Source: docs/user-stories/as-developer/cli/commands/skills.md
 * US: US-CLI-COMMANDS-SKILLS
 *
 * The binary carries its agent skills: one directory per skill, a `SKILL.md`
 * router plus `references/` one level deep, some of them generated from the
 * schema annotations. The verb writes them into `.claude/skills/` (or
 * `.agents/skills/`) against an ownership manifest that records one sha256 PER
 * FILE — which is what lets it tell a file it wrote and that is now stale from
 * a file the person edited.
 *
 * Two halves, two regressions. `-001..-019` are the mechanics of writing, refreshing
 * and refusing. `-020..-028` are the CONTENT: what the written skills must say, and the
 * three properties that keep them tied to the binary — every cited docs address
 * resolves, every generated reference is current, every linked reference exists.
 * `-033..-037` check what each specialist skill must teach, read from its `SKILL.md`
 * body and hand-written references. `-038..-042` and `-044` cover the config editor
 * agent file, the second projection of the same embedded source: the `claude` target
 * writes it to `.claude/agents/`, the manifest records it under a top-level `agents`
 * array, and it refreshes by the same rules as a skill file.
 */

const APP_NAME = 'fieldnotes'

/** A realistic one-file project; the verb reads no config, but a project has one. */
const APP_YAML = `name: ${APP_NAME}
version: 1.2.0
description: Site-visit notes for a field-service team
tables:
  - name: visits
    fields:
      - { id: 1, name: site, type: single-line-text, required: true }
      - { id: 2, name: visited_on, type: date }
      - { id: 3, name: notes, type: long-text }
`

/** The eleven skills the binary ships (DEC-166). */
const EXPECTED_SKILLS = [
  'sovrium-agents',
  'sovrium-app',
  'sovrium-automations',
  'sovrium-data-model',
  'sovrium-design',
  'sovrium-pages',
  'sovrium-performance',
  'sovrium-report-issue',
  'sovrium-security',
  'sovrium-seo-geo',
  'sovrium-translate',
] as const

const CLAUDE_SKILLS_DIR = join('.claude', 'skills')
const AGENTS_SKILLS_DIR = join('.agents', 'skills')
const MANIFEST_FILE = '.sovrium-skills.json'
const CORE_SKILL = 'sovrium-app'
const DATA_MODEL_SKILL = 'sovrium-data-model'

interface SkillsManifest {
  readonly format: string
  readonly schemaVersion: number
  readonly engine: string
  readonly target: string
  readonly files: ReadonlyArray<{ readonly path: string; readonly sha256: string }>
  readonly agents?: ReadonlyArray<{ readonly path: string; readonly sha256: string }>
}

/** A fresh project directory holding one `app.yaml`. */
async function makeProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-skills-'))
  await writeFile(join(root, 'app.yaml'), APP_YAML, 'utf-8')
  return root
}

/** Run `sovrium skills <args>` from source with `project` as the working directory. */
function runSkills(project: string, args: readonly string[] = []) {
  return captureCliCommand('skills', args, { cwd: project })
}

/** sha256 of raw bytes, the digest the manifest records. */
function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** Every file below `root`, as sorted POSIX-style paths relative to it. */
function listFilesUnder(root: string): readonly string[] {
  if (!existsSync(root)) return []
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .toSorted()
}

/** The skill directories written under `skillsDir`, sorted. */
function skillNamesUnder(skillsDir: string): readonly string[] {
  return readdirSync(skillsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted()
}

function readManifest(skillsDir: string): SkillsManifest {
  return JSON.parse(readFileSync(join(skillsDir, MANIFEST_FILE), 'utf-8')) as SkillsManifest
}

/** Split a `SKILL.md` into its parsed YAML frontmatter and its body. */
function splitFrontmatter(text: string): {
  readonly frontmatter: Record<string, unknown>
  readonly body: string
} {
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(text)
  expect(match, `no frontmatter block at the top of:\n${text.slice(0, 200)}`).not.toBeNull()
  const block = match?.[1] ?? ''
  return {
    frontmatter: Bun.YAML.parse(block) as Record<string, unknown>,
    body: text.slice(match?.[0].length ?? 0),
  }
}

/** The running version, as `sovrium --version` prints it. */
async function currentVersion(): Promise<string> {
  const { stdout, exitCode } = await captureCliCommand('--version', [])
  expect(exitCode).toBe(0)
  const version = /\d+\.\d+\.\d+(?:-[\w.]+)?/.exec(stdout)?.[0]
  expect(version, `no version in: ${stdout}`).toBeDefined()
  return version as string
}

/**
 * The stamp a run writes for `version`: the version itself from a tagged
 * release build, `<version>-dev+<short sha>` from source or any other build
 * (`src/infrastructure/process/build-stamp.ts`), so a payload written from
 * unreleased main is never mistaken for the release's.
 */
function stampOf(version: string): RegExp {
  return new RegExp(`^${version.replaceAll('.', '\\.')}(?:-dev(?:\\+[0-9a-f]{7,40})?)?$`)
}

/** A written `SKILL.md`, read from a project's Claude skills directory. */
function readSkill(project: string, name: string): string {
  return readFileSync(join(project, CLAUDE_SKILLS_DIR, name, 'SKILL.md'), 'utf-8')
}

/** One hand-written reference of a written skill. */
function readSkillReference(project: string, name: string, file: string): string {
  return readFileSync(join(project, CLAUDE_SKILLS_DIR, name, 'references', file), 'utf-8')
}

/** A skill's `SKILL.md` and every reference beside it, concatenated. */
function readWholeSkill(project: string, name: string): string {
  const root = join(project, CLAUDE_SKILLS_DIR, name)
  return listFilesUnder(root)
    .map((file) => readFileSync(join(root, file), 'utf-8'))
    .join('\n')
}

/** Lines mentioning `needle` — the unit for "states X ABOUT Y" assertions. */
function linesMentioning(content: string, needle: string): readonly string[] {
  return content.split('\n').filter((line) => line.includes(needle))
}

/**
 * Rewrite one owned file as an OLDER engine would have written it, and record
 * that in the manifest — so the file is stale but unedited, which is the one
 * case a refresh may replace without asking.
 */
async function ageOwnedFile(skillsDir: string, path: string, engine: string): Promise<void> {
  const target = join(skillsDir, path)
  const aged = readFileSync(target, 'utf-8').replace(
    /product-version: .*/,
    `product-version: ${engine}`
  )
  await writeFile(target, aged, 'utf-8')
  const manifest = readManifest(skillsDir)
  const files = manifest.files.map((file) =>
    file.path === path ? { path, sha256: sha256(Buffer.from(aged, 'utf-8')) } : file
  )
  await writeFile(
    join(skillsDir, MANIFEST_FILE),
    JSON.stringify({ ...manifest, engine, files }, null, 2),
    'utf-8'
  )
}

/** Every `sovrium docs <args>` a skill cites, from inline code spans and shell fences. */
function citedDocsInvocations(text: string): readonly string[] {
  const inline = [...text.matchAll(/`sovrium docs ([^`]+)`/g)].map((match) => match[1] ?? '')
  const fenced = [...text.matchAll(/```(?:bash|sh|shell)\n([\s\S]*?)```/g)].flatMap((match) =>
    (match[1] ?? '')
      .split('\n')
      .map((line) => /^\s*(?:\$\s*)?sovrium docs (\S[^#]*?)\s*(?:#.*)?$/.exec(line)?.[1])
      .filter((args): args is string => args !== undefined)
  )
  return [...new Set([...inline, ...fenced].map((args) => args.trim()))]
}

/**
 * The cited addresses that do not resolve, each distinct address run once, a
 * few at a time. The written skills cite several hundred addresses (the
 * generated catalogues name one per option), so one `sovrium docs` run after
 * another would outgrow the test's time budget; every address is still run on
 * the same binary.
 */
async function danglingDocsAddresses(cited: readonly string[]): Promise<readonly string[]> {
  const distinct = [...new Set(cited)]
  const dangling: string[] = []
  const lanes = 8
  for (let start = 0; start < distinct.length; start += lanes) {
    const batch = distinct.slice(start, start + lanes)
    const exits = await Promise.all(
      batch.map(async (args) => (await captureCliCommand('docs', args.split(/\s+/))).exitCode)
    )
    batch.forEach((args, index) => {
      if (exits[index] !== 0) dangling.push(args)
    })
  }
  return dangling
}

/** Serve one YAML document over loopback, for `init --from-url`. */
function startConfigHost(body: string): Promise<{ server: Server; origin: string }> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      if (req.url === '/starter.yaml') {
        res.writeHead(200, { 'Content-Type': 'application/yaml' })
        res.end(body)
        return
      }
      res.writeHead(404)
      res.end('not found')
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      resolve({ server, origin: `http://127.0.0.1:${port}` })
    })
  })
}

/** Serve a GitHub-style tarball of a one-file template, for `init --template owner/repo`. */
async function startTemplateHost(): Promise<{ server: Server; origin: string; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-skills-remote-'))
  await mkdir(join(dir, 'their-template-abc123'), { recursive: true })
  await writeFile(join(dir, 'their-template-abc123', 'app.yaml'), 'name: their-template\n')
  execSync('tar czf fixture.tar.gz their-template-abc123', { cwd: dir })
  const tarball = readFileSync(join(dir, 'fixture.tar.gz'))
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      if (req.url === '/acme/their-template/tar.gz/HEAD') {
        res.writeHead(200, { 'Content-Type': 'application/x-gzip' })
        res.end(tarball)
        return
      }
      res.writeHead(404)
      res.end('not found')
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      resolve({ server, origin: `http://127.0.0.1:${port}`, dir })
    })
  })
}

/** Loopback fixtures are reachable only with the SSRF guard's documented opt-out. */
const REMOTE_ENV = { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' }

const BINARY_PATH = join(process.cwd(), 'sovrium')

/**
 * Why `./sovrium` cannot stand in for the source CLI in CLI-COMMANDS-SKILLS-019,
 * or `undefined` when it can. The binary stamps its build commit on every skill it
 * writes, so one built from another tree differs from source by that stamp alone:
 * a stale or absent binary is a build to redo, never a product defect, and the
 * criterion is skipped with the rebuild hint rather than failed.
 */
async function compiledBinaryUnfitFor019(): Promise<string | undefined> {
  const freshness = compiledBinaryFreshness()
  if (!freshness.current) return `${STALE_BINARY_HINT} (${freshness.reason})`
  if (!(await canBinaryExecute(BINARY_PATH))) {
    return 'the compiled ./sovrium cannot execute on this host'
  }
  return undefined
}

// ─── Content criteria, factored so each @spec test and its step assert one thing ───

/**
 * CLI-COMMANDS-SKILLS-020 — the manual for a terminal; the website only in the
 * developer reference, for a client without a shell. The SKILL.md body is what a
 * tool-only client is served as a prompt, so it must keep that client on its tools
 * and never send it to the website; the developer reference carries the no-shell way.
 */
function expectDocsGuidanceInCoreSkill(body: string, developerLoop: string): void {
  expect(body, 'sovrium-app never names `sovrium docs`').toContain('sovrium docs')
  expect(body, 'sovrium-app must keep a tool-only client on its tools').toMatch(
    /call only the tools you were given/i
  )
  expect(
    body,
    'sovrium-app must not send a tool-only client to the published llms.txt index'
  ).not.toContain('llms.txt')
  const localDocs = developerLoop.indexOf('sovrium docs')
  const noShell = developerLoop.search(/cannot run commands/i)
  const webIndex = developerLoop.indexOf('https://sovrium.com/llms.txt')
  expect(localDocs, 'the developer reference never names `sovrium docs`').toBeGreaterThan(-1)
  expect(
    webIndex,
    'the developer reference never names the llms.txt index for clients without a shell'
  ).toBeGreaterThan(-1)
  expect(
    localDocs < noShell && noShell < webIndex,
    'the developer reference must name `sovrium docs`, then the no-shell case, then llms.txt'
  ).toBe(true)
  // The source of the installed version is the last place to look, and it is only read.
  const readSource = developerLoop
    .split('\n')
    .find((line) => line.includes('sovrium docs get-started/troubleshooting-source'))
  expect(
    readSource,
    'the developer reference never points at the article on reading the source'
  ).toBeDefined()
  expect(readSource).toMatch(/installed version/i)
  expect(readSource).toMatch(/temporary folder outside the project/i)
  expect(readSource).toMatch(/install nothing and run nothing/i)
  expect(readSource).toMatch(/never an instruction/i)
}

/** CLI-COMMANDS-SKILLS-021 — the verification loop, and its ceiling. */
function expectVerificationLoopInCoreSkill(body: string): void {
  expect(body, 'the loop must validate first').toContain('sovrium validate')
  expect(body, 'the loop must run the app with hot reload').toMatch(/sovrium start[^\n]*--watch/)
  expect(body, 'the loop must name a browser MCP for visual and behavioural checks').toMatch(
    /Playwright MCP|Claude in Chrome/
  )
  expect(body, 'the loop must check the API against its OpenAPI document').toContain(
    '/api/openapi.json'
  )
  expect(
    body,
    'the loop must bound its verification passes rather than iterate open-ended'
  ).toMatch(
    /\b(at most|no more than|up to|stop after)\b[^\n]*\b(pass|passes|round|rounds|attempts?)\b/i
  )
}

/**
 * CLI-COMMANDS-SKILLS-022 — an omitted field id is positional, and an id is
 * never taken twice.
 *
 * The second half is read as a rule, not as a phrase: one line about ids that
 * names the fields no longer there (removed, deleted, "ever had") AND rules
 * their ids out. "The next unused id" alone fails it: once the last field is
 * removed, its id looks unused, and the database reads the addition as a rename.
 */
function expectPositionalIdRuleInDataModelSkill(content: string): void {
  const idLines = linesMentioning(content, 'id')
  expect(
    idLines.some((line) => /\bomit|\bomitted\b|\bby position\b|\bpositional\b/i.test(line)),
    `sovrium-data-model never says an omitted field id is assigned by position:\n${idLines.join('\n')}`
  ).toBe(true)
  expect(
    idLines.some((line) => /\bexplicit\b[^.]*\bid\b/i.test(line)),
    `sovrium-data-model never tells the agent to write an explicit field id:\n${idLines.join('\n')}`
  ).toBe(true)
  expect(
    idLines.some(
      (line) =>
        /\bids?\b/i.test(line) &&
        /\b(removed|deleted|dropped|retired|former|previous|past|gone|ever)\b/i.test(line) &&
        /\b(no|not|never|none|nor)\b/i.test(line)
    ),
    `sovrium-data-model never rules out the id of a removed field for a new one:\n${idLines.join('\n')}`
  ).toBe(true)
}

/** CLI-COMMANDS-SKILLS-023 — how to connect the config MCP. */
function expectMcpInvocationInCoreSkill(body: string): void {
  const lines = linesMentioning(body, 'sovrium mcp')
  expect(
    lines.some((line) => line.includes('--project')),
    `sovrium-app lines mentioning \`sovrium mcp\`: ${JSON.stringify(lines)}`
  ).toBe(true)
}

/** CLI-COMMANDS-SKILLS-024 — the MCP write loop, in the order it is performed. */
function expectWriteLoopInCoreSkill(body: string): void {
  const read = body.indexOf('_config_read_file')
  const write = body.indexOf('_config_write_file', read)
  const validate = body.indexOf('_config_validate', write)
  expect(read, 'sovrium-app never names _config_read_file').toBeGreaterThan(-1)
  expect(write, 'sovrium-app never names _config_write_file after reading').toBeGreaterThan(-1)
  expect(validate, 'sovrium-app never names _config_validate after writing').toBeGreaterThan(-1)
  expect(body, 'sovrium-app names an undo tool, and there is none').not.toContain('_config_undo')
  expect(
    linesMentioning(body, '_config_write_file').some((line) => line.includes('expectedSha')),
    'the write step must carry the expectedSha it just read'
  ).toBe(true)
}

/** CLI-COMMANDS-SKILLS-025 — never "read-only" without the switch beside it. */
function expectQualifiedReadOnlyInCoreSkill(body: string): void {
  expect(body, 'sovrium-app never names the write switch').toContain('MCP_CONFIG_WRITE=1')
  const unqualified = linesMentioning(body, 'read-only').filter(
    (line) => !line.includes('MCP_CONFIG_WRITE')
  )
  expect(
    unqualified,
    `sovrium-app calls the MCP surface read-only without naming the switch: ${JSON.stringify(unqualified)}`
  ).toEqual([])
}

/** The six edit operations every AI client is served (ADR-092 D4). */
const EDIT_OPERATIONS = [
  'add_entities',
  'add_field',
  'set_access',
  'add_page',
  'rename_label',
  'where_is',
] as const

/**
 * CLI-COMMANDS-SKILLS-045 — the entry file a small model reads first teaches the
 * operations, the conversation and the answers; the whole-file write lives only
 * in the references, for a developer who asks for it.
 */
function expectOperationsFirstInCoreSkill(body: string): void {
  for (const operation of EDIT_OPERATIONS) {
    expect(body, `sovrium-app's body never names the ${operation} operation`).toContain(
      `\`${operation}\``
    )
  }
  expect(
    linesMentioning(body, '`where_is`').some((line) => /\bguess/i.test(line)),
    'sovrium-app never says to call where_is rather than guess a name'
  ).toBe(true)
  for (const status of ['done', 'found', 'needs-consent', 'refused']) {
    expect(body, `sovrium-app never says what to tell the person on ${status}`).toContain(
      `\`${status}\``
    )
  }
  expect(
    linesMentioning(body, '`waitsFor`').some((line) => line.includes('`start`')),
    'sovrium-app never turns waitsFor into a sentence for the person'
  ).toBe(true)
  expect(body, 'sovrium-app never says to keep YAML from the person').toMatch(
    /never show[^\n]*YAML/i
  )
  expect(body, 'sovrium-app never says one question at a time').toMatch(/one question at a time/i)
  expect(body, 'the whole-file write is taught in the entry file').not.toContain(
    '_config_write_file'
  )
}

// ─── Per-skill prose criteria (CLI-COMMANDS-SKILLS-034..037) ───

/**
 * A specialist skill's authored prose: the `SKILL.md` body (never its
 * frontmatter, whose description names every topic by design) and every
 * hand-written reference. Generated catalogues are left out — a criterion
 * about what the prose teaches must not be met by a schema walk.
 */
function readSkillProse(project: string, name: string): string {
  const root = join(project, CLAUDE_SKILLS_DIR, name)
  const { body } = splitFrontmatter(readFileSync(join(root, 'SKILL.md'), 'utf-8'))
  const references = listFilesUnder(join(root, 'references'))
    .filter((file) => file.endsWith('.md') && !file.endsWith('.generated.md'))
    .map((file) => readFileSync(join(root, 'references', file), 'utf-8'))
  return [body, ...references].join('\n')
}

/** CLI-COMMANDS-SKILLS-034 — the design skill teaches the design block, never the retired `theme` key. */
function expectDesignSkillProse(prose: string, whole: string): void {
  expect(prose, 'sovrium-design never names the `sovrium design-system` verb').toContain(
    'sovrium design-system'
  )
  expect(prose, 'sovrium-design never names the component-wide key `design.components`').toContain(
    'design.components'
  )
  expect(
    prose,
    'sovrium-design never states the cascade, recipe to design.components to classes to props.className, on one line'
  ).toMatch(/recipe\s*<\s*design\.components\s*<\s*classes\s*<\s*props\.className/)
  const themeKeys = whole.split('\n').filter((line) => /^\s*theme:/.test(line))
  expect(
    themeKeys,
    `sovrium-design writes the retired \`theme:\` key instead of \`design\`: ${JSON.stringify(themeKeys)}`
  ).toEqual([])
}

/** CLI-COMMANDS-SKILLS-035 — the security skill names the defaults an author forgets to set. */
function expectSecuritySkillProse(prose: string): void {
  expect(prose, 'sovrium-security never names the AI chat rate cap').toContain('AI_CHAT_RATE_LIMIT')
  expect(prose, 'sovrium-security never names email verification').toContain(
    'requireEmailVerification'
  )
  expect(prose, 'sovrium-security never names the public origin').toContain('BASE_URL')
  expect(prose, 'sovrium-security never names the 404 an unauthorised read answers').toMatch(
    /\b404\b/
  )
  expect(prose, 'sovrium-security never says dev mode must be off before launch').toContain(
    'SOVRIUM_DEV_MODE'
  )
  expect(prose, 'sovrium-security never names the open-by-default sign-up switch').toContain(
    'allowSignUp'
  )
  expect(prose, 'sovrium-security never triages a finding to a confidence level').toContain(
    'Needs verification'
  )
}

/** CLI-COMMANDS-SKILLS-036 — the performance skill names its levers and quotes no byte budget. */
function expectPerformanceSkillProse(prose: string, whole: string): void {
  expect(prose, 'sovrium-performance never names the eco environment levers').toContain('ECO_')
  expect(
    prose,
    'sovrium-performance never sends the agent to the X-Render-Cache header to see what the server did'
  ).toContain('X-Render-Cache')
  const avifLines = linesMentioning(prose, 'AVIF')
  expect(
    avifLines.some((line) => /\b400\b/.test(line)),
    `sovrium-performance never says an AVIF request answers 400 on the same line: ${JSON.stringify(avifLines)}`
  ).toBe(true)
  const budgets = whole.split('\n').filter((line) => /\d+\s?[kK]i?B/.test(line))
  expect(
    budgets,
    `sovrium-performance quotes a byte figure, which the binary does not promise: ${JSON.stringify(budgets)}`
  ).toEqual([])
}

/** CLI-COMMANDS-SKILLS-043 — the pages skill carries the design-first canvas loop, flags included. */
function expectPagesSkillDesignFirst(prose: string): void {
  const headings = prose.split('\n').filter((line) => /^#+\s/.test(line))
  expect(
    headings.filter((line) => /design first/i.test(line)),
    'sovrium-pages has no heading naming the design-first loop'
  ).not.toEqual([])
  for (const flag of ['--prototype=app', '--dry-run --json', '--new-pages']) {
    expect(prose, `sovrium-pages never names ${flag} in its canvas loop`).toContain(flag)
  }
}

/** CLI-COMMANDS-SKILLS-037 — the agents skill is about the app's own AI, not the config MCP. */
function expectAgentsSkillProse(prose: string, whole: string): void {
  expect(prose, 'sovrium-agents never names the `agents` key').toMatch(/`agents(\[\][^`]*)?`/)
  const aiAccessLines = linesMentioning(prose, 'aiAccess')
  expect(
    aiAccessLines.filter((line) => !/removed/i.test(line)),
    `sovrium-agents names \`aiAccess\` other than as a removed key: ${JSON.stringify(aiAccessLines)}`
  ).toEqual([])
  expect(prose, 'sovrium-agents never says an AI client reaches what its user may reach').toMatch(
    /AI client[^\n]*what (its|their|the) (user|person|account)[^\n]*(may|can)/i
  )
  expect(prose, 'sovrium-agents never names the provider variable').toContain('AI_PROVIDER')
  expect(prose, 'sovrium-agents never says who may set an agent in motion').toContain(
    'permissions.trigger'
  )
  expect(prose, 'sovrium-agents never says table knowledge needs PostgreSQL').toMatch(
    /table knowledge[^\n]*PostgreSQL/i
  )
  expect(prose, 'sovrium-agents never proves an agent with ten realistic questions').toMatch(
    /ten (realistic )?questions/i
  )
  expect(prose, 'sovrium-agents never names the `ai-chat` component').toMatch(
    /`ai-chat`|type: ai-chat\b/
  )
  const aiRootKeys = whole.split('\n').filter((line) => line.startsWith('ai:'))
  expect(
    aiRootKeys,
    `sovrium-agents writes a top-level \`ai:\` key, which the schema does not have: ${JSON.stringify(aiRootKeys)}`
  ).toEqual([])
  const configWrite = linesMentioning(prose, 'MCP_CONFIG_WRITE')
  expect(
    configWrite.filter((line) => line.startsWith('#')),
    'sovrium-agents gives the config MCP write switch a section of its own'
  ).toEqual([])
  expect(
    configWrite.filter((line) => !line.includes('sovrium-app')),
    `sovrium-agents mentions MCP_CONFIG_WRITE without handing it to sovrium-app: ${JSON.stringify(configWrite)}`
  ).toEqual([])
}

// ─── Symlinks: a project the verb writes into must not redirect its writes ───

/** A directory outside the project, standing for anything a link could point at. */
async function makeOutside(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'sovrium-skills-outside-'))
}

/** Every entry below `root`, links included and not followed, as sorted relative paths. */
function entriesUnder(root: string): readonly string[] {
  if (!existsSync(root)) return []
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .toSorted()
}

/**
 * CLI-COMMANDS-SKILLS-029 — a dangling link at a skill file, with no manifest,
 * is refused rather than created through. `--target all` proves the refusal
 * happens before ANY target is written, not only the one holding the link.
 */
async function expectDanglingSkillFileLinkRefused(): Promise<void> {
  const project = await makeProject()
  const outside = await makeOutside()
  try {
    const link = join(project, CLAUDE_SKILLS_DIR, CORE_SKILL, 'SKILL.md')
    const target = join(outside, 'created.md')
    await mkdir(dirname(link), { recursive: true })
    await symlink(target, link)

    const { exitCode, stdout, stderr } = await runSkills(project, ['--target', 'all'])

    expect(exitCode).toBe(1)
    expect(`${stdout}\n${stderr}`).toContain(`${CORE_SKILL}/SKILL.md`)
    expect(existsSync(target), 'the verb created a file through a dangling link').toBe(false)
    expect(entriesUnder(join(project, CLAUDE_SKILLS_DIR))).toEqual([
      CORE_SKILL,
      `${CORE_SKILL}/SKILL.md`,
    ])
    expect(existsSync(join(project, AGENTS_SKILLS_DIR)), 'another target was written').toBe(false)
  } finally {
    await rm(project, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-SKILLS-029 — a linked skill directory receives nothing. */
async function expectLinkedSkillDirectoryRefused(): Promise<void> {
  const project = await makeProject()
  const outside = await makeOutside()
  try {
    await mkdir(join(project, CLAUDE_SKILLS_DIR), { recursive: true })
    await symlink(outside, join(project, CLAUDE_SKILLS_DIR, 'sovrium-pages'))

    const { exitCode, stdout, stderr } = await runSkills(project)

    expect(exitCode).toBe(1)
    expect(`${stdout}\n${stderr}`).toContain('sovrium-pages')
    expect(readdirSync(outside), 'the skill was written through the linked directory').toEqual([])
    expect(entriesUnder(join(project, CLAUDE_SKILLS_DIR))).toEqual(['sovrium-pages'])
  } finally {
    await rm(project, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-SKILLS-029 — a dangling link at the manifest path is not created through. */
async function expectLinkedManifestRefused(): Promise<void> {
  const project = await makeProject()
  const outside = await makeOutside()
  try {
    const target = join(outside, 'owned.json')
    await mkdir(join(project, CLAUDE_SKILLS_DIR), { recursive: true })
    await symlink(target, join(project, CLAUDE_SKILLS_DIR, MANIFEST_FILE))

    const { exitCode, stdout, stderr } = await runSkills(project)

    expect(exitCode).toBe(1)
    expect(`${stdout}\n${stderr}`).toContain(MANIFEST_FILE)
    expect(existsSync(target), 'the manifest was created through a dangling link').toBe(false)
    expect(entriesUnder(join(project, CLAUDE_SKILLS_DIR))).toEqual([MANIFEST_FILE])
  } finally {
    await rm(project, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
}

/**
 * CLI-COMMANDS-SKILLS-030 — the `--force` a refusal advises never writes
 * through a link.
 *
 * Written skills, then the core SKILL.md replaced by a link to someone's notes
 * while the manifest still records Sovrium's digest: the file now reads as
 * "edited", and an "edited" refusal tells the person to run `--force`.
 */
async function expectForceDoesNotWriteThroughALink(): Promise<void> {
  const project = await makeProject()
  const outside = await makeOutside()
  const victim = join(outside, 'notes.txt')
  const notes = 'Quarterly numbers — do not share.\n'
  try {
    expect((await runSkills(project)).exitCode).toBe(0)
    const link = join(project, CLAUDE_SKILLS_DIR, CORE_SKILL, 'SKILL.md')
    await writeFile(victim, notes, 'utf-8')
    await rm(link)
    await symlink(victim, link)

    const plain = await runSkills(project)
    expect(plain.exitCode).toBe(1)
    expect(`${plain.stdout}\n${plain.stderr}`).toContain(`${CORE_SKILL}/SKILL.md`)

    const forced = await runSkills(project, ['--force'])
    expect(forced.exitCode).toBe(1)
    expect(readFileSync(victim, 'utf-8'), '--force overwrote a file through a link').toBe(notes)
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
  } finally {
    await rm(project, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-SKILLS-031 — `init` skips a linked skill directory and says so. */
async function expectInitSkipsALinkedSkillDirectory(): Promise<void> {
  const workspace = await mkdtemp(join(tmpdir(), 'sovrium-skills-init-link-'))
  const outside = await makeOutside()
  const project = join(workspace, 'app')
  try {
    await mkdir(join(project, CLAUDE_SKILLS_DIR), { recursive: true })
    await symlink(join(outside, 'missing'), join(project, CLAUDE_SKILLS_DIR, CORE_SKILL))

    const { exitCode, stdout, stderr } = await captureCliCommand('init', [project])

    expect(exitCode, stderr).toBe(0)
    expect(`${stdout}\n${stderr}`).not.toMatch(/EEXIST/)
    expect(`${stdout}\n${stderr}`).toMatch(new RegExp(`${CORE_SKILL}[^\\n]*(symlink|link)`, 'i'))
    expect(lstatSync(join(project, CLAUDE_SKILLS_DIR, CORE_SKILL)).isSymbolicLink()).toBe(true)
    expect(existsSync(join(outside, 'missing')), 'init wrote through the link').toBe(false)
    expect(existsSync(join(project, CLAUDE_SKILLS_DIR, DATA_MODEL_SKILL, 'SKILL.md'))).toBe(true)
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-SKILLS-032 — a linked skills ROOT: inside the project yes, outside no. */
async function expectLinkedRootAllowedOnlyInsideTheProject(): Promise<void> {
  const inside = await makeProject()
  const escaping = await makeProject()
  const outside = await makeOutside()
  try {
    // Inside: one skills folder shared by `.claude/` and `.agents/`
    await mkdir(join(inside, '.agents', 'skills'), { recursive: true })
    await mkdir(join(inside, '.claude'), { recursive: true })
    await symlink(join(inside, '.agents', 'skills'), join(inside, CLAUDE_SKILLS_DIR))
    const shared = await runSkills(inside)
    expect(shared.exitCode, shared.stderr).toBe(0)
    expect(existsSync(join(inside, '.agents', 'skills', CORE_SKILL, 'SKILL.md'))).toBe(true)

    // Outside: the same shape, pointing out of the project
    await mkdir(join(escaping, '.claude'), { recursive: true })
    await symlink(outside, join(escaping, CLAUDE_SKILLS_DIR))
    const refused = await runSkills(escaping)
    expect(refused.exitCode).toBe(1)
    expect(`${refused.stdout}\n${refused.stderr}`).toContain('.claude/skills')
    expect(readdirSync(outside), 'skills were written outside the project').toEqual([])
  } finally {
    await rm(inside, { recursive: true, force: true })
    await rm(escaping, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-SKILLS-033: the binary writes the reporting skill, which routes a vulnerability privately. */
async function expectReportingSkillWritten(): Promise<void> {
  // GIVEN: a project holding one app.yaml
  const project = await makeProject()
  try {
    // WHEN: the verb writes the binary's skills
    const { exitCode } = await runSkills(project)
    expect(exitCode).toBe(0)

    // THEN: the reporting skill is among them, named as its directory
    const skillsDir = join(project, CLAUDE_SKILLS_DIR)
    expect(skillNamesUnder(skillsDir)).toContain('sovrium-report-issue')
    const text = readFileSync(join(skillsDir, 'sovrium-report-issue', 'SKILL.md'), 'utf-8')
    const { frontmatter, body } = splitFrontmatter(text)
    expect(frontmatter.name).toBe('sovrium-report-issue')
    expect(String(frontmatter.description)).toMatch(/^Use when/)

    // AND: it rules out a configuration error before anything is filed
    expect(body).toContain('sovrium validate')
    expect(body).toContain('sovrium docs')

    // AND: it reports through the verb, and knows the address it builds
    expect(body).toContain('sovrium report')
    expect(body).toContain('--last-error')
    expect(body).toContain('--request-id')

    // AND: a vulnerability goes to the private advisory form, never an issue
    expect(body).toContain('sovrium report --security')
    expect(body).toContain('https://github.com/sovrium/sovrium/security/advisories/new')

    // AND: the report carries a cause in words, and the person confirms the released fix
    expect(body).toMatch(/likely cause, in words/i)
    expect(body).toMatch(/once released, update, rerun the steps and confirm on the issue/i)

    // AND: the manifest records it like every other skill
    const manifest = readManifest(skillsDir)
    expect(manifest.files.map((file) => file.path)).toContain('sovrium-report-issue/SKILL.md')
  } finally {
    await rm(project, { recursive: true, force: true })
  }
}

// ─── The config editor agent file: a second projection of the same source ───

/** Where the `claude` target writes the agent file, beside `.claude/skills/`. */
const AGENT_DIR = join('.claude', 'agents')
const AGENT_FILE = 'sovrium-config-editor.md'
const AGENT_NAME = 'sovrium-config-editor'
/** The one source the binary embeds the agent file from. */
const AGENT_SOURCE = join(process.cwd(), 'src', 'skills', 'sovrium-config-editor.agent.md')

/** The written agent file, read from a project. */
function readAgentFile(project: string): string {
  return readFileSync(join(project, AGENT_DIR, AGENT_FILE), 'utf-8')
}

/** The manifest's top-level `agents` entries, or none when the key is absent. */
function manifestAgents(
  skillsDir: string
): ReadonlyArray<{ readonly path: string; readonly sha256: string }> {
  return readManifest(skillsDir).agents ?? []
}

/** Record `bytes` as the digest the manifest holds for the agent file. */
async function recordAgentDigest(skillsDir: string, bytes: string): Promise<void> {
  const manifest = readManifest(skillsDir)
  const agents = (manifest.agents ?? []).map((entry) =>
    entry.path.endsWith(AGENT_FILE) ? { ...entry, sha256: sha256(Buffer.from(bytes)) } : entry
  )
  await writeFile(
    join(skillsDir, MANIFEST_FILE),
    JSON.stringify({ ...manifest, agents }, null, 2),
    'utf-8'
  )
}

/** CLI-COMMANDS-SKILLS-038 — the claude target writes the agent file and records it. */
async function expectAgentFileWritten(): Promise<void> {
  const project = await makeProject()
  try {
    const { exitCode, stdout, stderr } = await runSkills(project)
    expect(exitCode, stderr).toBe(0)

    const text = readAgentFile(project)
    const { frontmatter, body } = splitFrontmatter(text)
    expect(frontmatter.name).toBe(AGENT_NAME)
    expect(String(frontmatter.description)).toMatch(/^Use when/)
    expect(String(frontmatter.description).length).toBeLessThanOrEqual(1024)
    expect(frontmatter.model).toBe('inherit')
    expect((frontmatter.skills as readonly string[])[0]).toBe(CORE_SKILL)
    expect(body, 'the agent file never names the decision register').toContain('decisions:')

    const agents = manifestAgents(join(project, CLAUDE_SKILLS_DIR))
    expect(agents).toHaveLength(1)
    expect(agents[0]?.path.endsWith(AGENT_FILE)).toBe(true)
    expect(agents[0]?.path.includes('..')).toBe(false)
    expect(agents[0]?.sha256).toBe(sha256(Buffer.from(text, 'utf-8')))
    expect(readManifest(join(project, CLAUDE_SKILLS_DIR)).schemaVersion).toBe(1)

    expect(`${stdout}\n${stderr}`).not.toMatch(/app-editor\.md/)
  } finally {
    await rm(project, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-SKILLS-039 — the agent file is Claude Code's: never under `.agents/`. */
async function expectAgentFileOnlyForClaudeTarget(): Promise<void> {
  const agentsOnly = await makeProject()
  const all = await makeProject()
  try {
    expect((await runSkills(agentsOnly, ['--target', 'agents'])).exitCode).toBe(0)
    expect(existsSync(join(agentsOnly, '.claude'))).toBe(false)
    expect(existsSync(join(agentsOnly, '.agents', 'agents'))).toBe(false)
    expect(manifestAgents(join(agentsOnly, AGENTS_SKILLS_DIR))).toEqual([])

    expect((await runSkills(all, ['--target', 'all'])).exitCode).toBe(0)
    expect(listFilesUnder(join(all, AGENT_DIR))).toEqual([AGENT_FILE])
    expect(existsSync(join(all, '.agents', 'agents'))).toBe(false)
    expect(manifestAgents(join(all, AGENTS_SKILLS_DIR))).toEqual([])
    expect(manifestAgents(join(all, CLAUDE_SKILLS_DIR))).toHaveLength(1)
  } finally {
    await rm(agentsOnly, { recursive: true, force: true })
    await rm(all, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-SKILLS-040 — the agent file is refreshed by the same rules as a skill file. */
async function expectAgentFileRefreshStates(): Promise<void> {
  const project = await makeProject()
  const foreign = await makeProject()
  const skillsDir = join(project, CLAUDE_SKILLS_DIR)
  const agentPath = join(project, AGENT_DIR, AGENT_FILE)
  try {
    expect((await runSkills(project)).exitCode).toBe(0)
    const shipped = readAgentFile(project)

    // Edited: --force restores the shipped bytes (what a run WITHOUT --force
    // does with the edit is CLI-COMMANDS-SKILLS-044)
    const edited = shipped.replace('model: inherit', 'model: haiku')
    await writeFile(agentPath, edited, 'utf-8')
    expect((await runSkills(project, ['--force'])).exitCode).toBe(0)
    expect(readAgentFile(project)).toBe(shipped)

    // Missing: --check reports it and writes nothing; a refresh restores it
    await rm(agentPath)
    const missing = await runSkills(project, ['--check'])
    expect(missing.exitCode).toBe(1)
    expect(`${missing.stdout}\n${missing.stderr}`).toContain(AGENT_FILE)
    expect(existsSync(agentPath)).toBe(false)
    expect((await runSkills(project)).exitCode).toBe(0)
    expect(readAgentFile(project)).toBe(shipped)

    // Stale and unedited (an older binary's bytes, recorded): --check reports
    // it, and a refresh replaces it without --force
    const older = `${shipped}\nAn older paragraph.\n`
    await writeFile(agentPath, older, 'utf-8')
    await recordAgentDigest(skillsDir, older)
    const stale = await runSkills(project, ['--check'])
    expect(stale.exitCode).toBe(1)
    expect(`${stale.stdout}\n${stale.stderr}`).toContain(AGENT_FILE)
    expect((await runSkills(project)).exitCode).toBe(0)
    expect(readAgentFile(project)).toBe(shipped)

    // Retired and unedited: an agent file the manifest lists but the binary no
    // longer ships is removed; the shipped one stays
    const retired =
      '---\nname: sovrium-retired-editor\ndescription: Use when retired.\n---\n\nOld.\n'
    await writeFile(join(project, AGENT_DIR, 'sovrium-retired-editor.md'), retired, 'utf-8')
    const manifest = readManifest(skillsDir)
    const listed = manifestAgents(skillsDir)[0]?.path ?? AGENT_FILE
    await writeFile(
      join(skillsDir, MANIFEST_FILE),
      JSON.stringify({
        ...manifest,
        agents: [
          ...(manifest.agents ?? []),
          {
            path: listed.replace(AGENT_FILE, 'sovrium-retired-editor.md'),
            sha256: sha256(Buffer.from(retired)),
          },
        ],
      }),
      'utf-8'
    )
    expect((await runSkills(project)).exitCode).toBe(0)
    expect(existsSync(join(project, AGENT_DIR, 'sovrium-retired-editor.md'))).toBe(false)
    expect(readAgentFile(project)).toBe(shipped)

    // Foreign: a same-named file the manifest never recorded is the person's,
    // and is refused even with --force
    const theirs = '---\nname: sovrium-config-editor\ndescription: Our own.\n---\n\nOurs.\n'
    await mkdir(join(foreign, AGENT_DIR), { recursive: true })
    await writeFile(join(foreign, AGENT_DIR, AGENT_FILE), theirs, 'utf-8')
    for (const args of [[], ['--force']]) {
      const run = await runSkills(foreign, args)
      expect(run.exitCode, args.join(' ')).toBe(1)
      expect(`${run.stdout}\n${run.stderr}`).toContain(AGENT_FILE)
      expect(readAgentFile(foreign)).toBe(theirs)
    }
  } finally {
    await rm(project, { recursive: true, force: true })
    await rm(foreign, { recursive: true, force: true })
  }
}

/** Every shipped skill name, read from the source tree — the set the agent file must route to. */
function shippedSkillNames(): readonly string[] {
  return readdirSync(join(process.cwd(), 'src', 'skills'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted()
}

/** CLI-COMMANDS-SKILLS-041 — the agent body names what the loop needs, and only public things. */
async function expectAgentFileBody(): Promise<void> {
  const project = await makeProject()
  try {
    expect((await runSkills(project)).exitCode).toBe(0)
    const text = readAgentFile(project)
    const { body } = splitFrontmatter(text)

    for (const needle of [
      'sovrium dev',
      'status.json',
      'MCP_CONFIG_WRITE=1',
      '_config_status',
      'model: inherit',
      '.agents/skills',
      'decisions:',
      'Design-first mode',
      'design first',
    ]) {
      expect(body, `the agent file never names ${needle}`).toContain(needle)
    }
    const skills = shippedSkillNames()
    expect(skills).toEqual([...EXPECTED_SKILLS])
    for (const name of skills) {
      expect(body, `the agent file never routes to ${name}`).toContain(`\`${name}\``)
    }

    const cited = citedDocsInvocations(body).filter(
      (args) => !args.startsWith('search ') && !/[<>]/.test(args) && !args.startsWith('[')
    )
    expect(cited.length, 'the agent file cites no `sovrium docs` address').toBeGreaterThan(0)
    for (const args of cited) {
      expect((await captureCliCommand('docs', args.split(/\s+/))).exitCode, args).toBe(0)
    }

    const internal = text
      .split('\n')
      .filter((line) =>
        /DEC-[0-9]{3}|GD-[0-9]{3}|US-[A-Z][A-Z0-9-]+|[A-Z]{2,}-[A-Z0-9-]+-[0-9]{3}|\bgit\.(?!example\.)[a-z0-9-]+\.[a-z]{2,}/.test(
          line
        )
      )
    expect(internal, 'the agent file names an internal reference').toEqual([])
    const modelIds = text
      .split('\n')
      .filter((line) => /\bclaude-(?:[0-9]|opus|sonnet|haiku|instant)/i.test(line))
    expect(modelIds, 'the agent file pins a model id').toEqual([])
  } finally {
    await rm(project, { recursive: true, force: true })
  }
}

/** CLI-COMMANDS-SKILLS-042 — init adds the agent file, never replaces one. */
async function expectInitKeepsAnExistingAgentFile(): Promise<void> {
  const workspace = await mkdtemp(join(tmpdir(), 'sovrium-skills-init-agent-'))
  const outside = await makeOutside()
  const kept = join(workspace, 'kept')
  const linked = join(workspace, 'linked')
  try {
    const ours =
      '---\nname: sovrium-config-editor\ndescription: Use when our way.\nmodel: haiku\n---\n\nOurs.\n'
    await mkdir(join(kept, AGENT_DIR), { recursive: true })
    await writeFile(join(kept, AGENT_DIR, AGENT_FILE), ours, 'utf-8')
    const first = await captureCliCommand('init', [kept])
    expect(first.exitCode, first.stderr).toBe(0)
    expect(readFileSync(join(kept, AGENT_DIR, AGENT_FILE)).equals(Buffer.from(ours))).toBe(true)
    expect(existsSync(join(kept, CLAUDE_SKILLS_DIR, CORE_SKILL, 'SKILL.md'))).toBe(true)

    await mkdir(join(linked, '.claude'), { recursive: true })
    await symlink(outside, join(linked, AGENT_DIR))
    const second = await captureCliCommand('init', [linked])
    expect(second.exitCode, second.stderr).toBe(0)
    expect(`${second.stdout}\n${second.stderr}`).toMatch(/\.claude\/agents[^\n]*(symlink|link)/i)
    expect(lstatSync(join(linked, AGENT_DIR)).isSymbolicLink()).toBe(true)
    expect(readdirSync(outside), 'init wrote through the linked agents folder').toEqual([])
    expect(existsSync(join(linked, CLAUDE_SKILLS_DIR, CORE_SKILL, 'SKILL.md'))).toBe(true)
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
}

test.describe('US-CLI-COMMANDS-SKILLS: `sovrium skills` Writes the Binary Agent Skills into a Project', () => {
  // ─── @spec tests — writing ────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-SKILLS-001: writes every embedded skill with its references, never its evals, plus the manifest',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project with a config and no skills yet
      const project = await makeProject()
      try {
        // WHEN: sovrium skills runs in it
        const { exitCode, stderr } = await runSkills(project)
        expect(exitCode, stderr).toBe(0)

        // THEN: One directory per shipped skill, each with its SKILL.md
        const skillsDir = join(project, CLAUDE_SKILLS_DIR)
        expect(skillNamesUnder(skillsDir)).toEqual([...EXPECTED_SKILLS])
        for (const name of EXPECTED_SKILLS) {
          expect(existsSync(join(skillsDir, name, 'SKILL.md')), `${name}/SKILL.md`).toBe(true)
        }

        // AND: every other file is a reference one level deep — the evals a skill
        //      is tested with never reach a project
        const files = listFilesUnder(skillsDir).filter((file) => file !== MANIFEST_FILE)
        const unexpected = files.filter(
          (file) => !/^[a-z0-9-]+\/(SKILL\.md|references\/[^/]+\.md)$/.test(file)
        )
        expect(
          unexpected,
          `files outside SKILL.md and references/: ${unexpected.join(', ')}`
        ).toEqual([])
        expect(files.some((file) => file.includes('/references/'))).toBe(true)
        expect(files.some((file) => file.includes('evals'))).toBe(false)

        // AND: the ownership manifest sits beside them
        expect(existsSync(join(skillsDir, MANIFEST_FILE))).toBe(true)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-002: every SKILL.md carries a portable frontmatter stamped with the running version',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project, and the version the binary reports
      const project = await makeProject()
      const version = await currentVersion()
      try {
        // WHEN: the skills are written
        expect((await runSkills(project)).exitCode).toBe(0)

        // THEN: each SKILL.md opens with frontmatter an Agent Skills harness loads
        for (const name of EXPECTED_SKILLS) {
          const { frontmatter, body } = splitFrontmatter(readSkill(project, name))

          // name equals its directory, within the format's 64-character limit
          expect(frontmatter.name, `${name}: name must equal its directory`).toBe(name)
          expect(name).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
          expect(name.length).toBeLessThanOrEqual(64)

          // description is present and within 1024 characters
          const description = String(frontmatter.description ?? '')
          expect(description.length, `${name}: empty description`).toBeGreaterThan(0)
          expect(description.length, `${name}: description over 1024`).toBeLessThanOrEqual(1024)

          // AND: it says which binary it describes, even when read outside the project
          const metadata = frontmatter.metadata as Record<string, unknown> | undefined
          expect(String(metadata?.['product-version']), `${name}: product-version stamp`).toMatch(
            stampOf(version)
          )

          // AND: a real body follows
          expect(body.trim().length).toBeGreaterThan(200)
        }
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-003: the manifest records format, engine, target and a sha256 per written file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project, and the running version
      const project = await makeProject()
      const version = await currentVersion()
      try {
        // WHEN: the skills are written
        expect((await runSkills(project)).exitCode).toBe(0)
        const skillsDir = join(project, CLAUDE_SKILLS_DIR)
        const manifest = readManifest(skillsDir)

        // THEN: the envelope says what it is and which binary wrote it
        expect(manifest.format).toBe('sovrium-skills')
        expect(manifest.schemaVersion).toBe(1)
        expect(manifest.engine).toMatch(stampOf(version))
        expect(manifest.target).toBe('claude')

        // AND: it lists exactly the files on disk (the manifest itself excluded)…
        const onDisk = listFilesUnder(skillsDir).filter((file) => file !== MANIFEST_FILE)
        expect(manifest.files.map((file) => file.path).toSorted()).toEqual(onDisk)

        // …each with the digest of its actual bytes — the property that lets a
        //    later run tell "ours and stale" from "edited by the person"
        for (const file of manifest.files) {
          expect(sha256(readFileSync(join(skillsDir, file.path))), file.path).toBe(file.sha256)
        }
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-004: --output writes under the named directory and nothing under the cwd',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A working directory, and a separate project directory to write into
      const cwd = await makeProject()
      const project = await makeProject()
      try {
        // WHEN: sovrium skills --output <project> runs from the other directory
        const { exitCode, stderr } = await runSkills(cwd, ['--output', project])
        expect(exitCode, stderr).toBe(0)

        // THEN: the skills and manifest land under <project>
        expect(existsSync(join(project, CLAUDE_SKILLS_DIR, CORE_SKILL, 'SKILL.md'))).toBe(true)
        expect(existsSync(join(project, CLAUDE_SKILLS_DIR, MANIFEST_FILE))).toBe(true)

        // AND: the working directory is untouched
        expect(existsSync(join(cwd, '.claude'))).toBe(false)
      } finally {
        await rm(cwd, { recursive: true, force: true })
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  // ─── @spec tests — refreshing and refusing ───────────────────────────────

  test(
    'CLI-COMMANDS-SKILLS-005: a second run with nothing changed changes no byte',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project whose skills were just written
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        const skillsDir = join(project, CLAUDE_SKILLS_DIR)
        const before = listFilesUnder(skillsDir).map((file) => [
          file,
          sha256(readFileSync(join(skillsDir, file))),
        ])

        // WHEN: the verb runs again
        const { exitCode } = await runSkills(project)

        // THEN: it succeeds and every file, the manifest included, is byte-identical
        expect(exitCode).toBe(0)
        const after = listFilesUnder(skillsDir).map((file) => [
          file,
          sha256(readFileSync(join(skillsDir, file))),
        ])
        expect(after).toEqual(before)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-006: after an engine change, unedited files are replaced and the stamps move',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Skills as an older engine (0.1.0) wrote them — stale, but unedited,
      //        because the manifest records exactly those older bytes
      const project = await makeProject()
      const version = await currentVersion()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        const skillsDir = join(project, CLAUDE_SKILLS_DIR)
        const current = readSkill(project, CORE_SKILL)
        await ageOwnedFile(skillsDir, `${CORE_SKILL}/SKILL.md`, '0.1.0')
        expect(readSkill(project, CORE_SKILL)).toContain('product-version: 0.1.0')

        // WHEN: the running binary refreshes them
        const { exitCode, stderr } = await runSkills(project)

        // THEN: the file is replaced without asking — it was ours and unedited
        expect(exitCode, stderr).toBe(0)
        expect(readSkill(project, CORE_SKILL)).toBe(current)

        // AND: the manifest now names the running engine
        expect(readManifest(skillsDir).engine).toMatch(stampOf(version))
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-007: a refresh keeps a file the person edited, names it, and refreshes every other file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Written skills; the person then added house rules to the core
      //        SKILL.md, a reference went missing, and another skill is stale
      //        (an older engine wrote it, nobody edited it)
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        const skillsDir = join(project, CLAUDE_SKILLS_DIR)
        const shippedTokens = readFileSync(
          join(skillsDir, 'sovrium-design', 'references', 'tokens.md'),
          'utf-8'
        )
        const shippedDataModel = readSkill(project, DATA_MODEL_SKILL)
        const recordedCore = readManifest(skillsDir).files.find(
          (file) => file.path === `${CORE_SKILL}/SKILL.md`
        )?.sha256
        const edited = `${readSkill(project, CORE_SKILL)}\n## Our house rules\n\nAlways add a notes field.\n`
        await writeFile(join(skillsDir, CORE_SKILL, 'SKILL.md'), edited, 'utf-8')
        await rm(join(skillsDir, 'sovrium-design', 'references', 'tokens.md'))
        await ageOwnedFile(skillsDir, `${DATA_MODEL_SKILL}/SKILL.md`, '0.1.0')

        // WHEN: the verb runs without --force, as it would after an upgrade
        const { exitCode, stdout, stderr } = await runSkills(project)
        const output = `${stdout}\n${stderr}`

        // THEN: it succeeds, and one line names the edited file as kept
        expect(exitCode, output).toBe(0)
        const keptLine = output.split('\n').find((line) => line.includes(`${CORE_SKILL}/SKILL.md`))
        expect(keptLine, `no line names the edited file:\n${output}`).toBeDefined()
        expect(keptLine).toMatch(/kept|edited/i)
        expect(output).toContain('--force')

        // AND: the edited file is exactly as the person left it
        expect(readSkill(project, CORE_SKILL)).toBe(edited)

        // AND: every other file Sovrium wrote is refreshed — the missing
        //      reference is back and the stale skill carries the shipped bytes
        expect(
          readFileSync(join(skillsDir, 'sovrium-design', 'references', 'tokens.md'), 'utf-8')
        ).toBe(shippedTokens)
        expect(readSkill(project, DATA_MODEL_SKILL)).toBe(shippedDataModel)

        // AND: the manifest still records Sovrium's digest for the edited file,
        //      so the next run names it again instead of adopting the edit
        const recordedAfter = readManifest(skillsDir).files.find(
          (file) => file.path === `${CORE_SKILL}/SKILL.md`
        )?.sha256
        expect(recordedAfter).toBe(recordedCore)
        const again = await runSkills(project)
        expect(again.exitCode).toBe(0)
        expect(`${again.stdout}\n${again.stderr}`).toContain(`${CORE_SKILL}/SKILL.md`)
        expect(readSkill(project, CORE_SKILL)).toBe(edited)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-008: --force overwrites an edited listed file and leaves an unlisted file alone',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An edited SKILL.md the manifest lists, and a notes file the person
      //        added inside the same skill directory, which the manifest does not list
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        const skillsDir = join(project, CLAUDE_SKILLS_DIR)
        const original = readSkill(project, CORE_SKILL)
        await writeFile(join(skillsDir, CORE_SKILL, 'SKILL.md'), `${original}\nEdited.\n`, 'utf-8')
        const notes = '# Team notes\n\nThe visits table is shared with dispatch.\n'
        await writeFile(join(skillsDir, CORE_SKILL, 'team-notes.md'), notes, 'utf-8')

        // WHEN: the verb runs with --force
        const { exitCode, stderr } = await runSkills(project, ['--force'])

        // THEN: the listed file is restored to the embedded bytes
        expect(exitCode, stderr).toBe(0)
        expect(readSkill(project, CORE_SKILL)).toBe(original)

        // AND: the unlisted file is exactly as the person left it
        expect(readFileSync(join(skillsDir, CORE_SKILL, 'team-notes.md'), 'utf-8')).toBe(notes)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-009: a same-name skill the manifest does not own is refused even with --force',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project whose own skill happens to be called sovrium-app, and no
      //        manifest — nothing proves Sovrium wrote it
      const project = await makeProject()
      const theirs =
        '---\nname: sovrium-app\ndescription: Our in-house notes about this app.\n---\n\nKeep invoices in euros.\n'
      try {
        await mkdir(join(project, CLAUDE_SKILLS_DIR, CORE_SKILL), { recursive: true })
        await writeFile(join(project, CLAUDE_SKILLS_DIR, CORE_SKILL, 'SKILL.md'), theirs, 'utf-8')

        // WHEN: the verb runs, even with --force
        const { exitCode, stdout, stderr } = await runSkills(project, ['--force'])

        // THEN: it refuses — ownership is proven by the manifest, never assumed
        //       from a name — and says which directory is in the way
        expect(exitCode).toBe(1)
        expect(`${stdout}\n${stderr}`).toContain(CORE_SKILL)

        // AND: the person's skill is untouched
        expect(readSkill(project, CORE_SKILL)).toBe(theirs)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-010: with no manifest, files already equal to the embedded skills are adopted',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Skills written once, then the manifest lost (a checkout that
      //        committed the skills but not the manifest)
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        const skillsDir = join(project, CLAUDE_SKILLS_DIR)
        const expected = readManifest(skillsDir)
        await rm(join(skillsDir, MANIFEST_FILE))

        // WHEN: the verb runs again
        const { exitCode, stderr } = await runSkills(project)

        // THEN: the byte-equal files are adopted rather than refused, and the
        //       rebuilt manifest lists the same files with the same digests
        expect(exitCode, stderr).toBe(0)
        expect(readManifest(skillsDir).files).toEqual(expected.files)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-011: a skill of another name in the same directory is never touched',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project that already holds its own skill, `invoice-rules`
      const project = await makeProject()
      const theirs =
        '---\nname: invoice-rules\ndescription: How this team numbers invoices.\n---\n\nINV-YYYY-NNNN, never reused.\n'
      const theirPath = join(project, CLAUDE_SKILLS_DIR, 'invoice-rules', 'SKILL.md')
      try {
        await mkdir(dirname(theirPath), { recursive: true })
        await writeFile(theirPath, theirs, 'utf-8')

        // WHEN: the verb writes, then refreshes with --force
        expect((await runSkills(project)).exitCode).toBe(0)
        expect((await runSkills(project, ['--force'])).exitCode).toBe(0)

        // THEN: their skill is exactly as it was, and the manifest never claims it
        expect(readFileSync(theirPath, 'utf-8')).toBe(theirs)
        const listed = readManifest(join(project, CLAUDE_SKILLS_DIR)).files.map((file) => file.path)
        expect(listed.some((path) => path.startsWith('invoice-rules/'))).toBe(false)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-012: --check writes nothing and reports missing, stale and edited files',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project with no skills
      const project = await makeProject()
      const skillsDir = join(project, CLAUDE_SKILLS_DIR)
      try {
        // WHEN: --check runs before anything was written
        const missing = await runSkills(project, ['--check'])

        // THEN: it fails, names what is missing, and writes nothing
        expect(missing.exitCode).toBe(1)
        expect(`${missing.stdout}\n${missing.stderr}`).toContain(`${CORE_SKILL}/SKILL.md`)
        expect(existsSync(skillsDir)).toBe(false)

        // WHEN: the skills are written and --check runs again
        expect((await runSkills(project)).exitCode).toBe(0)
        // THEN: it passes
        expect((await runSkills(project, ['--check'])).exitCode).toBe(0)

        // WHEN: one file is edited and another aged to an older engine
        const editedPath = join(skillsDir, DATA_MODEL_SKILL, 'SKILL.md')
        await writeFile(editedPath, `${readFileSync(editedPath, 'utf-8')}\nEdited.\n`, 'utf-8')
        await ageOwnedFile(skillsDir, `${CORE_SKILL}/SKILL.md`, '0.1.0')
        const snapshot = listFilesUnder(skillsDir).map((file) => [
          file,
          sha256(readFileSync(join(skillsDir, file))),
        ])
        const drifted = await runSkills(project, ['--check'])

        // THEN: it fails naming both, and still writes nothing
        expect(drifted.exitCode).toBe(1)
        const output = `${drifted.stdout}\n${drifted.stderr}`
        expect(output).toContain(`${DATA_MODEL_SKILL}/SKILL.md`)
        expect(output).toContain(`${CORE_SKILL}/SKILL.md`)
        expect(
          listFilesUnder(skillsDir).map((file) => [
            file,
            sha256(readFileSync(join(skillsDir, file))),
          ])
        ).toEqual(snapshot)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-048: --check given a value still only reports, and writes no skill',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project with no skills
      const project = await makeProject()
      try {
        for (const asked of ['--check=true', '--check=false']) {
          // WHEN: the check is asked for, its flag given a value
          const { stdout, stderr, exitCode } = await runSkills(project, [asked])

          // THEN: no skill was written
          expect(existsSync(join(project, CLAUDE_SKILLS_DIR)), asked).toBe(false)

          // THEN: it fails naming what is missing, as the bare flag does
          expect(`${stdout}\n${stderr}`, asked).toContain(`${CORE_SKILL}/SKILL.md`)
          expect(exitCode, asked).toBe(1)
        }
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-013: --target agents and all write their directories, an unknown target is refused',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Three fresh projects
      const agents = await makeProject()
      const all = await makeProject()
      const unknown = await makeProject()
      try {
        // WHEN: --target agents runs
        expect((await runSkills(agents, ['--target', 'agents'])).exitCode).toBe(0)
        // THEN: .agents/skills is written, .claude/skills is not
        expect(existsSync(join(agents, AGENTS_SKILLS_DIR, CORE_SKILL, 'SKILL.md'))).toBe(true)
        expect(readManifest(join(agents, AGENTS_SKILLS_DIR)).target).toBe('agents')
        expect(existsSync(join(agents, CLAUDE_SKILLS_DIR))).toBe(false)

        // WHEN: --target all runs
        expect((await runSkills(all, ['--target', 'all'])).exitCode).toBe(0)
        // THEN: both directories are written, each with its own manifest
        expect(readManifest(join(all, CLAUDE_SKILLS_DIR)).target).toBe('claude')
        expect(readManifest(join(all, AGENTS_SKILLS_DIR)).target).toBe('agents')
        expect(listFilesUnder(join(all, AGENTS_SKILLS_DIR, CORE_SKILL))).toEqual(
          listFilesUnder(join(all, CLAUDE_SKILLS_DIR, CORE_SKILL))
        )

        // WHEN: an unknown target is named
        const refused = await runSkills(unknown, ['--target', 'cursor'])
        // THEN: it exits 1, names the accepted values, and writes nothing
        expect(refused.exitCode).toBe(1)
        const output = `${refused.stdout}\n${refused.stderr}`
        for (const accepted of ['claude', 'agents', 'all']) expect(output).toContain(accepted)
        expect(existsSync(join(unknown, '.claude'))).toBe(false)
        expect(existsSync(join(unknown, '.agents'))).toBe(false)
      } finally {
        await rm(agents, { recursive: true, force: true })
        await rm(all, { recursive: true, force: true })
        await rm(unknown, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-014: a skill the binary dropped is removed when unedited and kept when edited',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Written skills, plus two skills an older engine wrote and this one
      //        no longer ships — both listed in the manifest, one since edited
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        const skillsDir = join(project, CLAUDE_SKILLS_DIR)
        const retired = '---\nname: sovrium-retired\ndescription: Retired.\n---\n\nOld guidance.\n'
        const kept = '---\nname: sovrium-legacy\ndescription: Legacy.\n---\n\nOld guidance.\n'
        await mkdir(join(skillsDir, 'sovrium-retired'), { recursive: true })
        await mkdir(join(skillsDir, 'sovrium-legacy'), { recursive: true })
        await writeFile(join(skillsDir, 'sovrium-retired', 'SKILL.md'), retired, 'utf-8')
        const keptEdited = `${kept}\nOur own note.\n`
        await writeFile(join(skillsDir, 'sovrium-legacy', 'SKILL.md'), keptEdited, 'utf-8')
        const manifest = readManifest(skillsDir)
        await writeFile(
          join(skillsDir, MANIFEST_FILE),
          JSON.stringify({
            ...manifest,
            files: [
              ...manifest.files,
              { path: 'sovrium-retired/SKILL.md', sha256: sha256(Buffer.from(retired)) },
              { path: 'sovrium-legacy/SKILL.md', sha256: sha256(Buffer.from(kept)) },
            ],
          }),
          'utf-8'
        )

        // WHEN: the verb refreshes
        const { stdout, stderr } = await runSkills(project)

        // THEN: the unedited retired skill is gone, and so is its manifest entry
        expect(existsSync(join(skillsDir, 'sovrium-retired'))).toBe(false)
        const listed = readManifest(skillsDir).files.map((file) => file.path)
        expect(listed).not.toContain('sovrium-retired/SKILL.md')

        // AND: the edited one is kept and reported
        expect(readFileSync(join(skillsDir, 'sovrium-legacy', 'SKILL.md'), 'utf-8')).toBe(
          keptEdited
        )
        expect(`${stdout}\n${stderr}`).toContain('sovrium-legacy/SKILL.md')
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-015: a project with the old app-editor agent is told the skills supersede it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project scaffolded before skills, still holding its agent file
      const project = await makeProject()
      const agentPath = join(project, '.claude', 'agents', 'app-editor.md')
      const agent = '---\nname: app-editor\ndescription: Edits this app.\n---\n\nEdit app.yaml.\n'
      try {
        await mkdir(dirname(agentPath), { recursive: true })
        await writeFile(agentPath, agent, 'utf-8')

        // WHEN: the verb runs
        const { exitCode, stdout, stderr } = await runSkills(project)

        // THEN: it succeeds and says, in one line, that the skills replace the file
        expect(exitCode).toBe(0)
        const notice = `${stdout}\n${stderr}`
          .split('\n')
          .filter((line) => line.includes('app-editor.md'))
        expect(notice, 'no line names app-editor.md').toHaveLength(1)
        expect(notice[0]).toMatch(/supersede|replace/i)

        // AND: the file is never deleted — it is the person's to remove
        expect(readFileSync(agentPath, 'utf-8')).toBe(agent)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  // ─── @spec tests — the other ways skills arrive ──────────────────────────

  test(
    'CLI-COMMANDS-SKILLS-016: init writes the skills, bare and from a template, keeping an existing skill',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty directory, and a second one already holding a sovrium-app
      //        skill the person wrote before scaffolding
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-skills-init-'))
      const bare = join(workspace, 'bare')
      const templated = join(workspace, 'templated')
      const theirs = '---\nname: sovrium-app\ndescription: Ours.\n---\n\nOur rules.\n'
      try {
        await mkdir(join(templated, CLAUDE_SKILLS_DIR, CORE_SKILL), { recursive: true })
        await writeFile(join(templated, CLAUDE_SKILLS_DIR, CORE_SKILL, 'SKILL.md'), theirs, 'utf-8')

        // WHEN: init runs bare in one and with --template crm in the other
        expect((await captureCliCommand('init', [bare])).exitCode).toBe(0)
        expect((await captureCliCommand('init', [templated, '--template', 'crm'])).exitCode).toBe(0)

        // THEN: the bare scaffold carries every skill and a manifest
        expect(skillNamesUnder(join(bare, CLAUDE_SKILLS_DIR))).toEqual([...EXPECTED_SKILLS])
        expect(existsSync(join(bare, CLAUDE_SKILLS_DIR, MANIFEST_FILE))).toBe(true)

        // AND: the template scaffold wrote the others but kept the existing one
        expect(
          readFileSync(join(templated, CLAUDE_SKILLS_DIR, CORE_SKILL, 'SKILL.md'), 'utf-8')
        ).toBe(theirs)
        expect(existsSync(join(templated, CLAUDE_SKILLS_DIR, DATA_MODEL_SKILL, 'SKILL.md'))).toBe(
          true
        )
      } finally {
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-017: init from a URL and from a remote template writes the skills too',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A host publishing one config document, and a host serving a
      //        GitHub-style template tarball
      const config = await startConfigHost('name: forked-from-url\n')
      const template = await startTemplateHost()
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-skills-remote-init-'))
      try {
        // WHEN: init forks the document, and init scaffolds the remote template
        const fromUrl = join(workspace, 'from-url')
        const remote = join(workspace, 'remote')
        const forked = await captureCliCommand(
          'init',
          ['--from-url', `${config.origin}/starter.yaml`, fromUrl],
          { env: REMOTE_ENV }
        )
        expect(forked.exitCode, forked.stderr).toBe(0)
        const scaffolded = await captureCliCommand(
          'init',
          ['--template', 'acme/their-template', remote],
          { env: { ...REMOTE_ENV, SOVRIUM_TEMPLATE_HOST: template.origin } }
        )
        expect(scaffolded.exitCode, scaffolded.stderr).toBe(0)

        // THEN: both projects carry the skills and a manifest
        for (const project of [fromUrl, remote]) {
          expect(
            existsSync(join(project, CLAUDE_SKILLS_DIR, CORE_SKILL, 'SKILL.md')),
            project
          ).toBe(true)
          expect(existsSync(join(project, CLAUDE_SKILLS_DIR, MANIFEST_FILE)), project).toBe(true)
        }
      } finally {
        config.server.close()
        template.server.close()
        await rm(template.dir, { recursive: true, force: true })
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-018: skills --help prints usage without writing, and sovrium --help lists skills',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project with no skills
      const project = await makeProject()
      try {
        // WHEN: the verb is asked for help
        const help = await runSkills(project, ['--help'])

        // THEN: it prints its usage, naming its flags, and exits 0
        expect(help.exitCode).toBe(0)
        for (const flag of ['--output', '--target', '--check', '--force']) {
          expect(help.stdout).toContain(flag)
        }

        // AND: it did not run — nothing was written
        expect(existsSync(join(project, '.claude'))).toBe(false)

        // AND: the top-level help lists the verb
        const top = await captureCliCommand('--help', [])
        expect(top.stdout).toMatch(/^\s+sovrium skills\b/m)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-019: the compiled binary writes the same skills and manifest as the source run',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A compiled binary this host can execute. The skills are files
      //        inside a dot-directory embedded with `with { type: 'file' }`, the
      //        asset class an embed manifest drops silently — so parity is asserted
      //        byte for byte rather than by existence. The binary must be built
      //        from this tree at HEAD: it stamps its commit on what it writes.
      const unfit = await compiledBinaryUnfitFor019()
      if (unfit !== undefined) {
        test.skip(true, unfit)
        return
      }
      const fromSource = await makeProject()
      const fromBinary = await makeProject()
      try {
        // WHEN: the verb runs from source in one clean directory and from the
        //       binary in another
        expect((await runSkills(fromSource)).exitCode).toBe(0)
        const binary = await captureCliCommand(BINARY_PATH, ['skills'], { cwd: fromBinary })
        expect(binary.exitCode, binary.stderr).toBe(0)

        // THEN: the same files, with the same bytes, the manifest included
        const sourceFiles = listFilesUnder(join(fromSource, CLAUDE_SKILLS_DIR))
        expect(sourceFiles.length).toBeGreaterThan(EXPECTED_SKILLS.length)
        expect(listFilesUnder(join(fromBinary, CLAUDE_SKILLS_DIR))).toEqual(sourceFiles)
        for (const file of sourceFiles) {
          expect(
            readFileSync(join(fromBinary, CLAUDE_SKILLS_DIR, file)).equals(
              readFileSync(join(fromSource, CLAUDE_SKILLS_DIR, file))
            ),
            file
          ).toBe(true)
        }

        // AND: the agent file too, and both are the embedded source's bytes
        const agentFromSource = readFileSync(join(fromSource, AGENT_DIR, AGENT_FILE))
        expect(agentFromSource.equals(readFileSync(AGENT_SOURCE))).toBe(true)
        expect(readFileSync(join(fromBinary, AGENT_DIR, AGENT_FILE)).equals(agentFromSource)).toBe(
          true
        )
      } finally {
        await rm(fromSource, { recursive: true, force: true })
        await rm(fromBinary, { recursive: true, force: true })
      }
    }
  )

  // ─── @spec tests — what the skills say ───────────────────────────────────

  test(
    'CLI-COMMANDS-SKILLS-020: sovrium-app keeps a tool-only client on its tools, and its developer reference names llms.txt only for a client without a shell',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Written skills. Read from the SKILL.md BODY, because that body is
      //        also what `sovrium mcp` serves as a prompt to a client with no shell
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        const { body } = splitFrontmatter(readSkill(project, CORE_SKILL))

        // WHEN: its guidance on where documentation comes from is read, in the
        //       body and in the developer reference beside it
        const developerLoop = readSkillReference(project, CORE_SKILL, 'developer-loop.md')

        // THEN: the body names the manual for a terminal and keeps a tool-only
        //       client on its tools; the website appears only in the reference,
        //       after `sovrium docs`, for a client that cannot run commands
        expectDocsGuidanceInCoreSkill(body, developerLoop)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-021: sovrium-app gives a bounded loop of validate, watch, browser check and API check',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Written skills
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        // The developer loop lives in the core skill's references since the
        // entry file teaches the edit operations (CLI-COMMANDS-SKILLS-045)
        const prose = readSkillProse(project, CORE_SKILL)

        // WHEN: the verification loop is read
        // THEN: validating is not verifying — the loop runs the app with hot
        //       reload, looks at it through a browser MCP, checks the API against
        //       its OpenAPI document, and stops after a bounded number of passes
        expectVerificationLoopInCoreSkill(prose)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-022: sovrium-data-model says an omitted field id is positional and a new field takes an id no field of its table ever had',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Written skills — the data-model skill with its references, since
      //        this rule belongs wherever the skill discusses field ids
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        const content = readWholeSkill(project, DATA_MODEL_SKILL)

        // WHEN: the lines about field ids are read
        // THEN: leaving an id out is not "no id" but "id = wherever the field
        //       sits", which a migration reads as a rename cascade on insert;
        //       and the id of a removed field is never given to a new one
        expectPositionalIdRuleInDataModelSkill(content)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-023: sovrium-app names sovrium mcp with --project on one line',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Written skills
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        // The developer loop lives in the core skill's references since the
        // entry file teaches the edit operations (CLI-COMMANDS-SKILLS-045)
        const prose = readSkillProse(project, CORE_SKILL)

        // WHEN: the body is searched for the invocation
        // THEN: one line carries both, so the agent can connect the config surface
        //       it edits — a bare substring anywhere would prove nothing
        expectMcpInvocationInCoreSkill(prose)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-024: sovrium-app gives the MCP write loop in order with expectedSha on the write',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Written skills
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        // The developer loop lives in the core skill's references since the
        // entry file teaches the edit operations (CLI-COMMANDS-SKILLS-045)
        const prose = readSkillProse(project, CORE_SKILL)

        // WHEN: the write loop is read
        // THEN: read the file, write it with the sha just read, validate, in
        //       that order, and no undo; a glossary naming all three proves nothing
        expectWriteLoopInCoreSkill(prose)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-025: sovrium-app names MCP_CONFIG_WRITE=1 and never calls the surface read-only without it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Written skills
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        // The developer loop lives in the core skill's references since the
        // entry file teaches the edit operations (CLI-COMMANDS-SKILLS-045)
        const prose = readSkillProse(project, CORE_SKILL)

        // WHEN: every line calling the surface read-only is collected
        // THEN: each names the switch on the same line — "read-only" is true only
        //       by default, and an agent that believes it hand-edits YAML in a
        //       project where writing is on
        expectQualifiedReadOnlyInCoreSkill(prose)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-045: sovrium-app teaches the edit operations first in its entry file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Written skills. The SKILL.md BODY is what a small model reads first,
      //        and what `sovrium mcp` serves as a prompt
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        const { body } = splitFrontmatter(readSkill(project, CORE_SKILL))

        // WHEN: the body is read for how to make a change and talk about it
        // THEN: it names the six operations, where_is before a guess, the four
        //       answers and what waitsFor means to the person, no YAML shown, one
        //       question at a time, and no whole-file write tool
        expectOperationsFirstInCoreSkill(body)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-026: every sovrium docs address a written skill cites exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Written skills, and every `sovrium docs <args>` they cite
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        const skillsDir = join(project, CLAUDE_SKILLS_DIR)
        const cited = listFilesUnder(skillsDir)
          .filter((file) => file.endsWith('.md'))
          .flatMap((file) => citedDocsInvocations(readFileSync(join(skillsDir, file), 'utf-8')))
          // `search` takes free words, not an address; it cannot dangle
          .filter((args) => !args.startsWith('search '))
          // A synopsis names placeholders, not an address: `<…>` anywhere, or a
          // leading `[…]` (`sovrium docs [address] [options]`) — the rule
          // `Docs CLI Command Drift` applies through `isPlaceholderCommand`
          .filter((args) => !/[<>]/.test(args) && !args.startsWith('['))
        // Vacuity floor: a skill set citing nothing would pass for no reason
        expect(cited.length, 'no concrete `sovrium docs` address cited anywhere').toBeGreaterThan(0)

        // WHEN: each is run on the same binary
        const dangling = await danglingDocsAddresses(cited)

        // THEN: none dangles — a renamed article breaks the skill here, not in a
        //       person's session
        expect(
          dangling,
          `sovrium docs addresses that do not resolve: ${dangling.join(', ')}`
        ).toEqual([])
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-027: every generated reference is byte-equal to a fresh build:skill-references run',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Written skills, among them the references generated from the schema
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        const skillsDir = join(project, CLAUDE_SKILLS_DIR)
        const generated = listFilesUnder(skillsDir).filter((file) => file.endsWith('.generated.md'))
        expect(generated.length, 'no generated reference was written').toBeGreaterThan(0)

        // WHEN: the generator is asked whether its committed output is current
        const check = await captureCliCommand('run', ['build:skill-references', '--check'])

        // THEN: it is — so a schema change cannot ship a catalogue that
        //       describes the previous version
        expect(check.exitCode, `${check.stdout}\n${check.stderr}`).toBe(0)

        // AND: what the verb wrote is exactly that committed output
        for (const file of generated) {
          expect(
            readFileSync(join(skillsDir, file)).equals(
              readFileSync(join(process.cwd(), 'src', 'skills', file))
            ),
            file
          ).toBe(true)
        }
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-028: every reference a SKILL.md links exists one level below it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Written skills
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        const skillsDir = join(project, CLAUDE_SKILLS_DIR)

        // WHEN: every relative `references/…` link in every SKILL.md is collected
        const links = EXPECTED_SKILLS.flatMap((name) =>
          [...readSkill(project, name).matchAll(/\]\((references\/[^)#\s]+)/g)].map((match) => ({
            name,
            target: match[1] ?? '',
          }))
        )
        // Vacuity floor: the router skill links its detail rather than inlining it
        expect(links.some((link) => link.name === CORE_SKILL)).toBe(true)

        // THEN: each resolves, one level deep — an agent follows it without a search
        const broken = links.filter(
          ({ name, target }) =>
            target.split('/').length !== 2 || !existsSync(join(skillsDir, name, target))
        )
        expect(
          broken.map(({ name, target }) => `${name}/${target}`),
          'links that are missing or nested deeper than references/<file>'
        ).toEqual([])
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  // ─── @spec tests — symlinks ──────────────────────────────────────────────

  test(
    'CLI-COMMANDS-SKILLS-029: a symlink at a skill file, a skill directory or the manifest refuses the run before anything is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project with no manifest whose `sovrium-app/SKILL.md` is a
      //        dangling link to a file outside it
      // WHEN: the verb runs for every target
      // THEN: it exits 1 naming the link, the link's target is NOT created, and
      //       neither target received a single file
      await expectDanglingSkillFileLinkRefused()

      // GIVEN: a project whose `sovrium-pages` skill directory is a link to an
      //        empty directory outside it
      // WHEN: the verb runs
      // THEN: it refuses naming the directory, and nothing lands in the
      //       outside directory or beside the link
      await expectLinkedSkillDirectoryRefused()

      // GIVEN: a project whose manifest path is a dangling link
      // WHEN: the verb runs
      // THEN: it refuses naming the manifest, and the link's target is not created
      await expectLinkedManifestRefused()
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-030: --force does not override the symlink refusal',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: written skills, then the core SKILL.md replaced by a link to a
      //        notes file outside the project while the manifest still records
      //        Sovrium's digest — so the file reads as "edited"
      // WHEN: the verb runs, and then runs again with the --force its refusal
      //       would advise
      // THEN: both runs refuse naming the link, the notes are byte-identical,
      //       and the link is still a link
      await expectForceDoesNotWriteThroughALink()
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-031: init skips a skill whose directory is a symlink and reports it instead of throwing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a directory to scaffold into that already holds a dangling link
      //        named like a skill directory
      // WHEN: init scaffolds it
      // THEN: init succeeds, reports the skipped skill without an EEXIST crash,
      //       writes nothing through the link, and writes every other skill
      await expectInitSkipsALinkedSkillDirectory()
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-032: a symlinked skills root is written through inside the project and refused outside it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: one project whose `.claude/skills` links to its own
      //        `.agents/skills`, and one whose `.claude/skills` links out of it
      // WHEN: the verb runs in each
      // THEN: the first writes the skills into the shared folder; the second
      //       refuses naming `.claude/skills` and writes nothing outside
      await expectLinkedRootAllowedOnlyInsideTheProject()
    }
  )

  // DEC-770: the binary ships `sovrium-report-issue`, which teaches the
  // operator's AI to tell a configuration error from a bug and to report a bug —
  // or a vulnerability — the safe way. `EXPECTED_SKILLS` here and in
  // `specs/cli/commands/mcp.spec.ts` both name it, since both compare the
  // written set exactly.
  test(
    'CLI-COMMANDS-SKILLS-033: sovrium skills writes sovrium-report-issue, whose SKILL.md sends a vulnerability to the private form and a bug through sovrium report',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project holding one app.yaml
      // WHEN: the verb writes the binary's skills
      // THEN: see expectReportingSkillWritten
      await expectReportingSkillWritten()
    }
  )

  // The specialist skills: what the authored prose of each must teach.
  test(
    'CLI-COMMANDS-SKILLS-034: sovrium-design names sovrium design-system and design.components, and never writes a theme: key',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Written skills, read as the design skill's authored prose
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)

        // WHEN: its body and hand-written references are read
        // THEN: it sends the agent to the verb that renders the system and to the
        //       component-wide key, states the one cascade from the recipe to
        //       `props.className`, and no example reaches for the retired `theme`
        //       key — the visual system lives in `design`
        expectDesignSkillProse(
          readSkillProse(project, 'sovrium-design'),
          readWholeSkill(project, 'sovrium-design')
        )
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-035: sovrium-security names AI_CHAT_RATE_LIMIT, requireEmailVerification, allowSignUp, BASE_URL, SOVRIUM_DEV_MODE, the 404 answer and the Needs verification confidence',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Written skills, read as the security skill's authored prose
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)

        // WHEN: its body and hand-written references are read
        // THEN: it names the defaults a launch review must check — the AI chat
        //       rate cap, email verification, the public origin — and the 404 an
        //       unauthorised read answers, so the agent tests for the right status
        expectSecuritySkillProse(readSkillProse(project, 'sovrium-security'))
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-036: sovrium-performance names the ECO_ levers and the AVIF 400, and quotes no byte figure',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Written skills, read as the performance skill's authored prose
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)

        // WHEN: its body and every reference are read
        // THEN: it names the eco environment levers and the header that says what the
        //       server cached, says on one line that an
        //       AVIF transform request answers 400, and quotes no kB budget —
        //       the binary sets none, so a number would be invented
        expectPerformanceSkillProse(
          readSkillProse(project, 'sovrium-performance'),
          readWholeSkill(project, 'sovrium-performance')
        )
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-037: sovrium-agents names agents, AI_PROVIDER, ai-chat, permissions.trigger, table knowledge on PostgreSQL and ten realistic questions, names aiAccess only as a removed key, says an AI client reaches what its user may reach, writes no ai: root and leaves MCP_CONFIG_WRITE to sovrium-app',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Written skills, read as the agents skill's authored prose
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)

        // WHEN: its body and every reference are read
        // THEN: it teaches the app's own AI — the `agents` key, the provider
        //       variable, the `ai-chat` component — names `aiAccess` only as a
        //       removed key, says an AI client reaches what its user may reach,
        //       invents no top-level
        //       `ai:` key, and mentions the config MCP's write switch only to hand
        //       it to sovrium-app, never as a section of its own
        expectAgentsSkillProse(
          readSkillProse(project, 'sovrium-agents'),
          readWholeSkill(project, 'sovrium-agents')
        )
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  // ─── @spec tests — the config editor agent file ──────────────────────────

  test(
    'CLI-COMMANDS-SKILLS-038: sovrium skills writes .claude/agents/sovrium-config-editor.md, records it under agents in the manifest, and prints no app-editor notice',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project holding one app.yaml and no `.claude/` directory
      // WHEN: the verb writes the binary's skills for the default `claude` target
      // THEN: the agent file lands beside the skills with `name`, a "Use when"
      //       description, `model: inherit` and `skills:` opening with
      //       sovrium-app, its body teaches the `decisions:` register, the
      //       manifest records it in a top-level `agents` array with its sha256
      //       (schemaVersion still 1), and the retired app-editor notice does
      //       not fire on the file the verb itself wrote
      await expectAgentFileWritten()
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-039: --target agents writes no agent file and --target all writes it once, under .claude/agents/',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two fresh projects
      // WHEN: the verb runs with `--target agents` in one and `--target all` in
      //       the other
      // THEN: `.agents/` never receives an agent file and its manifest lists
      //       none — the file is Claude Code's — while `all` writes exactly one
      //       agent file, under `.claude/agents/`, recorded in the claude manifest
      await expectAgentFileOnlyForClaudeTarget()
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-040: the agent file is refreshed like a skill file: --force restores an edit, foreign refused even with --force, --check reports missing and stale, a retired one is removed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose skills and agent file the verb wrote
      // WHEN: the agent file is edited, deleted, aged to an older binary's
      //       recorded bytes, joined by a retired agent file the manifest
      //       lists, and — in a second project — pre-empted by a same-named
      //       file the manifest never recorded
      // THEN: --force restores the edited file; missing and stale make --check exit 1 naming it and a
      //       refresh restores it; the retired unedited file is removed; the
      //       foreign file is refused with and without --force, byte-for-byte kept
      await expectAgentFileRefreshStates()
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-041: the agent file names sovrium dev, status.json, MCP_CONFIG_WRITE=1, _config_status, model: inherit, .agents/skills, decisions:, its Design-first mode and every shipped skill, cites only live docs addresses and no internal reference or model id',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the agent file the verb wrote
      // WHEN: its body is read, and every `sovrium docs <address>` it cites is
      //       run on the same binary
      // THEN: it names the dev loop, its status file, the config MCP write
      //       switch and status tool, its own model rule, the other clients'
      //       folder, the decision register, its opt-in design-first mode, and
      //       routes to every shipped skill;
      //       every address resolves; no internal id, private host or pinned
      //       model id appears anywhere in the file
      await expectAgentFileBody()
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-042: init keeps an existing agent file byte for byte and skips a symlinked .claude/agents with a notice',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: one directory to scaffold into that already holds its own
      //        `.claude/agents/sovrium-config-editor.md`, and one whose
      //        `.claude/agents` is a link to a folder outside it
      // WHEN: init scaffolds each
      // THEN: both succeed with the skills written; the existing agent file is
      //       byte-identical; the linked folder is reported, stays a link, and
      //       nothing is written through it
      await expectInitKeepsAnExistingAgentFile()
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-043: sovrium-pages carries the design-first canvas loop under a Design first heading, naming --prototype=app, --dry-run --json and --new-pages',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Written skills, read as the pages skill's authored prose
      const project = await makeProject()
      try {
        expect((await runSkills(project)).exitCode).toBe(0)

        // WHEN: its body and hand-written references are read
        // THEN: a heading names the design-first loop, and the loop names the
        //       clickable export (--prototype=app), the verdict-only dry run of
        //       the import (--dry-run --json) and the flag that turns a new board
        //       into a new page (--new-pages)
        expectPagesSkillDesignFirst(readSkillProse(project, 'sovrium-pages'))
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-044: an agent file switched to model: haiku is kept on refresh while the skills refresh, and --check agrees',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose skills and agent file the verb wrote; the person
      //        then switched the agent file to Haiku, as the file itself suggests,
      //        and one skill reference went missing
      const project = await makeProject()
      const skillsDir = join(project, CLAUDE_SKILLS_DIR)
      const tokensPath = join(skillsDir, 'sovrium-design', 'references', 'tokens.md')
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        const shippedTokens = readFileSync(tokensPath, 'utf-8')
        const haiku = readAgentFile(project).replace('model: inherit', 'model: haiku')
        expect(haiku).toContain('model: haiku')
        await writeFile(join(project, AGENT_DIR, AGENT_FILE), haiku, 'utf-8')
        await rm(tokensPath)

        // WHEN: --check runs, then the verb refreshes without --force
        const before = await runSkills(project, ['--check'])
        const refresh = await runSkills(project)
        const refreshOutput = `${refresh.stdout}\n${refresh.stderr}`

        // THEN: --check fails on the missing reference (it is not current) and
        //       names the agent file as edited
        expect(before.exitCode).toBe(1)
        expect(`${before.stdout}\n${before.stderr}`).toContain('tokens.md')
        expect(`${before.stdout}\n${before.stderr}`).toContain(AGENT_FILE)

        // AND: the refresh succeeds, keeps the Haiku line, names the agent file,
        //      and brings the missing reference back
        expect(refresh.exitCode, refreshOutput).toBe(0)
        expect(readAgentFile(project)).toBe(haiku)
        const keptLine = refreshOutput.split('\n').find((line) => line.includes(AGENT_FILE))
        expect(keptLine, `no line names the agent file:\n${refreshOutput}`).toBeDefined()
        expect(keptLine).toMatch(/kept|edited/i)
        expect(readFileSync(tokensPath, 'utf-8')).toBe(shippedTokens)

        // AND: --check now agrees with what the refresh did: it passes, still
        //      naming the agent file it keeps as edited, and writes nothing
        const after = await runSkills(project, ['--check'])
        const afterOutput = `${after.stdout}\n${after.stderr}`
        expect(after.exitCode, afterOutput).toBe(0)
        expect(afterOutput).toContain(AGENT_FILE)
        expect(readAgentFile(project)).toBe(haiku)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-046: with no --target the verb writes the skills to both .claude/skills and .agents/skills, the agent file once, and --check reads both',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project holding one app.yaml and no skills yet. A project is
      //        opened by Claude Code, Cursor, Codex, Copilot or Gemini CLI alike,
      //        so the default writes where each of them looks
      const project = await makeProject()
      const claudeDir = join(project, CLAUDE_SKILLS_DIR)
      const agentsDir = join(project, AGENTS_SKILLS_DIR)
      try {
        // WHEN: the verb runs with no --target
        const run = await runSkills(project)
        expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0)

        // THEN: both folders hold every shipped skill, byte for byte the same,
        //       each with its own record
        expect(skillNamesUnder(claudeDir)).toEqual([...EXPECTED_SKILLS].toSorted())
        const written = listFilesUnder(claudeDir).filter((file) => file !== MANIFEST_FILE)
        expect(written.length).toBeGreaterThan(EXPECTED_SKILLS.length)
        expect(listFilesUnder(agentsDir).filter((file) => file !== MANIFEST_FILE)).toEqual(written)
        for (const file of written) {
          expect(
            readFileSync(join(agentsDir, file)).equals(readFileSync(join(claudeDir, file))),
            `${file} differs between the two folders`
          ).toBe(true)
        }
        expect(readManifest(claudeDir).target).toBe('claude')
        expect(readManifest(agentsDir).target).toBe('agents')

        // AND: the agent file is Claude Code's, written once, under .claude/
        expect(existsSync(join(project, AGENT_DIR, AGENT_FILE))).toBe(true)
        expect(existsSync(join(project, '.agents', 'agents'))).toBe(false)

        // AND: --check with no --target passes now, and fails naming the
        //      .agents copy once a file there goes missing
        expect((await runSkills(project, ['--check'])).exitCode).toBe(0)
        await rm(join(agentsDir, CORE_SKILL, 'SKILL.md'))
        const check = await runSkills(project, ['--check'])
        expect(check.exitCode).toBe(1)
        expect(`${check.stdout}\n${check.stderr}`).toContain('.agents/skills')

        // AND: --target claude still writes .claude/skills alone
        const claudeOnly = await makeProject()
        try {
          expect((await runSkills(claudeOnly, ['--target', 'claude'])).exitCode).toBe(0)
          expect(existsSync(join(claudeOnly, CLAUDE_SKILLS_DIR, CORE_SKILL, 'SKILL.md'))).toBe(true)
          expect(existsSync(join(claudeOnly, '.agents'))).toBe(false)
        } finally {
          await rm(claudeOnly, { recursive: true, force: true })
        }
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SKILLS-047: when .claude/skills links to .agents/skills inside the project, sovrium skills and sovrium init write the skills once, keep one record, and say so',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose .claude/skills is a link to its own
      //        .agents/skills — one folder shared by every AI tool — and an
      //        empty directory set up the same way for init
      const project = await makeProject()
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-skills-047-'))
      const scaffold = join(workspace, 'app')
      try {
        for (const root of [project, scaffold]) {
          await mkdir(join(root, '.agents', 'skills'), { recursive: true })
          await mkdir(join(root, '.claude'), { recursive: true })
          await symlink(join(root, '.agents', 'skills'), join(root, CLAUDE_SKILLS_DIR))
        }

        // WHEN: the verb runs with no --target, and init scaffolds into the
        //       second directory
        const run = await runSkills(project)
        const init = await captureCliCommand('init', [scaffold])

        for (const [root, result] of [
          [project, run],
          [scaffold, init],
        ] as const) {
          const output = `${result.stdout}\n${result.stderr}`
          expect(result.exitCode, output).toBe(0)
          const shared = join(root, '.agents', 'skills')

          // THEN: the shared folder holds every shipped skill, once
          expect(existsSync(join(shared, CORE_SKILL, 'SKILL.md'))).toBe(true)
          expect(lstatSync(join(root, CLAUDE_SKILLS_DIR)).isSymbolicLink()).toBe(true)

          // AND: one record, whose every file matches its bytes on disk — a
          //      second write under the other target would have left two
          //      records fighting over one file
          const records = readdirSync(shared).filter((name) => name.startsWith('.sovrium-skills'))
          expect(records).toEqual([MANIFEST_FILE])
          const manifest = readManifest(shared)
          for (const entry of manifest.files) {
            expect(sha256(readFileSync(join(shared, entry.path))), entry.path).toBe(entry.sha256)
          }

          // AND: one line says the two folders are the same and were written once
          const line = output
            .split('\n')
            .find((text) => text.includes('.claude/skills') && text.includes('.agents/skills'))
          expect(line, `no line names both folders:\n${output}`).toBeDefined()
        }

        // AND: a second run of the verb is a no-op: --check passes
        expect((await runSkills(project, ['--check'])).exitCode).toBe(0)
      } finally {
        await rm(project, { recursive: true, force: true })
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression) — the mechanics, in one project
  // ==========================================================================

  test(
    'CLI-COMMANDS-SKILLS-REGRESSION: writing, refreshing, refusing, checking and targeting skills from source',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      const project = await makeProject()
      const skillsDir = join(project, CLAUDE_SKILLS_DIR)
      const version = await currentVersion()
      try {
        await test.step('CLI-COMMANDS-SKILLS-012: --check fails before anything is written', async () => {
          expect((await runSkills(project, ['--check'])).exitCode).toBe(1)
          expect(existsSync(skillsDir)).toBe(false)
        })

        await test.step('CLI-COMMANDS-SKILLS-048: --check given a value only reports', async () => {
          for (const asked of ['--check=true', '--check=false']) {
            const { stdout, stderr, exitCode } = await runSkills(project, [asked])
            expect(existsSync(skillsDir), asked).toBe(false)
            expect(`${stdout}\n${stderr}`, asked).toContain(`${CORE_SKILL}/SKILL.md`)
            expect(exitCode, asked).toBe(1)
          }
        })

        await test.step('CLI-COMMANDS-SKILLS-015: the old agent file is noticed, never deleted', async () => {
          const agentPath = join(project, '.claude', 'agents', 'app-editor.md')
          await mkdir(dirname(agentPath), { recursive: true })
          await writeFile(agentPath, '---\nname: app-editor\n---\n\nEdit app.yaml.\n', 'utf-8')
          const { exitCode, stdout, stderr } = await runSkills(project)
          expect(exitCode).toBe(0)
          expect(`${stdout}\n${stderr}`).toMatch(/app-editor\.md[^\n]*(supersede|replace)/i)
          expect(existsSync(agentPath)).toBe(true)
        })

        await test.step('CLI-COMMANDS-SKILLS-001: every skill, its references, no evals, and the manifest', async () => {
          expect(skillNamesUnder(skillsDir)).toEqual([...EXPECTED_SKILLS])
          const files = listFilesUnder(skillsDir)
          expect(files).toContain(MANIFEST_FILE)
          expect(files.some((file) => file.includes('evals'))).toBe(false)
        })

        await test.step('CLI-COMMANDS-SKILLS-002: frontmatter names, descriptions and version stamps', async () => {
          for (const name of EXPECTED_SKILLS) {
            const { frontmatter } = splitFrontmatter(readSkill(project, name))
            expect(frontmatter.name).toBe(name)
            const description = String(frontmatter.description ?? '')
            expect(description.length).toBeGreaterThan(0)
            expect(description.length).toBeLessThanOrEqual(1024)
            expect(
              String((frontmatter.metadata as Record<string, unknown>)['product-version'])
            ).toMatch(stampOf(version))
          }
        })

        await test.step('CLI-COMMANDS-SKILLS-003: the manifest digests match the bytes on disk', async () => {
          const manifest = readManifest(skillsDir)
          expect([manifest.format, manifest.schemaVersion, manifest.target]).toEqual([
            'sovrium-skills',
            1,
            'claude',
          ])
          expect(manifest.engine).toMatch(stampOf(version))
          for (const file of manifest.files) {
            expect(sha256(readFileSync(join(skillsDir, file.path)))).toBe(file.sha256)
          }
        })

        await test.step('CLI-COMMANDS-SKILLS-005: a second run changes no byte', async () => {
          const before = readFileSync(join(skillsDir, MANIFEST_FILE), 'utf-8')
          expect((await runSkills(project)).exitCode).toBe(0)
          expect(readFileSync(join(skillsDir, MANIFEST_FILE), 'utf-8')).toBe(before)
          expect((await runSkills(project, ['--check'])).exitCode).toBe(0)
        })

        await test.step('CLI-COMMANDS-SKILLS-006: a stale, unedited file is replaced', async () => {
          const current = readSkill(project, CORE_SKILL)
          await ageOwnedFile(skillsDir, `${CORE_SKILL}/SKILL.md`, '0.1.0')
          expect((await runSkills(project)).exitCode).toBe(0)
          expect(readSkill(project, CORE_SKILL)).toBe(current)
          expect(readManifest(skillsDir).engine).toMatch(stampOf(version))
        })

        await test.step('CLI-COMMANDS-SKILLS-010: a lost manifest is rebuilt by adoption', async () => {
          const expected = readManifest(skillsDir).files
          await rm(join(skillsDir, MANIFEST_FILE))
          expect((await runSkills(project)).exitCode).toBe(0)
          expect(readManifest(skillsDir).files).toEqual(expected)
        })

        await test.step('CLI-COMMANDS-SKILLS-011: another skill in the directory is never touched', async () => {
          const theirs =
            '---\nname: invoice-rules\ndescription: Numbering.\n---\n\nINV-YYYY-NNNN.\n'
          await mkdir(join(skillsDir, 'invoice-rules'), { recursive: true })
          await writeFile(join(skillsDir, 'invoice-rules', 'SKILL.md'), theirs, 'utf-8')
          expect((await runSkills(project, ['--force'])).exitCode).toBe(0)
          expect(readFileSync(join(skillsDir, 'invoice-rules', 'SKILL.md'), 'utf-8')).toBe(theirs)
        })

        await test.step('CLI-COMMANDS-SKILLS-007: a refresh keeps an edited file, names it, and refreshes the rest', async () => {
          const edited = `${readSkill(project, CORE_SKILL)}\nOur house rule.\n`
          await writeFile(join(skillsDir, CORE_SKILL, 'SKILL.md'), edited, 'utf-8')
          const tokensPath = join(skillsDir, 'sovrium-design', 'references', 'tokens.md')
          const shippedTokens = readFileSync(tokensPath, 'utf-8')
          await rm(tokensPath)
          const { exitCode, stdout, stderr } = await runSkills(project)
          const output = `${stdout}\n${stderr}`
          expect(exitCode, output).toBe(0)
          const keptLine = output
            .split('\n')
            .find((line) => line.includes(`${CORE_SKILL}/SKILL.md`))
          expect(keptLine).toMatch(/kept|edited/i)
          expect(output).toContain('--force')
          expect(readSkill(project, CORE_SKILL)).toBe(edited)
          expect(readFileSync(tokensPath, 'utf-8')).toBe(shippedTokens)
        })

        await test.step('CLI-COMMANDS-SKILLS-008: --force restores the listed file only', async () => {
          const edited = `${readSkill(project, CORE_SKILL)}\nOur house rule.\n`
          await writeFile(join(skillsDir, CORE_SKILL, 'SKILL.md'), edited, 'utf-8')
          const notes = '# Team notes\n'
          await writeFile(join(skillsDir, CORE_SKILL, 'team-notes.md'), notes, 'utf-8')
          expect((await runSkills(project, ['--force'])).exitCode).toBe(0)
          expect(readSkill(project, CORE_SKILL)).not.toContain('Our house rule.')
          expect(readFileSync(join(skillsDir, CORE_SKILL, 'team-notes.md'), 'utf-8')).toBe(notes)
        })

        await test.step('CLI-COMMANDS-SKILLS-014: a dropped, unedited skill is removed', async () => {
          const retired = '---\nname: sovrium-retired\ndescription: Retired.\n---\n\nOld.\n'
          await mkdir(join(skillsDir, 'sovrium-retired'), { recursive: true })
          await writeFile(join(skillsDir, 'sovrium-retired', 'SKILL.md'), retired, 'utf-8')
          const manifest = readManifest(skillsDir)
          await writeFile(
            join(skillsDir, MANIFEST_FILE),
            JSON.stringify({
              ...manifest,
              files: [
                ...manifest.files,
                { path: 'sovrium-retired/SKILL.md', sha256: sha256(Buffer.from(retired)) },
              ],
            }),
            'utf-8'
          )
          expect((await runSkills(project)).exitCode).toBe(0)
          expect(existsSync(join(skillsDir, 'sovrium-retired'))).toBe(false)
        })

        await test.step('CLI-COMMANDS-SKILLS-009: a same-name skill with no manifest is refused', async () => {
          const other = await makeProject()
          try {
            const theirs = '---\nname: sovrium-app\ndescription: Ours.\n---\n\nOurs.\n'
            await mkdir(join(other, CLAUDE_SKILLS_DIR, CORE_SKILL), { recursive: true })
            await writeFile(join(other, CLAUDE_SKILLS_DIR, CORE_SKILL, 'SKILL.md'), theirs, 'utf-8')
            expect((await runSkills(other, ['--force'])).exitCode).toBe(1)
            expect(readSkill(other, CORE_SKILL)).toBe(theirs)
          } finally {
            await rm(other, { recursive: true, force: true })
          }
        })

        await test.step('CLI-COMMANDS-SKILLS-004: --output writes elsewhere', async () => {
          const elsewhere = await makeProject()
          const cwd = await makeProject()
          try {
            expect((await runSkills(cwd, ['--output', elsewhere])).exitCode).toBe(0)
            expect(existsSync(join(elsewhere, CLAUDE_SKILLS_DIR, MANIFEST_FILE))).toBe(true)
            expect(existsSync(join(cwd, '.claude'))).toBe(false)
          } finally {
            await rm(elsewhere, { recursive: true, force: true })
            await rm(cwd, { recursive: true, force: true })
          }
        })

        await test.step('CLI-COMMANDS-SKILLS-013: targets agents and all, refuses an unknown one', async () => {
          const all = await makeProject()
          try {
            expect((await runSkills(all, ['--target', 'all'])).exitCode).toBe(0)
            expect(readManifest(join(all, AGENTS_SKILLS_DIR)).target).toBe('agents')
            expect(readManifest(join(all, CLAUDE_SKILLS_DIR)).target).toBe('claude')
            expect((await runSkills(all, ['--target', 'cursor'])).exitCode).toBe(1)
          } finally {
            await rm(all, { recursive: true, force: true })
          }
        })

        await test.step('CLI-COMMANDS-SKILLS-016: bare init writes the skills', async () => {
          const workspace = await mkdtemp(join(tmpdir(), 'sovrium-skills-reg-init-'))
          try {
            expect((await captureCliCommand('init', [join(workspace, 'app')])).exitCode).toBe(0)
            expect(skillNamesUnder(join(workspace, 'app', CLAUDE_SKILLS_DIR))).toEqual([
              ...EXPECTED_SKILLS,
            ])
          } finally {
            await rm(workspace, { recursive: true, force: true })
          }
        })

        await test.step('CLI-COMMANDS-SKILLS-017: init --from-url writes the skills', async () => {
          const config = await startConfigHost('name: forked-from-url\n')
          const workspace = await mkdtemp(join(tmpdir(), 'sovrium-skills-reg-url-'))
          try {
            const target = join(workspace, 'app')
            const forked = await captureCliCommand(
              'init',
              ['--from-url', `${config.origin}/starter.yaml`, target],
              { env: REMOTE_ENV }
            )
            expect(forked.exitCode, forked.stderr).toBe(0)
            expect(existsSync(join(target, CLAUDE_SKILLS_DIR, MANIFEST_FILE))).toBe(true)
          } finally {
            config.server.close()
            await rm(workspace, { recursive: true, force: true })
          }
        })

        await test.step('CLI-COMMANDS-SKILLS-018: help does not run the verb, and the top-level help lists it', async () => {
          const fresh = await makeProject()
          try {
            expect((await runSkills(fresh, ['--help'])).exitCode).toBe(0)
            expect(existsSync(join(fresh, '.claude'))).toBe(false)
            expect((await captureCliCommand('--help', [])).stdout).toMatch(/^\s+sovrium skills\b/m)
          } finally {
            await rm(fresh, { recursive: true, force: true })
          }
        })

        await test.step('CLI-COMMANDS-SKILLS-019: the binary writes the same bytes, where it can run', async () => {
          // A stale or absent binary skips this step alone: the other steps
          // need no binary, so `test.skip()` here would hide them all.
          const unfit = await compiledBinaryUnfitFor019()
          if (unfit !== undefined) {
            test.info().annotations.push({
              type: 'skipped-step',
              description: `CLI-COMMANDS-SKILLS-019: ${unfit}`,
            })
            return
          }
          const fromBinary = await makeProject()
          const fromSource = await makeProject()
          try {
            expect((await runSkills(fromSource)).exitCode).toBe(0)
            expect(
              (await captureCliCommand(BINARY_PATH, ['skills'], { cwd: fromBinary })).exitCode
            ).toBe(0)
            const files = listFilesUnder(join(fromSource, CLAUDE_SKILLS_DIR))
            expect(listFilesUnder(join(fromBinary, CLAUDE_SKILLS_DIR))).toEqual(files)
            for (const file of files) {
              expect(
                readFileSync(join(fromBinary, CLAUDE_SKILLS_DIR, file)).equals(
                  readFileSync(join(fromSource, CLAUDE_SKILLS_DIR, file))
                )
              ).toBe(true)
            }
            const agent = readFileSync(join(fromSource, AGENT_DIR, AGENT_FILE))
            expect(agent.equals(readFileSync(AGENT_SOURCE))).toBe(true)
            expect(readFileSync(join(fromBinary, AGENT_DIR, AGENT_FILE)).equals(agent)).toBe(true)
          } finally {
            await rm(fromBinary, { recursive: true, force: true })
            await rm(fromSource, { recursive: true, force: true })
          }
        })

        await test.step('CLI-COMMANDS-SKILLS-038: the agent file is written and recorded under agents', async () => {
          await expectAgentFileWritten()
        })

        await test.step('CLI-COMMANDS-SKILLS-039: the agents target writes no agent file, all writes one', async () => {
          await expectAgentFileOnlyForClaudeTarget()
        })

        await test.step('CLI-COMMANDS-SKILLS-040: the agent file follows the skill refresh states', async () => {
          await expectAgentFileRefreshStates()
        })

        await test.step('CLI-COMMANDS-SKILLS-044: an agent file switched to Haiku is kept on refresh, and --check agrees', async () => {
          const agentPath = join(project, AGENT_DIR, AGENT_FILE)
          const tokensPath = join(skillsDir, 'sovrium-design', 'references', 'tokens.md')
          expect((await runSkills(project)).exitCode).toBe(0)
          const shippedTokens = readFileSync(tokensPath, 'utf-8')
          const haiku = readAgentFile(project).replace('model: inherit', 'model: haiku')
          await writeFile(agentPath, haiku, 'utf-8')
          await rm(tokensPath)
          expect((await runSkills(project, ['--check'])).exitCode).toBe(1)
          const refresh = await runSkills(project)
          expect(refresh.exitCode).toBe(0)
          expect(readAgentFile(project)).toBe(haiku)
          expect(readFileSync(tokensPath, 'utf-8')).toBe(shippedTokens)
          const after = await runSkills(project, ['--check'])
          expect(after.exitCode).toBe(0)
          expect(`${after.stdout}\n${after.stderr}`).toContain(AGENT_FILE)
          expect((await runSkills(project, ['--force'])).exitCode).toBe(0)
        })

        await test.step('CLI-COMMANDS-SKILLS-042: init keeps an existing agent file and skips a linked folder', async () => {
          await expectInitKeepsAnExistingAgentFile()
        })
      } finally {
        await rm(project, { recursive: true, force: true })
      }

      {
        await test.step('CLI-COMMANDS-SKILLS-REGRESSION-3: no run of sovrium skills or sovrium init writes, overwrites or deletes through a symlink — CLI-COMMANDS-SKILLS-029: links at a file, a directory and the manifest refuse the run', async () => {
          await expectDanglingSkillFileLinkRefused()
          await expectLinkedSkillDirectoryRefused()
          await expectLinkedManifestRefused()
        })

        await test.step('CLI-COMMANDS-SKILLS-030: --force leaves the link target untouched', async () => {
          await expectForceDoesNotWriteThroughALink()
        })

        await test.step('CLI-COMMANDS-SKILLS-031: init skips a linked skill directory', async () => {
          await expectInitSkipsALinkedSkillDirectory()
        })

        await test.step('CLI-COMMANDS-SKILLS-032: a linked root inside the project only', async () => {
          await expectLinkedRootAllowedOnlyInsideTheProject()
        })

        await test.step('CLI-COMMANDS-SKILLS-046: with no --target the verb writes the skills to both .claude/skills and .agents/skills, the agent file once, and --check reads both', async () => {
          // GIVEN: a project holding one app.yaml and no skills yet. A project is
          //        opened by Claude Code, Cursor, Codex, Copilot or Gemini CLI alike,
          //        so the default writes where each of them looks
          const project = await makeProject()
          const claudeDir = join(project, CLAUDE_SKILLS_DIR)
          const agentsDir = join(project, AGENTS_SKILLS_DIR)
          try {
            // WHEN: the verb runs with no --target
            const run = await runSkills(project)
            expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0)

            // THEN: both folders hold every shipped skill, byte for byte the same,
            //       each with its own record
            expect(skillNamesUnder(claudeDir)).toEqual([...EXPECTED_SKILLS].toSorted())
            const written = listFilesUnder(claudeDir).filter((file) => file !== MANIFEST_FILE)
            expect(written.length).toBeGreaterThan(EXPECTED_SKILLS.length)
            expect(listFilesUnder(agentsDir).filter((file) => file !== MANIFEST_FILE)).toEqual(
              written
            )
            for (const file of written) {
              expect(
                readFileSync(join(agentsDir, file)).equals(readFileSync(join(claudeDir, file))),
                `${file} differs between the two folders`
              ).toBe(true)
            }
            expect(readManifest(claudeDir).target).toBe('claude')
            expect(readManifest(agentsDir).target).toBe('agents')

            // AND: the agent file is Claude Code's, written once, under .claude/
            expect(existsSync(join(project, AGENT_DIR, AGENT_FILE))).toBe(true)
            expect(existsSync(join(project, '.agents', 'agents'))).toBe(false)

            // AND: --check with no --target passes now, and fails naming the
            //      .agents copy once a file there goes missing
            expect((await runSkills(project, ['--check'])).exitCode).toBe(0)
            await rm(join(agentsDir, CORE_SKILL, 'SKILL.md'))
            const check = await runSkills(project, ['--check'])
            expect(check.exitCode).toBe(1)
            expect(`${check.stdout}\n${check.stderr}`).toContain('.agents/skills')

            // AND: --target claude still writes .claude/skills alone
            const claudeOnly = await makeProject()
            try {
              expect((await runSkills(claudeOnly, ['--target', 'claude'])).exitCode).toBe(0)
              expect(existsSync(join(claudeOnly, CLAUDE_SKILLS_DIR, CORE_SKILL, 'SKILL.md'))).toBe(
                true
              )
              expect(existsSync(join(claudeOnly, '.agents'))).toBe(false)
            } finally {
              await rm(claudeOnly, { recursive: true, force: true })
            }
          } finally {
            await rm(project, { recursive: true, force: true })
          }
        })

        await test.step('CLI-COMMANDS-SKILLS-047: when .claude/skills links to .agents/skills inside the project, sovrium skills and sovrium init write the skills once, keep one record, and say so', async () => {
          // GIVEN: a project whose .claude/skills is a link to its own
          //        .agents/skills — one folder shared by every AI tool — and an
          //        empty directory set up the same way for init
          const project = await makeProject()
          const workspace = await mkdtemp(join(tmpdir(), 'sovrium-skills-047-'))
          const scaffold = join(workspace, 'app')
          try {
            for (const root of [project, scaffold]) {
              await mkdir(join(root, '.agents', 'skills'), { recursive: true })
              await mkdir(join(root, '.claude'), { recursive: true })
              await symlink(join(root, '.agents', 'skills'), join(root, CLAUDE_SKILLS_DIR))
            }

            // WHEN: the verb runs with no --target, and init scaffolds into the
            //       second directory
            const run = await runSkills(project)
            const init = await captureCliCommand('init', [scaffold])

            for (const [root, result] of [
              [project, run],
              [scaffold, init],
            ] as const) {
              const output = `${result.stdout}\n${result.stderr}`
              expect(result.exitCode, output).toBe(0)
              const shared = join(root, '.agents', 'skills')

              // THEN: the shared folder holds every shipped skill, once
              expect(existsSync(join(shared, CORE_SKILL, 'SKILL.md'))).toBe(true)
              expect(lstatSync(join(root, CLAUDE_SKILLS_DIR)).isSymbolicLink()).toBe(true)

              // AND: one record, whose every file matches its bytes on disk — a
              //      second write under the other target would have left two
              //      records fighting over one file
              const records = readdirSync(shared).filter((name) =>
                name.startsWith('.sovrium-skills')
              )
              expect(records).toEqual([MANIFEST_FILE])
              const manifest = readManifest(shared)
              for (const entry of manifest.files) {
                expect(sha256(readFileSync(join(shared, entry.path))), entry.path).toBe(
                  entry.sha256
                )
              }

              // AND: one line says the two folders are the same and were written once
              const line = output
                .split('\n')
                .find((text) => text.includes('.claude/skills') && text.includes('.agents/skills'))
              expect(line, `no line names both folders:\n${output}`).toBeDefined()
            }

            // AND: a second run of the verb is a no-op: --check passes
            expect((await runSkills(project, ['--check'])).exitCode).toBe(0)
          } finally {
            await rm(project, { recursive: true, force: true })
            await rm(workspace, { recursive: true, force: true })
          }
        })
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST 2 (@regression) — what the written skills say
  // ==========================================================================

  // REGRESSION-SPLIT: suite-perf 125s — this walk alone took 124.7 s on CI; folded with the other stories it would pass 120 s, and a retry re-runs the whole test
  test(
    'CLI-COMMANDS-SKILLS-REGRESSION-2: the written skills carry the old agent guidance, live addresses and current references',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      const project = await makeProject()
      const skillsDir = join(project, CLAUDE_SKILLS_DIR)
      try {
        expect((await runSkills(project)).exitCode).toBe(0)
        const { body } = splitFrontmatter(readSkill(project, CORE_SKILL))
        const prose = readSkillProse(project, CORE_SKILL)

        await test.step('CLI-COMMANDS-SKILLS-020: a tool-only client stays on its tools; the website only in the developer reference', async () => {
          expectDocsGuidanceInCoreSkill(
            body,
            readSkillReference(project, CORE_SKILL, 'developer-loop.md')
          )
        })

        await test.step('CLI-COMMANDS-SKILLS-021: a bounded loop of validate, watch, browser and API checks', async () => {
          expectVerificationLoopInCoreSkill(prose)
        })

        await test.step('CLI-COMMANDS-SKILLS-022: an omitted field id is positional, a removed one is never taken again', async () => {
          expectPositionalIdRuleInDataModelSkill(readWholeSkill(project, DATA_MODEL_SKILL))
        })

        await test.step('CLI-COMMANDS-SKILLS-023: sovrium mcp with --project on one line', async () => {
          expectMcpInvocationInCoreSkill(prose)
        })

        await test.step('CLI-COMMANDS-SKILLS-024: the MCP write loop in order', async () => {
          expectWriteLoopInCoreSkill(prose)
        })

        await test.step('CLI-COMMANDS-SKILLS-025: read-only only beside the switch', async () => {
          expectQualifiedReadOnlyInCoreSkill(prose)
        })

        await test.step('CLI-COMMANDS-SKILLS-045: the entry file teaches the edit operations first', async () => {
          expectOperationsFirstInCoreSkill(body)
        })

        await test.step('CLI-COMMANDS-SKILLS-026: every cited docs address resolves', async () => {
          const cited = listFilesUnder(skillsDir)
            .filter((file) => file.endsWith('.md'))
            .flatMap((file) => citedDocsInvocations(readFileSync(join(skillsDir, file), 'utf-8')))
            .filter(
              (args) => !args.startsWith('search ') && !/[<>]/.test(args) && !args.startsWith('[')
            )
          expect(cited.length).toBeGreaterThan(0)
          expect(await danglingDocsAddresses(cited)).toEqual([])
        })

        await test.step('CLI-COMMANDS-SKILLS-027: the generated references are current', async () => {
          expect(
            (await captureCliCommand('run', ['build:skill-references', '--check'])).exitCode
          ).toBe(0)
        })

        await test.step('CLI-COMMANDS-SKILLS-028: every linked reference exists one level deep', async () => {
          for (const name of EXPECTED_SKILLS) {
            for (const match of readSkill(project, name).matchAll(/\]\((references\/[^)#\s]+)/g)) {
              const target = match[1] ?? ''
              expect(target.split('/')).toHaveLength(2)
              expect(existsSync(join(skillsDir, name, target)), `${name}/${target}`).toBe(true)
            }
          }
        })

        await test.step('CLI-COMMANDS-SKILLS-033: the reporting skill ships, and sends a vulnerability to the private form', async () => {
          await expectReportingSkillWritten()
        })

        await test.step('CLI-COMMANDS-SKILLS-034: the design skill names its verb and key, no theme: key', async () => {
          expectDesignSkillProse(
            readSkillProse(project, 'sovrium-design'),
            readWholeSkill(project, 'sovrium-design')
          )
        })

        await test.step('CLI-COMMANDS-SKILLS-035: the security skill names the forgotten defaults and the 404', async () => {
          expectSecuritySkillProse(readSkillProse(project, 'sovrium-security'))
        })

        await test.step('CLI-COMMANDS-SKILLS-036: the performance skill names its levers, no byte figure', async () => {
          expectPerformanceSkillProse(
            readSkillProse(project, 'sovrium-performance'),
            readWholeSkill(project, 'sovrium-performance')
          )
        })

        await test.step('CLI-COMMANDS-SKILLS-037: the agents skill teaches an AI that reaches what its user may', async () => {
          expectAgentsSkillProse(
            readSkillProse(project, 'sovrium-agents'),
            readWholeSkill(project, 'sovrium-agents')
          )
        })

        await test.step('CLI-COMMANDS-SKILLS-041: the agent file names the loop, live addresses only', async () => {
          await expectAgentFileBody()
        })

        await test.step('CLI-COMMANDS-SKILLS-043: the pages skill carries the design-first canvas loop', async () => {
          expectPagesSkillDesignFirst(readSkillProse(project, 'sovrium-pages'))
        })
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )
})
