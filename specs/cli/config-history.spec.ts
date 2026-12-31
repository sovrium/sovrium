/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'

/**
 * E2E Tests for `sovrium history` — every config a server applied, kept,
 * compared and restored from the command line
 *
 * Source: docs/user-stories/as-developer/cli/config-history.md
 * US: US-CLI-CONFIG-HISTORY
 *
 * Two kinds of criterion live here. 001 and 002 are about the WRITERS, so they
 * boot a real server without `--watch` (the watch writer is already held by
 * `specs/cli/starting-server/watch-config-graph.spec.ts`, 008 to 012). Every
 * other criterion is about the verb, which reads and writes files and starts
 * no server, so its history is SEEDED by hand in the layout the watch writer
 * uses: one directory per version, named `<ISO instant with : and . as
 * ->-<12-hex config hash>`, holding the graph at its project-relative paths. A
 * seeded version has no `<name>.json` record, which is exactly what an older
 * binary left behind, so those criteria also hold the "listed with source
 * unknown" fallback.
 *
 * The whole file spawns: `sovrium history` is a CLI process, and the two
 * writer criteria need a server the CLI can signal.
 */

/** A version directory name, in the writer's own format. */
function versionName(isoInstant: string, hash: string): string {
  return `${isoInstant.replace(/[:.]/g, '-')}-${hash}`
}

/** Write a file tree (relative paths → contents) under `dir`, creating parents. */
async function writeTree(dir: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = join(dir, relativePath)
    await mkdir(dirname(absolutePath), { recursive: true })
    await writeFile(absolutePath, content, 'utf-8')
  }
}

/** A split YAML app: `app.yaml` pulls its pages from `pages.yaml` through `$ref`. */
function splitApp(pageText: string): Readonly<Record<string, string>> {
  return {
    'app.yaml': ['name: bistro-site', 'pages:', '  $ref: ./pages.yaml', ''].join('\n'),
    'pages.yaml': [
      '- name: home',
      '  path: /',
      '  components:',
      '    - type: text',
      // Quoted: a page text such as `Opening hours: 9 to 5` holds `: `, which
      // a plain YAML scalar cannot.
      `      content: '${pageText}'`,
      '',
    ].join('\n'),
  }
}

/** {@link splitApp} plus one OAuth connection whose secret is read from the environment. */
function splitAppWithConnection(pageText: string): Readonly<Record<string, string>> {
  return {
    ...splitApp(pageText),
    'app.yaml': [
      'name: bistro-site',
      'pages:',
      '  $ref: ./pages.yaml',
      'env:',
      '  - key: CRM_CLIENT_SECRET',
      '    description: Client secret of the CRM connection',
      'connections:',
      '  - name: crm',
      '    type: oauth2',
      '    label: CRM',
      '    props:',
      '      provider: hubspot',
      '      clientId: crm-client-id',
      "      clientSecret: '$env.CRM_CLIENT_SECRET'",
      '      authorizationUrl: https://crm.example.com/oauth/authorize',
      '      tokenUrl: https://crm.example.com/oauth/token',
      '      scopes: [contacts]',
      '',
    ].join('\n'),
  }
}

/** The same app with one page property AppSchema refuses. */
function refusedApp(pageText: string): Readonly<Record<string, string>> {
  return {
    ...splitApp(pageText),
    'pages.yaml': [
      '- name: home',
      '  path: /',
      '  not_a_real_property: true',
      '  components:',
      '    - type: text',
      `      content: ${pageText}`,
      '',
    ].join('\n'),
  }
}

/** A single-file app with one OAuth connection, its secret written in the file. */
function connectionApp(options: {
  readonly clientIdReference: string
  readonly literalSecret: string
}): Readonly<Record<string, string>> {
  return {
    'app.yaml': [
      'name: crm-sync',
      'connections:',
      '  - name: crm',
      '    type: oauth2',
      '    label: CRM',
      '    props:',
      '      provider: hubspot',
      `      clientId: '${options.clientIdReference}'`,
      `      clientSecret: '${options.literalSecret}'`,
      '      authorizationUrl: https://crm.example.com/oauth/authorize',
      '      tokenUrl: https://crm.example.com/oauth/token',
      '      scopes: [contacts]',
      '',
    ].join('\n'),
  }
}

/** A fresh project directory and a fresh data directory beside it. */
async function makeWorkspace(prefix: string): Promise<{
  readonly projectDir: string
  readonly dataDir: string
  readonly configPath: string
  readonly cleanup: () => Promise<void>
}> {
  const base = await mkdtemp(join(tmpdir(), `sovrium-history-${prefix}-`))
  const projectDir = join(base, 'project')
  const dataDir = join(base, 'data')
  await mkdir(projectDir, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  return {
    projectDir,
    dataDir,
    configPath: join(projectDir, 'app.yaml'),
    cleanup: () => rm(base, { recursive: true, force: true }),
  }
}

/** The crm app: it lists the brand kit and takes its connections from it. */
const sharedHistoryAppYaml = (name: string): string =>
  [
    `name: ${name}`,
    'sharedFolders:',
    '  - ../../brand-kit',
    'connections:',
    '  $ref: ../../brand-kit/connections.yaml',
    '',
  ].join('\n')

/** The brand kit's connections file: one OAuth connection, its secret written in the file. */
const sharedConnectionsYaml = (options: {
  readonly label: string
  readonly secret: string
}): string =>
  [
    '- name: crm',
    '  type: oauth2',
    `  label: ${options.label}`,
    '  props:',
    '    provider: hubspot',
    '    clientId: crm-client-id',
    `    clientSecret: '${options.secret}'`,
    '    authorizationUrl: https://crm.example.com/oauth/authorize',
    '    tokenUrl: https://crm.example.com/oauth/token',
    '    scopes: [contacts]',
    '',
  ].join('\n')

/**
 * `atelier-suite/` with a brand kit holding the connections file and
 * `apps/crm/` reading it, plus a data directory, under a fresh temp folder
 * resolved to its real path.
 */
async function makeSharedHistoryMonorepo(): Promise<{
  readonly appDir: string
  readonly configPath: string
  readonly dataDir: string
  readonly sharedConnections: string
  readonly cleanup: () => Promise<void>
}> {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-history-shared-')))
  const root = join(base, 'atelier-suite')
  const appDir = join(root, 'apps', 'crm')
  const dataDir = join(base, 'data')
  const sharedConnections = join(root, 'brand-kit', 'connections.yaml')
  await writeTree(root, {
    'brand-kit/connections.yaml': sharedConnectionsYaml({
      label: 'CRM',
      secret: 'first-crm-secret-2207',
    }),
    'apps/crm/app.yaml': sharedHistoryAppYaml('crm'),
  })
  await mkdir(dataDir, { recursive: true })
  return {
    appDir,
    configPath: join(appDir, 'app.yaml'),
    dataDir,
    sharedConnections,
    cleanup: () => rm(base, { recursive: true, force: true }),
  }
}

/** Seed one version the way the writer lays it out. */
async function seedVersion(
  dataDir: string,
  name: string,
  files: Readonly<Record<string, string>>
): Promise<void> {
  await writeTree(join(dataDir, 'history', name), files)
}

/**
 * Version directory names, oldest first (the names sort chronologically).
 * A version still being written sits in a dotted folder and is not one yet.
 */
async function versionDirectories(dataDir: string): Promise<readonly string[]> {
  const historyDir = join(dataDir, 'history')
  if (!existsSync(historyDir)) return []
  const entries = await readdir(historyDir, { withFileTypes: true })
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .toSorted()
}

/** Poll until at least `count` versions exist, or the budget runs out; answers what it last saw. */
async function waitForVersions(
  dataDir: string,
  count: number,
  budgetMs: number
): Promise<readonly string[]> {
  const deadline = Date.now() + budgetMs
  let seen = await versionDirectories(dataDir)
  while (seen.length < count && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    seen = await versionDirectories(dataDir)
  }
  return seen
}

/** Every file under `dir`, as relative paths. */
async function filesUnder(dir: string, prefix = ''): Promise<readonly string[]> {
  const entries = await readdir(join(dir, prefix), { withFileTypes: true })
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const relativePath = prefix === '' ? entry.name : join(prefix, entry.name)
      return entry.isDirectory() ? filesUnder(dir, relativePath) : [relativePath]
    })
  )
  return nested.flat()
}

/** Run `sovrium history …` against one data directory. */
function runHistory(
  args: readonly string[],
  dataDir: string,
  extraEnv: Readonly<Record<string, string>> = {}
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
  return captureCliCommand('history', args, {
    env: { SOVRIUM_DATA_DIR: dataDir, ...extraEnv },
  })
}

/** The shape `sovrium history --json` prints. */
interface HistoryDocument {
  readonly format: string
  readonly schemaVersion: number
  readonly engine: string
  readonly directory: string
  readonly limit: number
  readonly versions: ReadonlyArray<{
    readonly number: number
    readonly name: string
    readonly hash: string
    readonly recordedAt: string
    readonly source: string
    readonly message: string | null
    readonly root: string
    readonly files: readonly string[]
    readonly current: boolean
  }>
}

/** `sovrium history <config> --json`, parsed. */
async function readHistoryJson(configPath: string, dataDir: string): Promise<HistoryDocument> {
  const { stdout, exitCode } = await runHistory([configPath, '--json'], dataDir)
  expect(exitCode).toBe(0)
  return JSON.parse(stdout) as HistoryDocument
}

/** The version this checkout reports, and therefore the one the CLI runs as. */
async function readRunningVersion(): Promise<string> {
  const pkg = JSON.parse(await readFile('package.json', 'utf-8')) as { version: string }
  return pkg.version
}

/** One list line: number, UTC date, hash, source, and anything after (message, `current`). */
const LIST_LINE =
  /^\s*(\d+)\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC)\s+([0-9a-f]{12})\s+(\S+)(.*)$/

/** The list lines of a text `sovrium history`, in printed order. */
function listLines(stdout: string): ReadonlyArray<RegExpMatchArray> {
  return stdout
    .split('\n')
    .map((line) => line.match(LIST_LINE))
    .filter((match): match is RegExpMatchArray => match !== null)
}

/** One page as its own `$ref` file. */
function pageFile(name: string, path: string, text: string): string {
  return [
    `name: ${name}`,
    `path: ${path}`,
    'components:',
    '  - type: text',
    `    content: "${text}"`,
    '',
  ].join('\n')
}

/**
 * A TypeScript app whose module, when RUN, writes `markerPath`. Reading the
 * file as text runs nothing, so the marker proves whether a command executed it.
 */
function markerTsApp(markerPath: string, bannerText: string): Readonly<Record<string, string>> {
  return {
    'app.ts': [
      "import { writeFileSync } from 'node:fs'",
      `writeFileSync(${JSON.stringify(markerPath)}, 'ran')`,
      'export default {',
      "  name: 'marker-app',",
      `  pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: ${JSON.stringify(bannerText)} }] }],`,
      '}',
      '',
    ].join('\n'),
  }
}

/** A split app whose pages live in `config/pages.yaml`. */
function nestedApp(name: string, text: string): Readonly<Record<string, string>> {
  return {
    'app.yaml': [`name: ${name}`, 'pages:', '  $ref: ./config/pages.yaml', ''].join('\n'),
    'config/pages.yaml': splitApp(text)['pages.yaml']!,
  }
}

/**
 * The pid of a process that has just exited, so a leftover named after it
 * belongs to a dead process. A fixed number is not: on a busy machine any pid
 * may be live. Checked with `kill(pid, 0)` answering ESRCH, and retried with a
 * new short-lived process otherwise.
 */
async function deadPid(): Promise<number> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' })
    const pid = child.pid
    await new Promise<void>((resolve) => child.once('exit', () => resolve()))
    if (pid === undefined) continue
    try {
      process.kill(pid, 0)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return pid
    }
  }
  throw new Error('no short-lived process left a dead pid after five attempts')
}

/** The hash a restore printed in `Recorded the files this restore replaces as version <hash>`. */
function recordedHash(stdout: string): string | undefined {
  return stdout.match(/Recorded the files this restore replaces as version ([0-9a-f]{12})/)?.[1]
}

/** Every file of every version, read back: true when one of them holds `text` at `relativePath`. */
async function someVersionHolds(
  dataDir: string,
  relativePath: string,
  text: string
): Promise<boolean> {
  for (const name of await versionDirectories(dataDir)) {
    const content = await readFile(join(dataDir, 'history', name, relativePath), 'utf-8').catch(
      () => ''
    )
    if (content.includes(text)) return true
  }
  return false
}

// Seeded versions shared by the verb criteria. Two instants a minute apart,
// so the names sort the way the instants do.
const SPRING = versionName('2026-11-01T09:00:00.000Z', 'a1b2c3d4e5f6')
const SUMMER = versionName('2026-11-01T09:01:00.000Z', '0f9e8d7c6b5a')

test.describe('US-CLI-CONFIG-HISTORY: keep, compare and restore every config a server applied', () => {
  test(
    'CLI-HISTORY-001: a server started without --watch records the config it booted, without the .env file or its values, in a private directory, and lists it as the current version',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a split YAML project whose connection reads its secret from the
      //        environment, with a `.env` file beside it holding that value
      const workspace = await makeWorkspace('001')
      try {
        await writeTree(workspace.projectDir, {
          ...splitAppWithConnection('Fresh bread every morning'),
          '.env': 'CRM_CLIENT_SECRET=dotenv-secret-7731\n',
        })

        // WHEN: the server is started with plain `sovrium start`, no --watch
        const server = await startCliWithConfigFile(workspace.configPath, {
          dataDir: workspace.dataDir,
          env: { CRM_CLIENT_SECRET: 'dotenv-secret-7731' },
        })
        try {
          // THEN: one version is recorded, holding the whole graph and nothing else
          const versions = await waitForVersions(workspace.dataDir, 1, 15_000)
          expect(versions).toHaveLength(1)
          const versionDir = join(workspace.dataDir, 'history', versions[0]!)
          expect((await filesUnder(versionDir)).toSorted()).toEqual(['app.yaml', 'pages.yaml'])
          expect(await readFile(join(versionDir, 'pages.yaml'), 'utf-8')).toContain(
            'Fresh bread every morning'
          )

          // AND: the secret is kept as the reference the file holds, and no
          //      file of the version holds its value
          expect(await readFile(join(versionDir, 'app.yaml'), 'utf-8')).toContain(
            '$env.CRM_CLIENT_SECRET'
          )
          for (const file of await filesUnder(versionDir)) {
            expect(await readFile(join(versionDir, file), 'utf-8')).not.toContain(
              'dotenv-secret-7731'
            )
          }

          // AND: the version is readable by its owner only
          expect((await stat(versionDir)).mode & 0o077).toBe(0)

          // AND: `sovrium history` lists it as version 1, recorded at boot, current
          const { stdout, exitCode } = await runHistory([workspace.configPath], workspace.dataDir)
          expect(exitCode).toBe(0)
          const lines = listLines(stdout)
          expect(lines).toHaveLength(1)
          expect(lines[0]![1]).toBe('1')
          expect(versions[0]!.endsWith(lines[0]![3]!)).toBe(true)
          expect(lines[0]![4]).toBe('boot')
          expect(lines[0]![5]).toMatch(/\bcurrent\s*$/)
        } finally {
          await server.cleanup()
        }
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-002: sovrium reload --message records the applied config with its message as the newest version, and restarting an unchanged config adds none',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a project booted with plain `sovrium start`, its boot recorded
      const workspace = await makeWorkspace('002')
      try {
        await writeTree(workspace.projectDir, splitApp('Lunch from noon'))
        const first = await startCliWithConfigFile(workspace.configPath, {
          dataDir: workspace.dataDir,
        })
        try {
          expect(await waitForVersions(workspace.dataDir, 1, 15_000)).toHaveLength(1)

          // WHEN: the page is edited and applied with a message
          await writeTree(workspace.projectDir, splitApp('Lunch from half past eleven'))
          const reload = await captureCliCommand(
            'reload',
            ['--message', 'Open earlier on weekdays\nafter the survey'],
            { env: { SOVRIUM_LOCK_DIR: first.lockDir, SOVRIUM_DATA_DIR: workspace.dataDir } }
          )
          expect(reload.exitCode).toBe(0)

          // THEN: a second version exists, newest first in the list, carrying
          //       the message on one line, and it is the current one
          expect(await waitForVersions(workspace.dataDir, 2, 15_000)).toHaveLength(2)
          const afterReload = await readHistoryJson(workspace.configPath, workspace.dataDir)
          expect(afterReload.versions.map((version) => version.source)).toEqual(['reload', 'boot'])
          expect(afterReload.versions[0]!.message).toBe('Open earlier on weekdays after the survey')
          expect(afterReload.versions[0]!.current).toBe(true)
          expect(afterReload.versions[1]!.message).toBeNull()
          expect(afterReload.versions[1]!.current).toBe(false)
        } finally {
          await first.cleanup()
        }

        // WHEN: the same, unchanged config is started again on the same data
        const second = await startCliWithConfigFile(workspace.configPath, {
          dataDir: workspace.dataDir,
        })
        try {
          expect((await fetch(second.url)).status).toBe(200)

          // THEN: no version is added, because the newest already holds these bytes
          expect(await versionDirectories(workspace.dataDir)).toHaveLength(2)
        } finally {
          await second.cleanup()
        }
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-003: --json prints one document with the sovrium-config-history envelope and the typed keys of every version, newest first, an older entry listed with source unknown',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two versions an older binary recorded (no record file beside
      //        them), the project on disk holding the newer one
      const workspace = await makeWorkspace('003')
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Spring menu'))
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Summer menu'))
        await writeTree(workspace.projectDir, splitApp('Summer menu'))

        // WHEN: the list is asked for as JSON
        const { stdout, exitCode } = await runHistory(
          [workspace.configPath, '--json'],
          workspace.dataDir
        )

        // THEN: stdout is one parseable document with the envelope
        expect(exitCode).toBe(0)
        const document = JSON.parse(stdout) as HistoryDocument
        expect(document.format).toBe('sovrium-config-history')
        expect(document.schemaVersion).toBe(1)
        expect(document.engine).toBe(await readRunningVersion())
        expect(document.directory).toBe(join(workspace.dataDir, 'history'))
        expect(document.limit).toBe(20)

        // AND: the versions are newest first, every key typed, the older
        //      binary's entries listed with source unknown and no message
        expect(document.versions).toEqual([
          {
            number: 1,
            name: SUMMER,
            hash: '0f9e8d7c6b5a',
            recordedAt: '2026-11-01T09:01:00.000Z',
            source: 'unknown',
            message: null,
            root: 'app.yaml',
            files: ['app.yaml', 'pages.yaml'],
            current: true,
          },
          {
            number: 2,
            name: SPRING,
            hash: 'a1b2c3d4e5f6',
            recordedAt: '2026-11-01T09:00:00.000Z',
            source: 'unknown',
            message: null,
            root: 'app.yaml',
            files: ['app.yaml', 'pages.yaml'],
            current: false,
          },
        ])
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-004: an empty history says that no version is kept yet and exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose data directory holds no history at all
      const workspace = await makeWorkspace('004')
      try {
        await writeTree(workspace.projectDir, splitApp('Nothing recorded yet'))

        // WHEN: the history is listed
        const { stdout, exitCode } = await runHistory([workspace.configPath], workspace.dataDir)

        // THEN: it says no version is kept yet, how one gets recorded, and succeeds
        expect(exitCode).toBe(0)
        expect(stdout).toContain(
          'No config versions are kept yet. Sovrium records one each time a server starts or applies a configuration.'
        )
        expect(listLines(stdout)).toHaveLength(0)
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-005: history diff prints the changes between two kept versions under one heading per top-level key, the older side first, and compares with the newest by default',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two kept versions whose only difference is the home page's text
      const workspace = await makeWorkspace('005')
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Opening hours: 9 to 5'))
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Opening hours: 8 to 6'))

        // WHEN: the older version is compared, naming it by its hash only
        const byHash = await runHistory(['diff', 'a1b2c3d4e5f6'], workspace.dataDir)

        // THEN: the header names both sides, older first
        expect(byHash.exitCode).toBe(0)
        const lines = byHash.stdout.split('\n')
        expect(lines.find((line) => line.startsWith('--- '))).toContain(SPRING)
        expect(lines.find((line) => line.startsWith('+++ '))).toContain(SUMMER)

        // AND: one hunk for `pages`, none for the unchanged `name`
        expect(lines).toContain('@@ pages @@')
        expect(lines).not.toContain('@@ name @@')

        // AND: the old text on a `-` line before the new text on a `+` line
        const removed = lines.findIndex(
          (line) => line.startsWith('-pages[0]') && line.includes('Opening hours: 9 to 5')
        )
        const added = lines.findIndex(
          (line) => line.startsWith('+pages[0]') && line.includes('Opening hours: 8 to 6')
        )
        expect(removed).toBeGreaterThan(-1)
        expect(added).toBeGreaterThan(removed)

        // AND: naming both sides by their numbers prints the same comparison
        const byNumber = await runHistory(['diff', '2', '1'], workspace.dataDir)
        expect(byNumber.exitCode).toBe(0)
        expect(byNumber.stdout).toBe(byHash.stdout)
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-006: the diff never prints a secret value: a changed secret is reported without its value, and an environment reference is shown as written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two kept versions of a connection whose literal secret was
      //        rotated and whose client id moved to another variable
      const workspace = await makeWorkspace('006')
      try {
        await seedVersion(
          workspace.dataDir,
          SPRING,
          connectionApp({
            clientIdReference: '$env.CRM_CLIENT_ID',
            literalSecret: 'old-literal-secret-4417',
          })
        )
        await seedVersion(
          workspace.dataDir,
          SUMMER,
          connectionApp({
            clientIdReference: '$env.CRM_APP_ID',
            literalSecret: 'new-literal-secret-9902',
          })
        )

        // WHEN: the two are compared, with both variables set in the shell
        const { stdout, exitCode } = await runHistory(['diff', '2', '1'], workspace.dataDir, {
          CRM_CLIENT_ID: 'resolved-client-id-5520',
          CRM_APP_ID: 'resolved-app-id-6631',
        })

        // THEN: neither literal secret appears anywhere in the output
        expect(exitCode).toBe(0)
        expect(stdout).not.toContain('old-literal-secret-4417')
        expect(stdout).not.toContain('new-literal-secret-9902')

        // AND: the rotation is still reported, by path, without a value
        expect(stdout.split('\n')).toContain(
          '~connections[0].props.clientSecret: a secret value changed (not shown)'
        )

        // AND: the client id change shows the references as written, never
        //      the values the shell holds for them
        expect(stdout).toContain('-connections[0].props.clientId: "$env.CRM_CLIENT_ID"')
        expect(stdout).toContain('+connections[0].props.clientId: "$env.CRM_APP_ID"')
        expect(stdout).not.toContain('resolved-client-id-5520')
        expect(stdout).not.toContain('resolved-app-id-6631')
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-007: history restore writes the version files back, records the files it replaced first, and restoring that record puts the project back',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two kept versions, and a project edited by hand since the newer
      //        one, so its files are in no version yet
      const workspace = await makeWorkspace('007')
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Spring menu'))
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Summer menu'))
        await writeTree(workspace.projectDir, splitApp('Summer menu with ice cream'))

        // WHEN: version 2 (the older one) is restored
        const restore = await runHistory(['restore', '2', workspace.configPath], workspace.dataDir)

        // THEN: the project holds the older page again, and only the file that
        //       differed was written
        expect(restore.exitCode).toBe(0)
        expect(await readFile(join(workspace.projectDir, 'pages.yaml'), 'utf-8')).toContain(
          'Spring menu'
        )
        const restoredLine = restore.stdout
          .split('\n')
          .find((line) => line.startsWith('Restored version 2 ('))
        expect(restoredLine).toBeDefined()
        expect(restoredLine!.endsWith('): wrote pages.yaml.')).toBe(true)
        expect(restore.stdout).toContain(
          'A server started with --watch applies it on its own; run sovrium reload to apply it to any other running server.'
        )

        // AND: the hand-edited files it replaced were recorded first, as the
        //      newest version
        const afterRestore = await readHistoryJson(workspace.configPath, workspace.dataDir)
        expect(afterRestore.versions).toHaveLength(3)
        expect(afterRestore.versions[0]!.source).toBe('before-restore')
        const recorded = join(workspace.dataDir, 'history', afterRestore.versions[0]!.name)
        expect(await readFile(join(recorded, 'pages.yaml'), 'utf-8')).toContain(
          'Summer menu with ice cream'
        )

        // AND: the restored version is the current one
        expect(afterRestore.versions.find((version) => version.current)?.name).toBe(SPRING)

        // WHEN: that record is restored in turn
        const redo = await runHistory(['restore', '1', workspace.configPath], workspace.dataDir)

        // THEN: the project is back to the hand-edited page it held before the
        //      first restore
        expect(redo.exitCode).toBe(0)
        expect(await readFile(join(workspace.projectDir, 'pages.yaml'), 'utf-8')).toContain(
          'Summer menu with ice cream'
        )
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-008: history restore --dry-run names the files it would write and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two kept versions, the project holding the newer one
      const workspace = await makeWorkspace('008')
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Spring menu'))
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Summer menu'))
        await writeTree(workspace.projectDir, splitApp('Summer menu'))

        // WHEN: the older version is restored as a dry run
        const { stdout, exitCode } = await runHistory(
          ['restore', SPRING, workspace.configPath, '--dry-run'],
          workspace.dataDir
        )

        // THEN: it names the one file a restore would write
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Would write pages.yaml.')

        // AND: the project and the history are untouched
        expect(await readFile(join(workspace.projectDir, 'pages.yaml'), 'utf-8')).toContain(
          'Summer menu'
        )
        expect(await versionDirectories(workspace.dataDir)).toEqual([SPRING, SUMMER])
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-040: history restore with --dry-run given a value still names the files it would write and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two kept versions, the project holding the newer one
      const workspace = await makeWorkspace('040')
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Spring menu'))
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Summer menu'))
        await writeTree(workspace.projectDir, splitApp('Summer menu'))

        for (const asked of ['--dry-run=true', '--dry-run=false']) {
          // WHEN: the older version is restored, --dry-run given a value
          const { stdout, stderr, exitCode } = await runHistory(
            ['restore', SPRING, workspace.configPath, asked],
            workspace.dataDir
          )

          // THEN: the project and the history are untouched
          expect(
            await readFile(join(workspace.projectDir, 'pages.yaml'), 'utf-8'),
            asked
          ).toContain('Summer menu')
          expect(await versionDirectories(workspace.dataDir), asked).toEqual([SPRING, SUMMER])

          // THEN: it names the one file a restore would write
          expect(stdout, `${asked}: ${stderr}`).toContain('Would write pages.yaml.')
          expect(exitCode, `${asked}: ${stderr}`).toBe(0)
        }
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-009: a version that no longer validates is refused with exit 1 and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a kept version carrying a page property AppSchema refuses, and
      //        a valid project on disk
      const workspace = await makeWorkspace('009')
      try {
        await seedVersion(workspace.dataDir, SPRING, refusedApp('Old prices'))
        await seedVersion(workspace.dataDir, SUMMER, splitApp('New prices'))
        await writeTree(workspace.projectDir, splitApp('New prices'))

        // WHEN: the refused version is restored
        const { stdout, stderr, exitCode } = await runHistory(
          ['restore', 'a1b2', workspace.configPath],
          workspace.dataDir
        )

        // THEN: it is refused, with the reason and the problem it found
        expect(exitCode).toBe(1)
        const output = `${stdout}\n${stderr}`
        expect(output).toContain(
          'Version a1b2 no longer validates with this Sovrium; nothing was restored.'
        )
        expect(output).toContain('not_a_real_property')

        // AND: the project is untouched and nothing was recorded
        expect(await readFile(join(workspace.projectDir, 'pages.yaml'), 'utf-8')).toContain(
          'New prices'
        )
        expect(await versionDirectories(workspace.dataDir)).toEqual([SPRING, SUMMER])
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-010: an unknown version name is refused with exit 1, and an ambiguous one lists the versions it matches',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two kept versions whose hashes start with the same four characters
      const workspace = await makeWorkspace('010')
      try {
        const first = versionName('2026-11-02T08:00:00.000Z', 'abcd1111aaaa')
        const second = versionName('2026-11-02T08:05:00.000Z', 'abcd2222bbbb')
        await seedVersion(workspace.dataDir, first, splitApp('First draft'))
        await seedVersion(workspace.dataDir, second, splitApp('Second draft'))
        await writeTree(workspace.projectDir, splitApp('Second draft'))

        // WHEN: a name no version carries is restored
        const unknown = await runHistory(
          ['restore', 'zzzz', workspace.configPath],
          workspace.dataDir
        )

        // THEN: it is refused and points at the list
        expect(unknown.exitCode).toBe(1)
        expect(`${unknown.stdout}\n${unknown.stderr}`).toContain(
          'No config version matches "zzzz". Run sovrium history to see the versions kept.'
        )

        // WHEN: a number past the end of the list is compared
        const pastTheEnd = await runHistory(['diff', '3'], workspace.dataDir)

        // THEN: it is refused the same way
        expect(pastTheEnd.exitCode).toBe(1)
        expect(`${pastTheEnd.stdout}\n${pastTheEnd.stderr}`).toContain(
          'No config version matches "3".'
        )

        // WHEN: a prefix both hashes share is compared
        const ambiguous = await runHistory(['diff', 'abcd'], workspace.dataDir)

        // THEN: it is refused, listing both candidates
        expect(ambiguous.exitCode).toBe(1)
        const output = `${ambiguous.stdout}\n${ambiguous.stderr}`
        expect(output).toContain('"abcd" matches several versions:')
        expect(output).toContain(first)
        expect(output).toContain(second)

        // AND: none of the three refusals touched the project
        expect(await readFile(join(workspace.projectDir, 'pages.yaml'), 'utf-8')).toContain(
          'Second draft'
        )
        expect(await versionDirectories(workspace.dataDir)).toEqual([first, second])
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-011: SOVRIUM_CONFIG_HISTORY_LIMIT sets how many versions are kept, the oldest dropped first',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two kept versions, and a project edited by hand since the newer one
      const workspace = await makeWorkspace('011')
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Spring menu'))
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Summer menu'))
        await writeTree(workspace.projectDir, splitApp('Autumn menu'))

        // WHEN: the newer version is restored with the limit set to two, so the
        //       record of the hand-edited files makes three
        const restore = await runHistory(
          ['restore', SUMMER, workspace.configPath],
          workspace.dataDir,
          { SOVRIUM_CONFIG_HISTORY_LIMIT: '2' }
        )

        // THEN: two versions remain, and the one dropped is the oldest
        expect(restore.exitCode).toBe(0)
        const kept = await versionDirectories(workspace.dataDir)
        expect(kept).toHaveLength(2)
        expect(kept).not.toContain(SPRING)
        expect(kept[0]).toBe(SUMMER)
        expect(
          await readFile(join(workspace.dataDir, 'history', kept[1]!, 'pages.yaml'), 'utf-8')
        ).toContain('Autumn menu')

        // AND: the list reports the limit it applied
        const listed = await runHistory([workspace.configPath, '--json'], workspace.dataDir, {
          SOVRIUM_CONFIG_HISTORY_LIMIT: '2',
        })
        expect((JSON.parse(listed.stdout) as HistoryDocument).limit).toBe(2)
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-012: history --help opens with Usage: and names the list, diff and restore forms, and sovrium --help lists the verb',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an empty working directory, no config and no data directory
      const cwd = await mkdtemp(join(tmpdir(), 'sovrium-history-012-'))
      try {
        // WHEN: the verb's help is asked for
        const own = await captureCliCommand('history', ['--help'], { cwd })

        // THEN: it opens with Usage: and names its three forms and their flags
        expect(own.exitCode).toBe(0)
        expect(own.stdout.trimStart().startsWith('Usage:')).toBe(true)
        expect(own.stdout).toContain('sovrium history [config] [--json]')
        expect(own.stdout).toContain('sovrium history diff <from> [<to>]')
        expect(own.stdout).toContain('sovrium history restore <version> [config] [--dry-run]')

        // WHEN: the top-level help is asked for
        const top = await captureCliCommand('--help', [], { cwd })

        // THEN: it lists the verb, on a line shaped like every sibling's
        expect(top.exitCode).toBe(0)
        expect(top.stdout).toMatch(/^\s+sovrium history\b/m)
      } finally {
        await rm(cwd, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-HISTORY-013: a restore that would write through a link in the project is refused, and the file the link points at is untouched',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose pages.yaml is a link to a file outside it, and
      //        a kept version whose pages.yaml differs
      const workspace = await makeWorkspace('013')
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Spring menu'))
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Summer menu'))
        const files = splitApp('Summer menu')
        await writeTree(workspace.projectDir, { 'app.yaml': files['app.yaml']! })
        const outside = join(dirname(workspace.projectDir), 'shared-pages.yaml')
        await writeFile(outside, files['pages.yaml']!, 'utf-8')
        await symlink(outside, join(workspace.projectDir, 'pages.yaml'))

        // WHEN: the older version is restored
        const { stdout, stderr, exitCode } = await runHistory(
          ['restore', '2', workspace.configPath],
          workspace.dataDir
        )

        // THEN: it is refused, naming the link
        expect(exitCode).toBe(1)
        expect(`${stdout}\n${stderr}`).toContain(
          'Version 2 would write through a link (pages.yaml); restore writes plain files only.'
        )

        // AND: the file outside the project still holds what it held, and
        //      nothing was recorded
        expect(await readFile(outside, 'utf-8')).toContain('Summer menu')
        expect(await versionDirectories(workspace.dataDir)).toEqual([SPRING, SUMMER])
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-014: a restore is refused when the version holds no root config, or when no config file names where to restore it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a kept version holding only a partial, no root config at its top
      const workspace = await makeWorkspace('014')
      try {
        await seedVersion(workspace.dataDir, SPRING, {
          'pages.yaml': splitApp('Lost root')['pages.yaml']!,
        })
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Summer menu'))
        await writeTree(workspace.projectDir, splitApp('Summer menu'))

        // WHEN: that version is restored into the project
        const rootless = await runHistory(['restore', '2', workspace.configPath], workspace.dataDir)

        // THEN: it is refused, saying which root files it looked for
        expect(rootless.exitCode).toBe(1)
        expect(`${rootless.stdout}\n${rootless.stderr}`).toContain(
          'Version 2 holds no app.ts, app.yaml, app.yml or app.json at its top; nothing was restored.'
        )

        // WHEN: a restore names no config file, from a directory holding none
        const empty = await mkdtemp(join(tmpdir(), 'sovrium-history-014-cwd-'))
        try {
          const unaimed = await captureCliCommand('history', ['restore', '1'], {
            cwd: empty,
            env: { SOVRIUM_DATA_DIR: workspace.dataDir },
          })

          // THEN: it is refused, asking for the config file
          expect(unaimed.exitCode).toBe(1)
          const output = `${unaimed.stdout}\n${unaimed.stderr}`
          expect(output).toContain('No config file was given, and none was found in ')
          expect(output).toContain('; pass the config file to restore into.')
          expect(await readdir(empty)).toEqual([])
        } finally {
          await rm(empty, { recursive: true, force: true })
        }

        // AND: neither refusal touched the project or the history
        expect(await readFile(join(workspace.projectDir, 'pages.yaml'), 'utf-8')).toContain(
          'Summer menu'
        )
        expect(await versionDirectories(workspace.dataDir)).toEqual([SPRING, SUMMER])
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-015: history diff --json prints one sovrium-config-history-diff document, the older version always the from side',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two kept versions whose only difference is the home page's text
      const workspace = await makeWorkspace('015')
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Opening hours: 9 to 5'))
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Opening hours: 8 to 6'))

        // WHEN: the two are compared as JSON, naming the newer one first
        const { stdout, exitCode } = await runHistory(
          ['diff', '1', '2', '--json'],
          workspace.dataDir
        )

        // THEN: stdout is one document with the envelope, the older version
        //       on the from side whatever order was named
        expect(exitCode).toBe(0)
        const document = JSON.parse(stdout) as {
          readonly format: string
          readonly schemaVersion: number
          readonly from: {
            readonly number: number
            readonly name: string
            readonly recordedAt: string
          }
          readonly to: {
            readonly number: number
            readonly name: string
            readonly recordedAt: string
          }
          readonly lines: readonly string[]
        }
        expect(document.format).toBe('sovrium-config-history-diff')
        expect(document.schemaVersion).toBe(1)
        expect(document.from).toEqual({
          number: 2,
          name: SPRING,
          recordedAt: '2026-11-01T09:00:00.000Z',
        })
        expect(document.to).toEqual({
          number: 1,
          name: SUMMER,
          recordedAt: '2026-11-01T09:01:00.000Z',
        })

        // AND: the lines are the text comparison's lines, older text removed
        expect(document.lines[0]).toBe('@@ pages @@')
        expect(document.lines.some((line) => line.startsWith('-') && line.includes('9 to 5'))).toBe(
          true
        )
        expect(document.lines.some((line) => line.startsWith('+') && line.includes('8 to 6'))).toBe(
          true
        )
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-016: a reload message is kept only by the reload it came with: a refused reload drops it, and the next reload records none',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a project booted with plain `sovrium start`, its boot recorded
      const workspace = await makeWorkspace('016')
      try {
        await writeTree(workspace.projectDir, splitApp('Dinner from seven'))
        const server = await startCliWithConfigFile(workspace.configPath, {
          dataDir: workspace.dataDir,
        })
        try {
          expect(await waitForVersions(workspace.dataDir, 1, 15_000)).toHaveLength(1)
          const reloadEnv = {
            SOVRIUM_LOCK_DIR: server.lockDir,
            SOVRIUM_DATA_DIR: workspace.dataDir,
          }

          // WHEN: a config the server refuses is reloaded with a message
          await writeTree(workspace.projectDir, refusedApp('Dinner from six'))
          const refused = await captureCliCommand('reload', ['--message', 'Earlier dinner'], {
            env: reloadEnv,
          })

          // THEN: the reload is refused and nothing is recorded
          expect(refused.exitCode).toBe(1)
          expect(await versionDirectories(workspace.dataDir)).toHaveLength(1)

          // WHEN: the config is fixed and reloaded with no message
          await writeTree(workspace.projectDir, splitApp('Dinner from six'))
          const accepted = await captureCliCommand('reload', [], { env: reloadEnv })

          // THEN: the new version is recorded with no message: the refused
          //       reload's note was not left for it
          expect(accepted.exitCode).toBe(0)
          expect(await waitForVersions(workspace.dataDir, 2, 15_000)).toHaveLength(2)
          const document = await readHistoryJson(workspace.configPath, workspace.dataDir)
          expect(document.versions[0]!.source).toBe('reload')
          expect(document.versions[0]!.message).toBeNull()
        } finally {
          await server.cleanup()
        }
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-017: a restore records every file it is about to overwrite, even when the newest version already matches the files it holds',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an older version whose pages pull in a menu page from menu.yaml,
      //        and a project that dropped that reference but still holds a
      //        menu.yaml the newest version does not hold
      const workspace = await makeWorkspace('017')
      try {
        await seedVersion(workspace.dataDir, SPRING, {
          'app.yaml': splitApp('x')['app.yaml']!,
          'pages.yaml': [
            '- name: home',
            '  path: /',
            '  components:',
            '    - type: text',
            '      content: "Spring menu"',
            '- $ref: ./menu.yaml',
            '',
          ].join('\n'),
          'menu.yaml': pageFile('menu', '/menu', 'Old menu card'),
        })
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Summer menu'))
        await writeTree(workspace.projectDir, {
          ...splitApp('Summer menu'),
          'menu.yaml': pageFile('menu', '/menu', 'Current menu card'),
        })

        // WHEN: the older version is restored, overwriting menu.yaml
        const restore = await runHistory(['restore', '2', workspace.configPath], workspace.dataDir)

        // THEN: the restore succeeds and says it recorded what it replaced
        expect(restore.exitCode).toBe(0)
        expect(await readFile(join(workspace.projectDir, 'menu.yaml'), 'utf-8')).toContain(
          'Old menu card'
        )
        const hash = recordedHash(restore.stdout)
        expect(hash).toBeDefined()

        // AND: the overwritten menu.yaml is held by a version, so the restore can be undone
        expect(await someVersionHolds(workspace.dataDir, 'menu.yaml', 'Current menu card')).toBe(
          true
        )
        const undo = await runHistory(['restore', hash!, workspace.configPath], workspace.dataDir)
        expect(undo.exitCode).toBe(0)
        expect(await readFile(join(workspace.projectDir, 'menu.yaml'), 'utf-8')).toContain(
          'Current menu card'
        )
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-018: with SOVRIUM_CONFIG_HISTORY_LIMIT at 0 a restore still records what it replaces, keeps it, and says so',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two kept versions and a project edited by hand since the newer one
      const workspace = await makeWorkspace('018')
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Spring menu'))
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Summer menu'))
        await writeTree(workspace.projectDir, splitApp('Winter menu'))

        // WHEN: a version is restored with the limit at zero
        const restore = await runHistory(
          ['restore', SUMMER, workspace.configPath],
          workspace.dataDir,
          { SOVRIUM_CONFIG_HISTORY_LIMIT: '0' }
        )

        // THEN: the restore happens and its undo is recorded and kept, and the
        //       command says both
        expect(restore.exitCode).toBe(0)
        expect(await readFile(join(workspace.projectDir, 'pages.yaml'), 'utf-8')).toContain(
          'Summer menu'
        )
        expect(recordedHash(restore.stdout)).toBeDefined()
        expect(restore.stdout).toContain('It is kept although SOVRIUM_CONFIG_HISTORY_LIMIT is 0.')
        expect(await versionDirectories(workspace.dataDir)).toHaveLength(3)
        expect(await someVersionHolds(workspace.dataDir, 'pages.yaml', 'Winter menu')).toBe(true)
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-019: a restore records what it replaces even when the project is larger than the 5 MiB ceiling',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a kept version, and a project whose page file holds 6 MiB of text
      const workspace = await makeWorkspace('019')
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Spring menu'))
        const large = `Large menu ${'x'.repeat(6 * 1024 * 1024)}`
        await writeTree(workspace.projectDir, splitApp(large))

        // WHEN: the version is restored over it
        const restore = await runHistory(['restore', '1', workspace.configPath], workspace.dataDir)

        // THEN: the 6 MiB page was recorded first, so the restore can be undone
        expect(restore.exitCode).toBe(0)
        expect(recordedHash(restore.stdout)).toBeDefined()
        const versions = await versionDirectories(workspace.dataDir)
        expect(versions).toHaveLength(2)
        const recorded = join(workspace.dataDir, 'history', versions.at(-1)!, 'pages.yaml')
        expect((await stat(recorded)).size).toBeGreaterThan(6 * 1024 * 1024)
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-020: a restore whose record of the replaced files cannot be written is refused and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a kept version, a hand-edited project, and a history directory
      //        nothing can be written into
      const workspace = await makeWorkspace('020')
      const historyDir = join(workspace.dataDir, 'history')
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Spring menu'))
        await writeTree(workspace.projectDir, splitApp('Hand-edited menu'))
        await chmod(historyDir, 0o555)

        // WHEN: the version is restored
        const { stdout, stderr, exitCode } = await runHistory(
          ['restore', '1', workspace.configPath],
          workspace.dataDir
        )

        // THEN: it is refused because its undo could not be recorded
        expect(exitCode).toBe(1)
        expect(`${stdout}\n${stderr}`).toMatch(
          /Could not record the files this restore replaces \(.+\); nothing was restored\./
        )

        // AND: the project still holds the hand-edited page
        expect(await readFile(join(workspace.projectDir, 'pages.yaml'), 'utf-8')).toContain(
          'Hand-edited menu'
        )
      } finally {
        await chmod(historyDir, 0o755).catch(() => {})
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-021: history diff and restore --dry-run never run a TypeScript version, and its lines are not printed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two kept TypeScript versions whose module writes a marker file
      //        when it runs, and the project holding the newer one
      const workspace = await makeWorkspace('021')
      const markerPath = join(workspace.dataDir, '..', 'version-ran.marker')
      try {
        await seedVersion(workspace.dataDir, SPRING, markerTsApp(markerPath, 'Version one banner'))
        await seedVersion(workspace.dataDir, SUMMER, markerTsApp(markerPath, 'Version two banner'))
        await writeTree(workspace.projectDir, markerTsApp(markerPath, 'Version two banner'))
        const configPath = join(workspace.projectDir, 'app.ts')

        // WHEN: the two versions are compared
        const diff = await runHistory(['diff', '2', '1'], workspace.dataDir)

        // THEN: the module did not run, the changed file is named with its line
        //       counts, and none of its lines is printed
        expect(diff.exitCode).toBe(0)
        expect(existsSync(markerPath)).toBe(false)
        expect(diff.stdout.split('\n').some((line) => line.startsWith('~app.ts: '))).toBe(true)
        expect(diff.stdout).toContain(
          'This config is TypeScript, so it is compared as text and its lines are not shown.'
        )
        expect(diff.stdout).not.toContain('Version one banner')
        expect(diff.stdout).not.toContain('Version two banner')

        // WHEN: the older version is restored as a dry run
        const dryRun = await runHistory(
          ['restore', '2', configPath, '--dry-run'],
          workspace.dataDir
        )

        // THEN: it names the file, says when validation runs, and ran nothing
        expect(dryRun.exitCode).toBe(0)
        expect(dryRun.stdout).toContain('Would write app.ts.')
        expect(dryRun.stdout).toContain(
          'Validation runs when you restore: restoring a TypeScript config runs it, as sovrium validate and sovrium start would.'
        )
        expect(existsSync(markerPath)).toBe(false)
      } finally {
        await rm(markerPath, { force: true })
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-022: a version record naming a root outside the version is not believed, and diff refuses a version holding a link',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a file outside the history, a version whose record names it as
      //        its root, and an older plain version
      const workspace = await makeWorkspace('022')
      try {
        await writeFile(
          join(workspace.dataDir, 'outside.yaml'),
          'name: host-file-content-3391\n',
          'utf-8'
        )
        await seedVersion(workspace.dataDir, SPRING, splitApp('Opening hours: 9 to 5'))
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Opening hours: 8 to 6'))
        await writeFile(
          join(workspace.dataDir, 'history', `${SUMMER}.json`),
          JSON.stringify({
            root: '../../outside.yaml',
            source: 'boot',
            message: null,
            engine: '0.0.0',
          }),
          'utf-8'
        )

        // WHEN: the two are compared
        const diff = await runHistory(['diff', '2', '1'], workspace.dataDir)

        // THEN: the newer side is read from its own app.yaml, never the outside file
        expect(diff.exitCode).toBe(0)
        expect(diff.stdout).not.toContain('host-file-content-3391')
        expect(diff.stdout).toContain('8 to 6')

        // WHEN: a version holding a link is compared
        const linked = versionName('2026-11-01T09:05:00.000Z', 'dddd0000eeee')
        await seedVersion(workspace.dataDir, linked, { 'app.yaml': splitApp('x')['app.yaml']! })
        await symlink(
          join(workspace.dataDir, 'outside.yaml'),
          join(workspace.dataDir, 'history', linked, 'pages.yaml')
        )
        const refused = await runHistory(['diff', '2', 'dddd0000eeee'], workspace.dataDir)

        // THEN: it is refused, naming the link, and the outside file is not printed
        expect(refused.exitCode).toBe(1)
        const output = `${refused.stdout}\n${refused.stderr}`
        expect(output).toContain(
          'Version dddd0000eeee holds a link (pages.yaml); diff reads plain files only.'
        )
        expect(output).not.toContain('host-file-content-3391')
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-023: a restore that would replace something other than a plain file is refused before anything is written or recorded',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an older version whose app.yaml and pages.yaml both differ, and
      //        a project where pages.yaml is a directory
      const workspace = await makeWorkspace('023')
      try {
        await seedVersion(workspace.dataDir, SPRING, {
          ...splitApp('Spring menu'),
          'app.yaml': ['name: bistro-site-spring', 'pages:', '  $ref: ./pages.yaml', ''].join('\n'),
        })
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Summer menu'))
        await writeTree(workspace.projectDir, { 'app.yaml': splitApp('x')['app.yaml']! })
        await mkdir(join(workspace.projectDir, 'pages.yaml', 'drafts'), { recursive: true })

        // WHEN: the older version is restored
        const { stdout, stderr, exitCode } = await runHistory(
          ['restore', '2', workspace.configPath],
          workspace.dataDir
        )

        // THEN: it is refused by name
        expect(exitCode).toBe(1)
        expect(`${stdout}\n${stderr}`).toContain(
          'Version 2 would replace pages.yaml, which is not a plain file; nothing was restored.'
        )

        // AND: app.yaml was not written either, and nothing was recorded
        expect(await readFile(workspace.configPath, 'utf-8')).toContain('name: bistro-site\n')
        expect(await versionDirectories(workspace.dataDir)).toEqual([SPRING, SUMMER])
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-024: a restore that fails part way says which files it wrote and which it did not, and names the version that undoes it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose pages live in config/, a folder nothing can be
      //        written into, and an older version differing in both files
      const workspace = await makeWorkspace('024')
      const configDir = join(workspace.projectDir, 'config')
      try {
        await seedVersion(workspace.dataDir, SPRING, nestedApp('bistro-spring', 'Spring menu'))
        await seedVersion(workspace.dataDir, SUMMER, nestedApp('bistro-summer', 'Summer menu'))
        await writeTree(workspace.projectDir, nestedApp('bistro-summer', 'Summer menu'))
        await chmod(configDir, 0o555)

        // WHEN: the older version is restored
        const restore = await runHistory(['restore', '2', workspace.configPath], workspace.dataDir)

        // THEN: it stops part way and reports exactly what happened
        expect(restore.exitCode).toBe(1)
        const output = `${restore.stdout}\n${restore.stderr}`
        expect(output).toContain('Restore of version 2 stopped part way: ')
        expect(output).toContain('Written: app.yaml')
        expect(output).toContain('Not written: config/pages.yaml')
        expect(output).not.toContain('changed nothing')
        const undoLine = output.match(
          /Run sovrium history restore ([0-9a-f]{12}) \S+ to put the project back\./
        )
        expect(undoLine).not.toBeNull()

        // AND: the project holds exactly that state
        expect(await readFile(workspace.configPath, 'utf-8')).toContain('name: bistro-spring')
        expect(await readFile(join(configDir, 'pages.yaml'), 'utf-8')).toContain('Summer menu')

        // WHEN: the command it names is run
        const undo = await runHistory(
          ['restore', undoLine![1]!, workspace.configPath],
          workspace.dataDir
        )

        // THEN: the project is back to what it held before the restore
        expect(undo.exitCode).toBe(0)
        expect(await readFile(workspace.configPath, 'utf-8')).toContain('name: bistro-summer')
      } finally {
        await chmod(configDir, 0o755).catch(() => {})
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-025: two versions of a split config whose root file is unchanged carry different hashes, and each hash restores its own version',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a kept version, and a project whose pages.yaml changes twice
      //        while app.yaml stays byte-for-byte the same
      const workspace = await makeWorkspace('025')
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Spring menu'))
        await writeTree(workspace.projectDir, splitApp('Summer menu'))
        const first = await runHistory(['restore', SPRING, workspace.configPath], workspace.dataDir)
        expect(first.exitCode).toBe(0)
        await writeTree(workspace.projectDir, splitApp('Autumn menu'))
        const second = await runHistory(
          ['restore', SPRING, workspace.configPath],
          workspace.dataDir
        )
        expect(second.exitCode).toBe(0)

        // WHEN: the two records the restores made are listed
        const document = await readHistoryJson(workspace.configPath, workspace.dataDir)
        const records = document.versions.filter((version) => version.source === 'before-restore')

        // THEN: they carry two different hashes
        expect(records).toHaveLength(2)
        expect(records[0]!.hash).not.toBe(records[1]!.hash)

        // AND: the older record's hash restores the Summer page, not the newest record
        // `versions` is newest first, so the last record is the Summer one
        const summer = records.at(-1)!
        const restore = await runHistory(
          ['restore', summer.hash, workspace.configPath],
          workspace.dataDir
        )
        expect(restore.exitCode).toBe(0)
        expect(await readFile(join(workspace.projectDir, 'pages.yaml'), 'utf-8')).toContain(
          'Summer menu'
        )
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-026: control characters read from the history are printed escaped, in a message and in a directory name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a version whose record carries an escape sequence in its
      //        message, and which holds a folder whose name carries one too
      const workspace = await makeWorkspace('026')
      try {
        await seedVersion(workspace.dataDir, SPRING, {
          ...splitApp('Spring menu'),
          'dr\u001b[31mafts/notes.yaml': 'note: kept with the version\n',
        })
        await writeFile(
          join(workspace.dataDir, 'history', `${SPRING}.json`),
          JSON.stringify({
            root: 'app.yaml',
            source: 'reload',
            message: 'Paint it \u001b[31mred\u001b[0m',
            engine: '0.0.0',
          }),
          'utf-8'
        )
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Summer menu'))
        await writeTree(workspace.projectDir, splitApp('Summer menu'))

        // WHEN: the history is listed, and the version restored as a dry run
        const list = await runHistory([workspace.configPath], workspace.dataDir)
        const dryRun = await runHistory(
          ['restore', SPRING, workspace.configPath, '--dry-run'],
          workspace.dataDir
        )

        // THEN: no raw control character reaches the terminal; each is written as \x1b
        expect(list.exitCode).toBe(0)
        expect(list.stdout).not.toContain('\u001b')
        expect(list.stdout).toContain('Paint it \\x1b[31mred\\x1b[0m')
        expect(dryRun.exitCode).toBe(0)
        expect(dryRun.stdout).not.toContain('\u001b')
        expect(dryRun.stdout).toContain('dr\\x1b[31mafts/notes.yaml')
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-027: a folder in the history that is not a version is never listed, counted, compared against or deleted',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two kept versions, a hand-edited project, and two folders that
      //        are not versions: one sorting first, one sorting last and
      //        holding the project's current files
      const workspace = await makeWorkspace('027')
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Spring menu'))
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Summer menu'))
        await writeTree(workspace.projectDir, splitApp('Autumn menu'))
        await writeTree(join(workspace.dataDir, 'history', '0-scratch'), { 'readme.txt': 'mine\n' })
        await writeTree(join(workspace.dataDir, 'history', 'notes'), splitApp('Autumn menu'))

        // WHEN: the newer version is restored with the limit at two
        const restore = await runHistory(
          ['restore', SUMMER, workspace.configPath],
          workspace.dataDir,
          { SOVRIUM_CONFIG_HISTORY_LIMIT: '2' }
        )

        // THEN: the Autumn files were recorded as a version: the "notes"
        //       folder holding them did not count as one
        expect(restore.exitCode).toBe(0)
        expect(recordedHash(restore.stdout)).toBeDefined()

        // AND: neither folder was deleted, and the oldest real version was
        expect(existsSync(join(workspace.dataDir, 'history', '0-scratch', 'readme.txt'))).toBe(true)
        expect(existsSync(join(workspace.dataDir, 'history', 'notes', 'pages.yaml'))).toBe(true)
        expect(existsSync(join(workspace.dataDir, 'history', SPRING))).toBe(false)

        // AND: the list names real versions only
        const document = await readHistoryJson(workspace.configPath, workspace.dataDir)
        expect(document.versions.map((version) => version.name)).not.toContain('notes')
        expect(document.versions.map((version) => version.name)).not.toContain('0-scratch')
        expect(document.versions).toHaveLength(2)
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-028: a boot records the bytes it read, even when a file changed while the server was starting',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a TypeScript project whose root module, while it is evaluated
      //        at boot, rewrites the page module it has already imported
      const workspace = await makeWorkspace('028')
      try {
        await writeTree(workspace.projectDir, {
          'home.ts':
            "export default { name: 'home', path: '/', components: [{ type: 'text', content: 'Served at boot' }] }\n",
          'app.ts': [
            "import { writeFileSync } from 'node:fs'",
            "import { join } from 'node:path'",
            "import home from './home'",
            'writeFileSync(',
            "  join(import.meta.dir, 'home.ts'),",
            "  \"export default { name: 'home', path: '/', components: [{ type: 'text', content: 'Written during boot' }] }\\n\"",
            ')',
            "export default { name: 'boot-bytes', pages: [home] }",
            '',
          ].join('\n'),
        })

        // WHEN: the server is started without --watch
        const server = await startCliWithConfigFile(join(workspace.projectDir, 'app.ts'), {
          dataDir: workspace.dataDir,
        })
        try {
          expect(await (await fetch(server.url)).text()).toContain('Served at boot')

          // THEN: the boot is recorded, holding the page module as it was read
          const versions = await waitForVersions(workspace.dataDir, 1, 15_000)
          expect(versions).toHaveLength(1)
          expect(
            await readFile(join(workspace.dataDir, 'history', versions[0]!, 'home.ts'), 'utf-8')
          ).toContain('Served at boot')
        } finally {
          await server.cleanup()
        }
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-029: SOVRIUM_CONFIG_HISTORY_LIMIT accepts only a whole number written in digits',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project and an empty history
      const workspace = await makeWorkspace('029')
      try {
        await writeTree(workspace.projectDir, splitApp('Any menu'))

        for (const spelling of ['0x10', '1e2', '+3', '500.0']) {
          // WHEN: the limit is spelled another way than plain digits
          const { stdout, stderr, exitCode } = await runHistory(
            [workspace.configPath, '--json'],
            workspace.dataDir,
            { SOVRIUM_CONFIG_HISTORY_LIMIT: spelling }
          )

          // THEN: it warns and keeps the default of 20
          expect(exitCode, spelling).toBe(0)
          expect((JSON.parse(stdout) as HistoryDocument).limit, spelling).toBe(20)
          expect(stderr, spelling).toContain(
            'SOVRIUM_CONFIG_HISTORY_LIMIT must be a whole number from 0 to 500; keeping the default of 20.'
          )
        }
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-030: restoring the oldest version of a full history keeps it, keeps the record of what it replaced, and says which version was dropped',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a history already at its limit of two, and a project edited by
      //        hand since the newer version
      const workspace = await makeWorkspace('030')
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Spring menu'))
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Summer menu'))
        await writeTree(workspace.projectDir, splitApp('Hand-edited menu'))

        // WHEN: the oldest version is restored with the limit at two
        const restore = await runHistory(
          ['restore', '2', workspace.configPath],
          workspace.dataDir,
          { SOVRIUM_CONFIG_HISTORY_LIMIT: '2' }
        )

        // THEN: the oldest version is restored
        expect(restore.exitCode).toBe(0)
        expect(await readFile(join(workspace.projectDir, 'pages.yaml'), 'utf-8')).toContain(
          'Spring menu'
        )

        // AND: it is still kept, beside the record of the hand-edited files,
        //      and the version dropped to stay at two is the other one, by name
        const kept = await versionDirectories(workspace.dataDir)
        expect(kept).toHaveLength(2)
        expect(kept).toContain(SPRING)
        expect(kept).not.toContain(SUMMER)
        expect(await someVersionHolds(workspace.dataDir, 'pages.yaml', 'Hand-edited menu')).toBe(
          true
        )
        expect(restore.stdout).toContain(`Dropped version ${SUMMER} to keep the history at 2.`)
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-031: diff refuses a version whose $ref leaves the version, relative or absolute, and a restore of it says the outside file stays as it is',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a file beside the project, a version whose root reaches it
      //        through a relative $ref, another through an absolute one, and a
      //        plain newer version
      const workspace = await makeWorkspace('031')
      const shared = join(dirname(workspace.projectDir), 'shared')
      try {
        await mkdir(shared, { recursive: true })
        await writeFile(
          join(shared, 'pages.yaml'),
          splitApp('Shared page 4471')['pages.yaml']!,
          'utf-8'
        )
        const relativeVersion = versionName('2026-11-01T08:00:00.000Z', '111100002222')
        const absoluteVersion = versionName('2026-11-01T08:30:00.000Z', '333300004444')
        await seedVersion(workspace.dataDir, relativeVersion, {
          'app.yaml': ['name: bistro-site', 'pages:', '  $ref: ../shared/pages.yaml', ''].join(
            '\n'
          ),
        })
        await seedVersion(workspace.dataDir, absoluteVersion, {
          'app.yaml': [
            'name: bistro-site',
            'pages:',
            `  $ref: ${join(shared, 'pages.yaml')}`,
            '',
          ].join('\n'),
        })
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Summer menu'))
        await writeTree(workspace.projectDir, splitApp('Summer menu'))

        // WHEN: the relative one is compared with the newest
        const relative = await runHistory(['diff', '111100002222'], workspace.dataDir)

        // THEN: it is refused, naming the reference, and the outside file is not printed
        expect(relative.exitCode).toBe(1)
        const relativeOutput = `${relative.stdout}\n${relative.stderr}`
        expect(relativeOutput).toContain(
          'Version 111100002222 refers to a file outside the version (../shared/pages.yaml); diff reads the version only.'
        )
        expect(relativeOutput).not.toContain('Shared page 4471')

        // WHEN: the absolute one is compared with the newest
        const absolute = await runHistory(['diff', '333300004444'], workspace.dataDir)

        // THEN: it is refused the same way
        expect(absolute.exitCode).toBe(1)
        const absoluteOutput = `${absolute.stdout}\n${absolute.stderr}`
        expect(absoluteOutput).toContain(
          `Version 333300004444 refers to a file outside the version (${join(shared, 'pages.yaml')}); diff reads the version only.`
        )
        expect(absoluteOutput).not.toContain('Shared page 4471')

        // WHEN: the relative one is restored
        const restore = await runHistory(
          ['restore', '111100002222', workspace.configPath],
          workspace.dataDir
        )

        // THEN: its root is written, and the command says the outside file is left as it is
        expect(restore.exitCode).toBe(0)
        expect(await readFile(workspace.configPath, 'utf-8')).toContain('../shared/pages.yaml')
        expect(restore.stdout).toContain(
          'Version 111100002222 refers to ../shared/pages.yaml outside the project; the restore leaves that file as it is now.'
        )
        expect(await readFile(join(shared, 'pages.yaml'), 'utf-8')).toContain('Shared page 4471')
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-032: a restore keeps the permissions of every file it replaces',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose pages.yaml is readable by its owner only, and
      //        an older version whose pages.yaml differs
      const workspace = await makeWorkspace('032')
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Spring menu'))
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Summer menu'))
        await writeTree(workspace.projectDir, splitApp('Summer menu'))
        await chmod(join(workspace.projectDir, 'pages.yaml'), 0o600)

        // WHEN: the older version is restored
        const restore = await runHistory(['restore', '2', workspace.configPath], workspace.dataDir)

        // THEN: the file holds the older page and is still owner-only
        expect(restore.exitCode).toBe(0)
        const pages = join(workspace.projectDir, 'pages.yaml')
        expect(await readFile(pages, 'utf-8')).toContain('Spring menu')
        expect((await stat(pages)).mode & 0o777).toBe(0o600)
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-033: a differing file under a linked folder refuses the whole restore by name, and no other file is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose config/ folder is a link to a folder beside it,
      //        and an older version differing both in app.yaml and under config/
      const workspace = await makeWorkspace('033')
      const linkedFolder = join(dirname(workspace.projectDir), 'shared-config')
      try {
        await seedVersion(workspace.dataDir, SPRING, nestedApp('bistro-spring', 'Spring menu'))
        await seedVersion(workspace.dataDir, SUMMER, nestedApp('bistro-summer', 'Summer menu'))
        const current = nestedApp('bistro-summer', 'Summer menu')
        await writeTree(workspace.projectDir, { 'app.yaml': current['app.yaml']! })
        await writeTree(linkedFolder, { 'pages.yaml': current['config/pages.yaml']! })
        await symlink(linkedFolder, join(workspace.projectDir, 'config'))

        // WHEN: the older version is restored
        const { stdout, stderr, exitCode } = await runHistory(
          ['restore', '2', workspace.configPath],
          workspace.dataDir
        )

        // THEN: the whole restore is refused, naming the folder the link sits on
        expect(exitCode).toBe(1)
        expect(`${stdout}\n${stderr}`).toContain(
          'Version 2 would write through a link (config); restore writes plain files only.'
        )

        // AND: app.yaml, outside the link, was not written either
        expect(await readFile(workspace.configPath, 'utf-8')).toContain('name: bistro-summer')
        expect(await readFile(join(linkedFolder, 'pages.yaml'), 'utf-8')).toContain('Summer menu')
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-034: --json never prints a C1 control or an invisible format character raw, and the value it carries is unchanged',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a version whose record carries a C1 control and a
      //        right-to-left override in its message
      const workspace = await makeWorkspace('034')
      const message = 'Next line\u0085then ‮esrever'
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Spring menu'))
        await writeFile(
          join(workspace.dataDir, 'history', `${SPRING}.json`),
          JSON.stringify({ root: 'app.yaml', source: 'reload', message, engine: '0.0.0' }),
          'utf-8'
        )
        await writeTree(workspace.projectDir, splitApp('Spring menu'))

        // WHEN: the history is listed as JSON
        const { stdout, exitCode } = await runHistory(
          [workspace.configPath, '--json'],
          workspace.dataDir
        )

        // THEN: neither character reaches stdout raw; both are \u escapes
        expect(exitCode).toBe(0)
        expect(stdout).not.toContain('\u0085')
        expect(stdout).not.toContain('‮')
        expect(stdout).toContain('\\u0085')
        expect(stdout).toContain('\\u202e')

        // AND: the document still parses to the message as stored
        expect((JSON.parse(stdout) as HistoryDocument).versions[0]!.message).toBe(message)
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-035: the text list prints an invisible format character escaped, as \\u and four hex digits',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a version whose record carries a zero-width space and a
      //        right-to-left override in its message
      const workspace = await makeWorkspace('035')
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Spring menu'))
        await writeFile(
          join(workspace.dataDir, 'history', `${SPRING}.json`),
          JSON.stringify({
            root: 'app.yaml',
            source: 'reload',
            message: 'Zero​width ‮esrever',
            engine: '0.0.0',
          }),
          'utf-8'
        )
        await writeTree(workspace.projectDir, splitApp('Spring menu'))

        // WHEN: the history is listed as text
        const { stdout, exitCode } = await runHistory([workspace.configPath], workspace.dataDir)

        // THEN: neither character reaches the terminal raw
        expect(exitCode).toBe(0)
        expect(stdout).not.toContain('​')
        expect(stdout).not.toContain('‮')
        expect(stdout).toContain('Zero\\u200bwidth \\u202eesrever')
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-036: a restore removes only leftover temporary files, never a folder named like one, and finishes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project holding a true leftover temporary file of a dead
      //        process and a folder named like one, and an older version
      const workspace = await makeWorkspace('036')
      const leftoverFolder = join(workspace.projectDir, `pages.yaml.${await deadPid()}.7.restore`)
      const leftoverFile = join(workspace.projectDir, `pages.yaml.${await deadPid()}.8.restore`)
      try {
        await seedVersion(workspace.dataDir, SPRING, splitApp('Spring menu'))
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Summer menu'))
        await writeTree(workspace.projectDir, splitApp('Summer menu'))
        await mkdir(join(leftoverFolder, 'keep'), { recursive: true })
        await writeFile(join(leftoverFolder, 'keep', 'notes.txt'), 'mine\n', 'utf-8')
        await writeFile(leftoverFile, 'half-written\n', 'utf-8')

        // WHEN: the older version is restored
        const restore = await runHistory(['restore', '2', workspace.configPath], workspace.dataDir)

        // THEN: the restore finishes and the project holds the older page
        expect(restore.exitCode).toBe(0)
        expect(`${restore.stdout}\n${restore.stderr}`).not.toContain('changed nothing')
        expect(await readFile(join(workspace.projectDir, 'pages.yaml'), 'utf-8')).toContain(
          'Spring menu'
        )

        // AND: the leftover file is gone, the folder and what it holds are not
        expect(existsSync(leftoverFile)).toBe(false)
        expect(existsSync(join(leftoverFolder, 'keep', 'notes.txt'))).toBe(true)
      } finally {
        await workspace.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-037: a version that no longer validates is refused without echoing any value read from a file outside the project',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a file beside the project holding a secret where a page list
      //        belongs, and a version whose pages reference it
      const workspace = await makeWorkspace('037')
      const shared = join(dirname(workspace.projectDir), 'shared')
      try {
        await mkdir(shared, { recursive: true })
        await writeFile(join(shared, 'pages.yaml'), 'TOPSECRET: s3cr3t-value-8812\n', 'utf-8')
        await seedVersion(workspace.dataDir, SPRING, {
          'app.yaml': ['name: bistro-site', 'pages:', '  $ref: ../shared/pages.yaml', ''].join(
            '\n'
          ),
        })
        await seedVersion(workspace.dataDir, SUMMER, splitApp('Summer menu'))
        await writeTree(workspace.projectDir, splitApp('Summer menu'))

        // WHEN: that version is restored
        const { stdout, stderr, exitCode } = await runHistory(
          ['restore', '2', workspace.configPath],
          workspace.dataDir
        )

        // THEN: it is refused as no longer valid, naming the outside reference
        expect(exitCode).toBe(1)
        const output = `${stdout}\n${stderr}`
        expect(output).toContain(
          'Version 2 no longer validates with this Sovrium; nothing was restored.'
        )
        expect(output).toContain('../shared/pages.yaml')

        // AND: no value of the outside file appears in the report
        expect(output).not.toContain('s3cr3t-value-8812')
        expect(output).not.toContain('TOPSECRET')
        expect(await readFile(join(workspace.projectDir, 'pages.yaml'), 'utf-8')).toContain(
          'Summer menu'
        )
      } finally {
        await workspace.cleanup()
      }
    }
  )

  // ─── Shared folders (CLI-HISTORY-038/039) ───────────────────────────────────
  // An app lists, under `sharedFolders`, the folders outside its own that it
  // may read. A version records the shared files the config uses under
  // `shared/<folder name>/`; diff shows their changes with the same masking; a
  // restore writes the app's files only.

  test(
    'CLI-HISTORY-038: a version records the shared files the config uses, and diff shows a change in one, never printing a secret value',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: the crm app of a monorepo, whose CRM connection lives in the
      //        brand kit it lists, booted once so its config is recorded
      const repo = await makeSharedHistoryMonorepo()
      try {
        const server = await startCliWithConfigFile(repo.configPath, { dataDir: repo.dataDir })
        try {
          const [first] = await waitForVersions(repo.dataDir, 1, 15_000)

          // THEN: the version holds the app's file and the shared file, the
          //       latter under shared/brand-kit/
          expect((await filesUnder(join(repo.dataDir, 'history', first!))).toSorted()).toEqual([
            'app.yaml',
            'shared/brand-kit/connections.yaml',
          ])

          // WHEN: the kit's connection gets a new label and a rotated secret,
          //       and the change is applied
          await writeFile(
            repo.sharedConnections,
            sharedConnectionsYaml({ label: 'CRM (EU)', secret: 'rotated-crm-secret-8830' })
          )
          const reload = await captureCliCommand('reload', [], {
            env: { SOVRIUM_LOCK_DIR: server.lockDir, SOVRIUM_DATA_DIR: repo.dataDir },
          })
          expect(reload.exitCode).toBe(0)
          expect(await waitForVersions(repo.dataDir, 2, 15_000)).toHaveLength(2)
        } finally {
          await server.cleanup()
        }

        // WHEN: the two versions are compared
        const { stdout, exitCode } = await runHistory(['diff', '2', '1'], repo.dataDir)

        // THEN: the label change is shown with its values
        expect(exitCode).toBe(0)
        expect(stdout).toContain('-connections[0].label: "CRM"')
        expect(stdout).toContain('+connections[0].label: "CRM (EU)"')

        // AND: the rotation is reported by path, and neither secret is printed
        expect(stdout.split('\n')).toContain(
          '~connections[0].props.clientSecret: a secret value changed (not shown)'
        )
        expect(stdout).not.toContain('first-crm-secret-2207')
        expect(stdout).not.toContain('rotated-crm-secret-8830')
      } finally {
        await repo.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-039: a restore writes the app’s files only, leaves a shared file as it is now, and names it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: two recorded versions of the crm app: between them its own
      //        name changed and the kit's connection label changed
      const repo = await makeSharedHistoryMonorepo()
      try {
        const server = await startCliWithConfigFile(repo.configPath, { dataDir: repo.dataDir })
        try {
          expect(await waitForVersions(repo.dataDir, 1, 15_000)).toHaveLength(1)
          await writeFile(repo.configPath, sharedHistoryAppYaml('crm-eu'))
          await writeFile(
            repo.sharedConnections,
            sharedConnectionsYaml({ label: 'CRM (EU)', secret: 'first-crm-secret-2207' })
          )
          const reload = await captureCliCommand('reload', [], {
            env: { SOVRIUM_LOCK_DIR: server.lockDir, SOVRIUM_DATA_DIR: repo.dataDir },
          })
          expect(reload.exitCode).toBe(0)
          expect(await waitForVersions(repo.dataDir, 2, 15_000)).toHaveLength(2)
        } finally {
          await server.cleanup()
        }

        // WHEN: the older version is restored
        const restore = await runHistory(['restore', '2', repo.configPath], repo.dataDir)

        // THEN: the app's own file is back to the older version
        expect(restore.exitCode, `${restore.stdout}\n${restore.stderr}`).toBe(0)
        expect(await readFile(repo.configPath, 'utf-8')).toContain('name: crm\n')

        // AND: the shared file keeps today's label: the restore never writes
        //      into a shared folder
        expect(await readFile(repo.sharedConnections, 'utf-8')).toContain('CRM (EU)')

        // AND: the command names the shared file it left as it is
        expect(restore.stdout).toContain(repo.sharedConnections)
        expect(restore.stdout).toMatch(/leaves that file as it is/)

        // AND: no copy of the shared file was written into the app's folder
        expect((await filesUnder(repo.appDir)).toSorted()).toEqual(['app.yaml'])
      } finally {
        await repo.cleanup()
      }
    }
  )

  test(
    'CLI-HISTORY-REGRESSION: a developer can record, list, compare and restore config versions, and undo the restore',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(360_000)
      const workspace = await makeWorkspace('regression')
      try {
        await test.step('CLI-HISTORY-004: an empty history says no version is kept yet', async () => {
          await writeTree(workspace.projectDir, splitApp('Soup of the day'))
          const { stdout, exitCode } = await runHistory([workspace.configPath], workspace.dataDir)
          expect(exitCode).toBe(0)
          expect(stdout).toContain('No config versions are kept yet.')
        })

        const server = await startCliWithConfigFile(workspace.configPath, {
          dataDir: workspace.dataDir,
        })
        try {
          await test.step('CLI-HISTORY-001: a plain start records its boot as the current version', async () => {
            const versions = await waitForVersions(workspace.dataDir, 1, 15_000)
            expect(versions).toHaveLength(1)
            expect(
              (await stat(join(workspace.dataDir, 'history', versions[0]!))).mode & 0o077
            ).toBe(0)
            const lines = listLines(
              (await runHistory([workspace.configPath], workspace.dataDir)).stdout
            )
            expect(lines[0]![4]).toBe('boot')
            expect(lines[0]![5]).toMatch(/\bcurrent\s*$/)
          })

          await test.step('CLI-HISTORY-002: a reload with a message records the applied config', async () => {
            await writeTree(workspace.projectDir, splitApp('Soup and a salad'))
            const reload = await captureCliCommand('reload', ['--message', 'Add the salad'], {
              env: { SOVRIUM_LOCK_DIR: server.lockDir, SOVRIUM_DATA_DIR: workspace.dataDir },
            })
            expect(reload.exitCode).toBe(0)
            expect(await waitForVersions(workspace.dataDir, 2, 15_000)).toHaveLength(2)
            const document = await readHistoryJson(workspace.configPath, workspace.dataDir)
            expect(document.versions[0]!.source).toBe('reload')
            expect(document.versions[0]!.message).toBe('Add the salad')
          })
        } finally {
          await server.cleanup()
        }

        await test.step('CLI-HISTORY-003: --json lists both versions, newest first, typed', async () => {
          const document = await readHistoryJson(workspace.configPath, workspace.dataDir)
          expect(document.format).toBe('sovrium-config-history')
          expect(document.versions.map((version) => version.number)).toEqual([1, 2])
          expect(document.versions.map((version) => version.current)).toEqual([true, false])
        })

        await test.step('CLI-HISTORY-005: diff shows the page change between the two', async () => {
          const { stdout, exitCode } = await runHistory(['diff', '2'], workspace.dataDir)
          expect(exitCode).toBe(0)
          expect(stdout.split('\n')).toContain('@@ pages @@')
          expect(stdout).toContain('Soup of the day')
          expect(stdout).toContain('Soup and a salad')
        })

        await test.step('CLI-HISTORY-008: a dry run writes nothing', async () => {
          const { stdout, exitCode } = await runHistory(
            ['restore', '2', workspace.configPath, '--dry-run'],
            workspace.dataDir
          )
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Would write pages.yaml.')
          expect(await versionDirectories(workspace.dataDir)).toHaveLength(2)
        })

        await test.step('CLI-HISTORY-040: a dry run given a value writes nothing', async () => {
          const pages = join(workspace.projectDir, 'pages.yaml')
          const before = await readFile(pages, 'utf-8')
          for (const asked of ['--dry-run=true', '--dry-run=false']) {
            const { stdout, stderr, exitCode } = await runHistory(
              ['restore', '2', workspace.configPath, asked],
              workspace.dataDir
            )
            expect(await readFile(pages, 'utf-8'), asked).toBe(before)
            expect(await versionDirectories(workspace.dataDir), asked).toHaveLength(2)
            expect(stdout, `${asked}: ${stderr}`).toContain('Would write pages.yaml.')
            expect(exitCode, `${asked}: ${stderr}`).toBe(0)
          }
        })

        await test.step('CLI-HISTORY-007: restore puts the boot back, and restoring its record undoes it', async () => {
          await writeTree(workspace.projectDir, splitApp('Soup, salad and bread'))
          const restore = await runHistory(
            ['restore', '2', workspace.configPath],
            workspace.dataDir
          )
          expect(restore.exitCode).toBe(0)
          expect(await readFile(join(workspace.projectDir, 'pages.yaml'), 'utf-8')).toContain(
            'Soup of the day'
          )
          const redo = await runHistory(['restore', '1', workspace.configPath], workspace.dataDir)
          expect(redo.exitCode).toBe(0)
          expect(await readFile(join(workspace.projectDir, 'pages.yaml'), 'utf-8')).toContain(
            'Soup, salad and bread'
          )
        })

        await test.step('CLI-HISTORY-010: an unknown version is refused', async () => {
          const { stdout, stderr, exitCode } = await runHistory(
            ['restore', 'zzzz', workspace.configPath],
            workspace.dataDir
          )
          expect(exitCode).toBe(1)
          expect(`${stdout}\n${stderr}`).toContain('No config version matches "zzzz".')
        })

        await test.step('CLI-HISTORY-011: the limit drops the oldest versions', async () => {
          await writeTree(workspace.projectDir, splitApp('Soup, salad and a dessert'))
          const restore = await runHistory(
            ['restore', '1', workspace.configPath],
            workspace.dataDir,
            { SOVRIUM_CONFIG_HISTORY_LIMIT: '2' }
          )
          expect(restore.exitCode).toBe(0)
          expect(await versionDirectories(workspace.dataDir)).toHaveLength(2)
        })

        await test.step('CLI-HISTORY-006: a rotated secret is reported without its value', async () => {
          await seedVersion(
            workspace.dataDir,
            versionName('2030-01-01T00:00:00.000Z', 'c0ffee000001'),
            connectionApp({
              clientIdReference: '$env.CRM_CLIENT_ID',
              literalSecret: 'first-secret-1188',
            })
          )
          await seedVersion(
            workspace.dataDir,
            versionName('2030-01-01T00:01:00.000Z', 'c0ffee000002'),
            connectionApp({
              clientIdReference: '$env.CRM_CLIENT_ID',
              literalSecret: 'second-secret-2299',
            })
          )
          const { stdout, exitCode } = await runHistory(['diff', '2', '1'], workspace.dataDir)
          expect(exitCode).toBe(0)
          expect(stdout).not.toContain('first-secret-1188')
          expect(stdout).not.toContain('second-secret-2299')
          expect(stdout).toContain('a secret value changed (not shown)')
        })

        await test.step('CLI-HISTORY-009: a version that no longer validates is refused', async () => {
          await seedVersion(
            workspace.dataDir,
            versionName('2030-01-01T00:02:00.000Z', 'badbad000003'),
            refusedApp('Broken prices')
          )
          const { stdout, stderr, exitCode } = await runHistory(
            ['restore', 'badbad000003', workspace.configPath],
            workspace.dataDir
          )
          expect(exitCode).toBe(1)
          expect(`${stdout}\n${stderr}`).toContain('nothing was restored.')
        })

        await test.step('CLI-HISTORY-012: the verb documents its three forms and the top-level help lists it', async () => {
          const { stdout, exitCode } = await captureCliCommand('history', ['--help'])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('sovrium history restore <version> [config] [--dry-run]')
          const top = await captureCliCommand('--help')
          expect(top.stdout).toMatch(/^\s+sovrium history\b/m)
        })

        await test.step('CLI-HISTORY-015: diff --json puts the older version on the from side', async () => {
          const { stdout, exitCode } = await runHistory(
            ['diff', '1', '2', '--json'],
            workspace.dataDir
          )
          expect(exitCode).toBe(0)
          const document = JSON.parse(stdout) as {
            readonly format: string
            readonly from: { readonly number: number }
            readonly to: { readonly number: number }
          }
          expect(document.format).toBe('sovrium-config-history-diff')
          expect(document.from.number).toBe(2)
          expect(document.to.number).toBe(1)
        })

        await test.step('CLI-HISTORY-014: a version with no root config is refused', async () => {
          await seedVersion(
            workspace.dataDir,
            versionName('2030-01-01T00:03:00.000Z', 'f00f00000004'),
            { 'pages.yaml': splitApp('Lost root')['pages.yaml']! }
          )
          const { stdout, stderr, exitCode } = await runHistory(
            ['restore', 'f00f00000004', workspace.configPath],
            workspace.dataDir
          )
          expect(exitCode).toBe(1)
          expect(`${stdout}\n${stderr}`).toContain('holds no app.ts, app.yaml, app.yml or app.json')
        })

        await test.step('CLI-HISTORY-013: a restore through a link in the project is refused', async () => {
          const outside = join(dirname(workspace.projectDir), 'linked-pages.yaml')
          await writeFile(outside, splitApp('Linked page')['pages.yaml']!, 'utf-8')
          await rm(join(workspace.projectDir, 'pages.yaml'))
          await symlink(outside, join(workspace.projectDir, 'pages.yaml'))
          const { stdout, stderr, exitCode } = await runHistory(
            ['restore', 'badbad000003', workspace.configPath],
            workspace.dataDir
          )
          expect(exitCode).toBe(1)
          expect(`${stdout}\n${stderr}`).toContain('would write through a link (pages.yaml)')
          expect(await readFile(outside, 'utf-8')).toContain('Linked page')
        })

        await test.step('CLI-HISTORY-033: a differing file under a linked folder refuses the whole restore', async () => {
          const linked = await makeWorkspace('regression-033')
          const linkedFolder = join(dirname(linked.projectDir), 'shared-config')
          try {
            await seedVersion(linked.dataDir, SPRING, nestedApp('bistro-spring', 'Spring menu'))
            await seedVersion(linked.dataDir, SUMMER, nestedApp('bistro-summer', 'Summer menu'))
            const current = nestedApp('bistro-summer', 'Summer menu')
            await writeTree(linked.projectDir, { 'app.yaml': current['app.yaml']! })
            await writeTree(linkedFolder, { 'pages.yaml': current['config/pages.yaml']! })
            await symlink(linkedFolder, join(linked.projectDir, 'config'))
            const { stdout, stderr, exitCode } = await runHistory(
              ['restore', '2', linked.configPath],
              linked.dataDir
            )
            expect(exitCode).toBe(1)
            expect(`${stdout}\n${stderr}`).toContain('would write through a link (config)')
            expect(await readFile(linked.configPath, 'utf-8')).toContain('name: bistro-summer')
          } finally {
            await linked.cleanup()
          }
        })

        await test.step('CLI-HISTORY-016: a refused reload drops its message, and the next reload records none', async () => {
          // A reboot on a fresh project: this criterion needs a live server
          // and must not disturb the numbering the steps above relied on.
          const fresh = await makeWorkspace('regression-016')
          try {
            await writeTree(fresh.projectDir, splitApp('Dinner from seven'))
            const server016 = await startCliWithConfigFile(fresh.configPath, {
              dataDir: fresh.dataDir,
            })
            try {
              expect(await waitForVersions(fresh.dataDir, 1, 15_000)).toHaveLength(1)
              const reloadEnv = {
                SOVRIUM_LOCK_DIR: server016.lockDir,
                SOVRIUM_DATA_DIR: fresh.dataDir,
              }
              await writeTree(fresh.projectDir, refusedApp('Dinner from six'))
              const refused = await captureCliCommand('reload', ['--message', 'Earlier dinner'], {
                env: reloadEnv,
              })
              expect(refused.exitCode).toBe(1)
              await writeTree(fresh.projectDir, splitApp('Dinner from six'))
              const accepted = await captureCliCommand('reload', [], { env: reloadEnv })
              expect(accepted.exitCode).toBe(0)
              expect(await waitForVersions(fresh.dataDir, 2, 15_000)).toHaveLength(2)
              const document = await readHistoryJson(fresh.configPath, fresh.dataDir)
              expect(document.versions[0]!.message).toBeNull()
            } finally {
              await server016.cleanup()
            }
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-027: a folder in the history that is not a version is never listed or deleted', async () => {
          const fresh = await makeWorkspace('regression-027')
          try {
            await seedVersion(fresh.dataDir, SPRING, splitApp('Spring menu'))
            await seedVersion(fresh.dataDir, SUMMER, splitApp('Summer menu'))
            await writeTree(fresh.projectDir, splitApp('Autumn menu'))
            await writeTree(join(fresh.dataDir, 'history', 'notes'), splitApp('Autumn menu'))
            const restore = await runHistory(['restore', SUMMER, fresh.configPath], fresh.dataDir, {
              SOVRIUM_CONFIG_HISTORY_LIMIT: '2',
            })
            expect(restore.exitCode).toBe(0)
            expect(existsSync(join(fresh.dataDir, 'history', 'notes', 'pages.yaml'))).toBe(true)
            const document = await readHistoryJson(fresh.configPath, fresh.dataDir)
            expect(document.versions.map((version) => version.name)).not.toContain('notes')
            expect(document.versions).toHaveLength(2)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-025: two versions of a split config whose root file is unchanged carry different hashes', async () => {
          const fresh = await makeWorkspace('regression-025')
          try {
            await seedVersion(fresh.dataDir, SPRING, splitApp('Spring menu'))
            await writeTree(fresh.projectDir, splitApp('Summer menu'))
            expect(
              (await runHistory(['restore', SPRING, fresh.configPath], fresh.dataDir)).exitCode
            ).toBe(0)
            await writeTree(fresh.projectDir, splitApp('Autumn menu'))
            expect(
              (await runHistory(['restore', SPRING, fresh.configPath], fresh.dataDir)).exitCode
            ).toBe(0)
            const records = (
              await readHistoryJson(fresh.configPath, fresh.dataDir)
            ).versions.filter((version) => version.source === 'before-restore')
            expect(records).toHaveLength(2)
            expect(records[0]!.hash).not.toBe(records[1]!.hash)
            const summer = records.at(-1)!
            expect(
              (await runHistory(['restore', summer.hash, fresh.configPath], fresh.dataDir)).exitCode
            ).toBe(0)
            expect(await readFile(join(fresh.projectDir, 'pages.yaml'), 'utf-8')).toContain(
              'Summer menu'
            )
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-029: SOVRIUM_CONFIG_HISTORY_LIMIT accepts only a whole number written in digits', async () => {
          const { stdout, stderr, exitCode } = await runHistory(
            [workspace.configPath, '--json'],
            workspace.dataDir,
            { SOVRIUM_CONFIG_HISTORY_LIMIT: '1e2' }
          )
          expect(exitCode).toBe(0)
          expect((JSON.parse(stdout) as HistoryDocument).limit).toBe(20)
          expect(stderr).toContain(
            'SOVRIUM_CONFIG_HISTORY_LIMIT must be a whole number from 0 to 500'
          )
        })

        await test.step('CLI-HISTORY-026: control characters read from the history are printed escaped', async () => {
          const fresh = await makeWorkspace('regression-026')
          try {
            await seedVersion(fresh.dataDir, SPRING, {
              ...splitApp('Spring menu'),
              'dr\u001b[31mafts/notes.yaml': 'note: kept\n',
            })
            await writeFile(
              join(fresh.dataDir, 'history', `${SPRING}.json`),
              JSON.stringify({
                root: 'app.yaml',
                source: 'reload',
                message: 'Paint \u001b[31mred',
                engine: '0.0.0',
              }),
              'utf-8'
            )
            await writeTree(fresh.projectDir, splitApp('Summer menu'))
            const list = await runHistory([fresh.configPath], fresh.dataDir)
            expect(list.stdout).not.toContain('\u001b')
            expect(list.stdout).toContain('Paint \\x1b[31mred')
            const dryRun = await runHistory(
              ['restore', SPRING, fresh.configPath, '--dry-run'],
              fresh.dataDir
            )
            expect(dryRun.stdout).not.toContain('\u001b')
            expect(dryRun.stdout).toContain('dr\\x1b[31mafts/notes.yaml')
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-022: a record naming a root outside the version is not believed, and diff refuses a link', async () => {
          const fresh = await makeWorkspace('regression-022')
          try {
            await writeFile(join(fresh.dataDir, 'outside.yaml'), 'name: host-file-7713\n', 'utf-8')
            await seedVersion(fresh.dataDir, SPRING, splitApp('Lunch at noon'))
            await seedVersion(fresh.dataDir, SUMMER, splitApp('Lunch at one'))
            await writeFile(
              join(fresh.dataDir, 'history', `${SUMMER}.json`),
              JSON.stringify({
                root: '../../outside.yaml',
                source: 'boot',
                message: null,
                engine: '0.0.0',
              }),
              'utf-8'
            )
            const diff = await runHistory(['diff', '2', '1'], fresh.dataDir)
            expect(diff.exitCode).toBe(0)
            expect(diff.stdout).not.toContain('host-file-7713')
            expect(diff.stdout).toContain('Lunch at one')
            const linked = versionName('2026-11-01T09:05:00.000Z', 'dddd0000eeee')
            await seedVersion(fresh.dataDir, linked, { 'app.yaml': splitApp('x')['app.yaml']! })
            await symlink(
              join(fresh.dataDir, 'outside.yaml'),
              join(fresh.dataDir, 'history', linked, 'pages.yaml')
            )
            const refused = await runHistory(['diff', '2', 'dddd0000eeee'], fresh.dataDir)
            expect(refused.exitCode).toBe(1)
            expect(`${refused.stdout}\n${refused.stderr}`).toContain('diff reads plain files only.')
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-021: diff and a dry run never run a TypeScript version, and its lines are not printed', async () => {
          const fresh = await makeWorkspace('regression-021')
          const markerPath = join(fresh.dataDir, '..', 'regression-ran.marker')
          try {
            await seedVersion(fresh.dataDir, SPRING, markerTsApp(markerPath, 'First banner'))
            await seedVersion(fresh.dataDir, SUMMER, markerTsApp(markerPath, 'Second banner'))
            await writeTree(fresh.projectDir, markerTsApp(markerPath, 'Second banner'))
            const diff = await runHistory(['diff', '2', '1'], fresh.dataDir)
            expect(diff.exitCode).toBe(0)
            expect(diff.stdout.split('\n').some((line) => line.startsWith('~app.ts: '))).toBe(true)
            expect(diff.stdout).not.toContain('First banner')
            const dryRun = await runHistory(
              ['restore', '2', join(fresh.projectDir, 'app.ts'), '--dry-run'],
              fresh.dataDir
            )
            expect(dryRun.exitCode).toBe(0)
            expect(dryRun.stdout).toContain('Validation runs when you restore')
            expect(existsSync(markerPath)).toBe(false)
          } finally {
            await rm(markerPath, { force: true })
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-017: a restore records every file it is about to overwrite', async () => {
          const fresh = await makeWorkspace('regression-017')
          try {
            await seedVersion(fresh.dataDir, SPRING, {
              ...splitApp('Spring menu'),
              'menu.yaml': pageFile('menu', '/menu', 'Old menu card'),
            })
            await seedVersion(fresh.dataDir, SUMMER, splitApp('Summer menu'))
            await writeTree(fresh.projectDir, {
              ...splitApp('Summer menu'),
              'menu.yaml': pageFile('menu', '/menu', 'Current menu card'),
            })
            const restore = await runHistory(['restore', '2', fresh.configPath], fresh.dataDir)
            expect(restore.exitCode).toBe(0)
            expect(recordedHash(restore.stdout)).toBeDefined()
            expect(await someVersionHolds(fresh.dataDir, 'menu.yaml', 'Current menu card')).toBe(
              true
            )
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-018: with the limit at 0 a restore still records what it replaces, and says so', async () => {
          const fresh = await makeWorkspace('regression-018')
          try {
            await seedVersion(fresh.dataDir, SPRING, splitApp('Spring menu'))
            await writeTree(fresh.projectDir, splitApp('Winter menu'))
            const restore = await runHistory(['restore', '1', fresh.configPath], fresh.dataDir, {
              SOVRIUM_CONFIG_HISTORY_LIMIT: '0',
            })
            expect(restore.exitCode).toBe(0)
            expect(restore.stdout).toContain(
              'It is kept although SOVRIUM_CONFIG_HISTORY_LIMIT is 0.'
            )
            expect(await versionDirectories(fresh.dataDir)).toHaveLength(2)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-019: a restore records what it replaces even over the 5 MiB ceiling', async () => {
          const fresh = await makeWorkspace('regression-019')
          try {
            await seedVersion(fresh.dataDir, SPRING, splitApp('Spring menu'))
            await writeTree(fresh.projectDir, splitApp(`Large ${'x'.repeat(6 * 1024 * 1024)}`))
            const restore = await runHistory(['restore', '1', fresh.configPath], fresh.dataDir)
            expect(restore.exitCode).toBe(0)
            const versions = await versionDirectories(fresh.dataDir)
            expect(versions).toHaveLength(2)
            const recorded = join(fresh.dataDir, 'history', versions.at(-1)!, 'pages.yaml')
            expect((await stat(recorded)).size).toBeGreaterThan(6 * 1024 * 1024)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-020: a restore whose record cannot be written is refused and writes nothing', async () => {
          const fresh = await makeWorkspace('regression-020')
          const historyDir = join(fresh.dataDir, 'history')
          try {
            await seedVersion(fresh.dataDir, SPRING, splitApp('Spring menu'))
            await writeTree(fresh.projectDir, splitApp('Hand-edited menu'))
            await chmod(historyDir, 0o555)
            const { stdout, stderr, exitCode } = await runHistory(
              ['restore', '1', fresh.configPath],
              fresh.dataDir
            )
            expect(exitCode).toBe(1)
            expect(`${stdout}\n${stderr}`).toContain(
              'Could not record the files this restore replaces ('
            )
            expect(await readFile(join(fresh.projectDir, 'pages.yaml'), 'utf-8')).toContain(
              'Hand-edited menu'
            )
          } finally {
            await chmod(historyDir, 0o755).catch(() => {})
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-023: a restore that would replace something other than a plain file is refused first', async () => {
          const fresh = await makeWorkspace('regression-023')
          try {
            await seedVersion(fresh.dataDir, SPRING, splitApp('Spring menu'))
            await writeTree(fresh.projectDir, { 'app.yaml': splitApp('x')['app.yaml']! })
            await mkdir(join(fresh.projectDir, 'pages.yaml'), { recursive: true })
            const { stdout, stderr, exitCode } = await runHistory(
              ['restore', '1', fresh.configPath],
              fresh.dataDir
            )
            expect(exitCode).toBe(1)
            expect(`${stdout}\n${stderr}`).toContain(
              'Version 1 would replace pages.yaml, which is not a plain file; nothing was restored.'
            )
            expect(await versionDirectories(fresh.dataDir)).toEqual([SPRING])
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-024: a restore that fails part way says what it wrote and names its undo', async () => {
          const fresh = await makeWorkspace('regression-024')
          const configDir = join(fresh.projectDir, 'config')
          try {
            await seedVersion(fresh.dataDir, SPRING, nestedApp('bistro-spring', 'Spring menu'))
            await seedVersion(fresh.dataDir, SUMMER, nestedApp('bistro-summer', 'Summer menu'))
            await writeTree(fresh.projectDir, nestedApp('bistro-summer', 'Summer menu'))
            await chmod(configDir, 0o555)
            const restore = await runHistory(['restore', '2', fresh.configPath], fresh.dataDir)
            expect(restore.exitCode).toBe(1)
            const output = `${restore.stdout}\n${restore.stderr}`
            expect(output).toContain('Written: app.yaml')
            expect(output).toContain('Not written: config/pages.yaml')
            const undoLine = output.match(
              /Run sovrium history restore ([0-9a-f]{12}) \S+ to put the project back\./
            )
            expect(undoLine).not.toBeNull()
            const undo = await runHistory(
              ['restore', undoLine![1]!, fresh.configPath],
              fresh.dataDir
            )
            expect(undo.exitCode).toBe(0)
            expect(await readFile(fresh.configPath, 'utf-8')).toContain('name: bistro-summer')
          } finally {
            await chmod(configDir, 0o755).catch(() => {})
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-028: a boot records the bytes it read, even when a file changed while the server was starting', async () => {
          // A reboot on a fresh TypeScript project: its root rewrites the page
          // module it imported while it is evaluated.
          const fresh = await makeWorkspace('regression-028')
          try {
            await writeTree(fresh.projectDir, {
              'home.ts':
                "export default { name: 'home', path: '/', components: [{ type: 'text', content: 'Served at boot' }] }\n",
              'app.ts': [
                "import { writeFileSync } from 'node:fs'",
                "import { join } from 'node:path'",
                "import home from './home'",
                "writeFileSync(join(import.meta.dir, 'home.ts'), \"export default { name: 'home', path: '/', components: [] }\\n\")",
                "export default { name: 'boot-bytes', pages: [home] }",
                '',
              ].join('\n'),
            })
            const server028 = await startCliWithConfigFile(join(fresh.projectDir, 'app.ts'), {
              dataDir: fresh.dataDir,
            })
            try {
              const versions = await waitForVersions(fresh.dataDir, 1, 15_000)
              expect(versions).toHaveLength(1)
              expect(
                await readFile(join(fresh.dataDir, 'history', versions[0]!, 'home.ts'), 'utf-8')
              ).toContain('Served at boot')
            } finally {
              await server028.cleanup()
            }
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-034: --json never prints a C1 control or a format character raw', async () => {
          const fresh = await makeWorkspace('regression-034')
          const message = 'Next\u0085line ‮esrever'
          try {
            await seedVersion(fresh.dataDir, SPRING, splitApp('Spring menu'))
            await writeFile(
              join(fresh.dataDir, 'history', `${SPRING}.json`),
              JSON.stringify({ root: 'app.yaml', source: 'reload', message, engine: '0.0.0' }),
              'utf-8'
            )
            await writeTree(fresh.projectDir, splitApp('Spring menu'))
            const { stdout } = await runHistory([fresh.configPath, '--json'], fresh.dataDir)
            expect(stdout).not.toContain('\u0085')
            expect(stdout).not.toContain('‮')
            expect((JSON.parse(stdout) as HistoryDocument).versions[0]!.message).toBe(message)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-035: the text list prints a format character as \\u and four hex digits', async () => {
          const fresh = await makeWorkspace('regression-035')
          try {
            await seedVersion(fresh.dataDir, SPRING, splitApp('Spring menu'))
            await writeFile(
              join(fresh.dataDir, 'history', `${SPRING}.json`),
              JSON.stringify({
                root: 'app.yaml',
                source: 'reload',
                message: 'Zero​width',
                engine: '0.0.0',
              }),
              'utf-8'
            )
            await writeTree(fresh.projectDir, splitApp('Spring menu'))
            const { stdout } = await runHistory([fresh.configPath], fresh.dataDir)
            expect(stdout).not.toContain('​')
            expect(stdout).toContain('Zero\\u200bwidth')
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-031: diff refuses a version whose $ref leaves it, and a restore of it says the outside file stays', async () => {
          const fresh = await makeWorkspace('regression-031')
          const shared = join(dirname(fresh.projectDir), 'shared')
          try {
            await mkdir(shared, { recursive: true })
            await writeFile(
              join(shared, 'pages.yaml'),
              splitApp('Shared page 8813')['pages.yaml']!,
              'utf-8'
            )
            const outsideVersion = versionName('2026-11-01T08:00:00.000Z', '555500006666')
            await seedVersion(fresh.dataDir, outsideVersion, {
              'app.yaml': ['name: bistro-site', 'pages:', '  $ref: ../shared/pages.yaml', ''].join(
                '\n'
              ),
            })
            await seedVersion(fresh.dataDir, SUMMER, splitApp('Summer menu'))
            await writeTree(fresh.projectDir, splitApp('Summer menu'))
            const diff = await runHistory(['diff', '555500006666'], fresh.dataDir)
            expect(diff.exitCode).toBe(1)
            expect(`${diff.stdout}\n${diff.stderr}`).toContain('diff reads the version only.')
            expect(`${diff.stdout}\n${diff.stderr}`).not.toContain('Shared page 8813')
            const restore = await runHistory(
              ['restore', '555500006666', fresh.configPath],
              fresh.dataDir
            )
            expect(restore.exitCode).toBe(0)
            expect(restore.stdout).toContain('the restore leaves that file as it is now.')
          } finally {
            await fresh.cleanup()
            await rm(shared, { recursive: true, force: true })
          }
        })

        await test.step('CLI-HISTORY-032: a restore keeps the permissions of every file it replaces', async () => {
          const fresh = await makeWorkspace('regression-032')
          try {
            await seedVersion(fresh.dataDir, SPRING, splitApp('Spring menu'))
            await writeTree(fresh.projectDir, splitApp('Summer menu'))
            await chmod(join(fresh.projectDir, 'pages.yaml'), 0o600)
            const restore = await runHistory(['restore', '1', fresh.configPath], fresh.dataDir)
            expect(restore.exitCode).toBe(0)
            expect((await stat(join(fresh.projectDir, 'pages.yaml'))).mode & 0o777).toBe(0o600)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-030: restoring the oldest version of a full history keeps it and names the version dropped', async () => {
          const fresh = await makeWorkspace('regression-030')
          try {
            await seedVersion(fresh.dataDir, SPRING, splitApp('Spring menu'))
            await seedVersion(fresh.dataDir, SUMMER, splitApp('Summer menu'))
            await writeTree(fresh.projectDir, splitApp('Hand-edited menu'))
            const restore = await runHistory(['restore', '2', fresh.configPath], fresh.dataDir, {
              SOVRIUM_CONFIG_HISTORY_LIMIT: '2',
            })
            expect(restore.exitCode).toBe(0)
            const kept = await versionDirectories(fresh.dataDir)
            expect(kept).toContain(SPRING)
            expect(kept).not.toContain(SUMMER)
            expect(restore.stdout).toContain(`Dropped version ${SUMMER} to keep the history at 2.`)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-036: a restore removes only leftover temporary files, never a folder named like one', async () => {
          const fresh = await makeWorkspace('regression-036')
          const leftoverFolder = join(fresh.projectDir, `pages.yaml.${await deadPid()}.7.restore`)
          const leftoverFile = join(fresh.projectDir, `pages.yaml.${await deadPid()}.8.restore`)
          try {
            await seedVersion(fresh.dataDir, SPRING, splitApp('Spring menu'))
            await writeTree(fresh.projectDir, splitApp('Summer menu'))
            await mkdir(join(leftoverFolder, 'keep'), { recursive: true })
            await writeFile(leftoverFile, 'half-written\n', 'utf-8')
            const restore = await runHistory(['restore', '1', fresh.configPath], fresh.dataDir)
            expect(restore.exitCode).toBe(0)
            expect(existsSync(leftoverFile)).toBe(false)
            expect(existsSync(join(leftoverFolder, 'keep'))).toBe(true)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-HISTORY-037: a version that no longer validates is refused without echoing a value read outside the project', async () => {
          const fresh = await makeWorkspace('regression-037')
          const shared = join(dirname(fresh.projectDir), 'shared')
          try {
            await mkdir(shared, { recursive: true })
            await writeFile(join(shared, 'pages.yaml'), 'TOPSECRET: s3cr3t-value-6604\n', 'utf-8')
            await seedVersion(fresh.dataDir, SPRING, {
              'app.yaml': ['name: bistro-site', 'pages:', '  $ref: ../shared/pages.yaml', ''].join(
                '\n'
              ),
            })
            await writeTree(fresh.projectDir, splitApp('Summer menu'))
            const { stdout, stderr, exitCode } = await runHistory(
              ['restore', '1', fresh.configPath],
              fresh.dataDir
            )
            expect(exitCode).toBe(1)
            expect(`${stdout}\n${stderr}`).toContain('nothing was restored.')
            expect(`${stdout}\n${stderr}`).not.toContain('s3cr3t-value-6604')
          } finally {
            await fresh.cleanup()
            await rm(shared, { recursive: true, force: true })
          }
        })

        const sharedRepo = await makeSharedHistoryMonorepo()
        try {
          await test.step('CLI-HISTORY-038: a version records the shared files the config uses, and diff masks a secret changed in one', async () => {
            const server = await startCliWithConfigFile(sharedRepo.configPath, {
              dataDir: sharedRepo.dataDir,
            })
            try {
              const [first] = await waitForVersions(sharedRepo.dataDir, 1, 15_000)
              expect(
                (await filesUnder(join(sharedRepo.dataDir, 'history', first!))).toSorted()
              ).toEqual(['app.yaml', 'shared/brand-kit/connections.yaml'])
              await writeFile(sharedRepo.configPath, sharedHistoryAppYaml('crm-eu'))
              await writeFile(
                sharedRepo.sharedConnections,
                sharedConnectionsYaml({ label: 'CRM (EU)', secret: 'rotated-crm-secret-8830' })
              )
              const reload = await captureCliCommand('reload', [], {
                env: { SOVRIUM_LOCK_DIR: server.lockDir, SOVRIUM_DATA_DIR: sharedRepo.dataDir },
              })
              expect(reload.exitCode).toBe(0)
              expect(await waitForVersions(sharedRepo.dataDir, 2, 15_000)).toHaveLength(2)
            } finally {
              await server.cleanup()
            }
            const diff = await runHistory(['diff', '2', '1'], sharedRepo.dataDir)
            expect(diff.exitCode).toBe(0)
            expect(diff.stdout).toContain('+connections[0].label: "CRM (EU)"')
            expect(diff.stdout.split('\n')).toContain(
              '~connections[0].props.clientSecret: a secret value changed (not shown)'
            )
            expect(diff.stdout).not.toContain('rotated-crm-secret-8830')
          })

          await test.step('CLI-HISTORY-039: a restore writes the app’s files only and names the shared file it leaves', async () => {
            const restore = await runHistory(
              ['restore', '2', sharedRepo.configPath],
              sharedRepo.dataDir
            )
            expect(restore.exitCode, `${restore.stdout}\n${restore.stderr}`).toBe(0)
            expect(await readFile(sharedRepo.configPath, 'utf-8')).toContain('name: crm\n')
            expect(await readFile(sharedRepo.sharedConnections, 'utf-8')).toContain('CRM (EU)')
            expect(restore.stdout).toContain(sharedRepo.sharedConnections)
            expect(restore.stdout).toMatch(/leaves that file as it is/)
            expect((await filesUnder(sharedRepo.appDir)).toSorted()).toEqual(['app.yaml'])
          })
        } finally {
          await sharedRepo.cleanup()
        }
      } finally {
        await workspace.cleanup()
      }
    }
  )
})
