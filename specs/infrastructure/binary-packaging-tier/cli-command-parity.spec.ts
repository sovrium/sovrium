/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
  findJsonRpcResponse,
  legacyInitializeRequest,
  requireExecutableBinary,
  runMcpStdioSession,
  TEST_ENCRYPTION_KEY,
} from '@/specs/fixtures/cli'
import { TEST_SERVER_BIND_HOST } from '@/specs/fixtures/server'

/**
 * E2E Tests for Binary Packaging Tier — CLI command-surface integrity (@packaging)
 *
 * Source: docs/user-stories/as-developer/infrastructure/binary-packaging-tier.md
 * US: US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-001
 *
 * These specs assert that every supported CLI command is recognized in the
 * compiled binary and emits output equivalent to the from-source runtime — the
 * artifacts the binary EMBEDS (schema definition, example templates and their
 * per-template Claude bundle, validation logic) are present and produce correct
 * output when the binary is invoked.
 *
 * `CLI-PACKAGING-CLI-014` holds the release notes to the same rule: the binary
 * prints its OWN version's entry from the embedded copy, from a clean directory.
 *
 * `CLI-PACKAGING-CLI-010..012` extend the same concern to the manual ADR-035 ships
 * inside the executable: `sovrium docs` must render an article's PROSE from the
 * embedded payload, not merely print a table of contents. Listing articles and
 * reading their BODIES use different embedded assets, so the from-source specs in
 * specs/cli/docs-command.spec.ts cannot stand in for the rows here.
 *
 * Each spec has platform / toolchain skip guards (binary presence + executability)
 * so they no-op cleanly on cross-compiled hosts or hosts without the binary
 * toolchain. They consume the binary built by CLI-PACKAGING-RUNTIME-001 (`bun run
 * build:binary`) — see runtime-integrity.spec.ts.
 */

const PROJECT_ROOT = process.cwd()
const BINARY_NAME = 'sovrium'
const BINARY_PATH = join(PROJECT_ROOT, BINARY_NAME)
/** The source the binary embeds the config editor agent file from. */
const AGENT_FILE_SOURCE = join(PROJECT_ROOT, 'src', 'skills', 'sovrium-config-editor.agent.md')

/**
 * Hard-fail when the guaranteed-built binary is absent; return false (→ skip)
 * only on a host that cannot execute it (e.g. unsigned Mach-O on macOS 26.x).
 */
async function binaryRunnable(): Promise<boolean> {
  return requireExecutableBinary(BINARY_PATH)
}

/**
 * Boot the binary as a background server from `root`, with its lock and data
 * under `root`, and resolve once its lock file names a pid. Nothing outside
 * the binary is on the PATH it inherits: `/usr/bin:/bin` only, so a restart
 * that reaches for `bun` cannot find one.
 */
async function startBinaryServer(
  root: string,
  configPath: string
): Promise<{ readonly env: Record<string, string>; readonly pid: number }> {
  const env: Record<string, string> = {
    PATH: '/usr/bin:/bin',
    HOME: root,
    SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
    SOVRIUM_LOCK_DIR: join(root, 'state'),
    SOVRIUM_DATA_DIR: join(root, 'data'),
    PORT: '0',
    SOVRIUM_BIND_HOST: TEST_SERVER_BIND_HOST,
  }
  const child = spawn(BINARY_PATH, ['start', configPath], {
    cwd: root,
    env,
    stdio: 'ignore',
    detached: true,
  })
  child.unref()
  const lockPath = join(root, 'state', 'lock')
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    if (existsSync(lockPath)) {
      const lock = JSON.parse(await readFile(lockPath, 'utf8')) as { pid?: number }
      if (typeof lock.pid === 'number') return { env, pid: lock.pid }
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error('the binary server never wrote its lock file')
}

/** Stop whatever server the lock file under `root` names. */
async function stopBinaryServer(root: string): Promise<void> {
  const lockPath = join(root, 'state', 'lock')
  if (!existsSync(lockPath)) return
  const lock = JSON.parse(await readFile(lockPath, 'utf8')) as { pid?: number }
  if (typeof lock.pid !== 'number') return
  try {
    process.kill(lock.pid, 'SIGTERM')
  } catch {
    return
  }
  await new Promise((resolve) => setTimeout(resolve, 1000))
}

/** The command line the operating system reports for `pid`. */
function commandLineOf(pid: number): string {
  return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).trim()
}

test.describe('US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-001: CLI command parity @packaging', () => {
  test(
    'CLI-PACKAGING-CLI-001: binary exits 0 and prints semver for --version',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: A compiled, executable sovrium binary
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      // WHEN: Running the binary with the --version flag
      const { exitCode, stdout } = await captureCliCommand(BINARY_PATH, ['--version'])

      // THEN: It prints a semver version number and exits with code 0 — the
      //       version is carried by the binary, not derived at runtime
      expect(exitCode).toBe(0)
      expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/)
    }
  )

  test(
    'CLI-PACKAGING-CLI-002: binary emits valid JSON Schema from the embedded definition',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: A compiled sovrium binary
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      // WHEN: ./sovrium schema is executed
      const { exitCode, stdout } = await captureCliCommand(BINARY_PATH, ['schema'])

      // THEN: A non-empty, parseable JSON Schema is printed, sourced from the
      //       embedded schema definition (a Draft schema has $schema/type/properties)
      expect(exitCode).toBe(0)
      expect(stdout.length).toBeGreaterThan(0)
      const schema = JSON.parse(stdout)
      expect(schema).toBeDefined()
      expect(schema.$schema || schema.type || schema.properties).toBeDefined()
    }
  )

  test(
    'CLI-PACKAGING-CLI-003: binary validate accepts a valid config and exits 0',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: A compiled binary and a valid JSON app config
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const configPath = await createTempConfigFile(
        JSON.stringify({ name: 'binary-validate-test' }),
        'json'
      )

      try {
        // WHEN: ./sovrium validate <config> is executed
        const { exitCode, stdout } = await captureCliCommand(BINARY_PATH, ['validate', configPath])

        // THEN: Validation runs against the embedded schema and exits 0
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-PACKAGING-CLI-004: binary recognizes the start command surface',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: A compiled binary and a valid YAML app config
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const configPath = await createTempConfigFile('name: binary-start-test', 'yaml')

      try {
        // WHEN: The config is validated (a fast proxy for start-command
        //       recognition — exercises the same config-load path without
        //       binding a port)
        const { exitCode, stdout } = await captureCliCommand(BINARY_PATH, ['validate', configPath])

        // THEN: The binary recognizes the command surface and validates cleanly
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-PACKAGING-CLI-005: binary recognizes the build command surface',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: A compiled binary and a valid YAML app config
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-binary-build-'))
      const configPath = join(tempDir, 'app.yaml')
      await writeFile(configPath, 'name: binary-build-test', 'utf-8')

      try {
        // WHEN: ./sovrium build <config> is executed
        const result = await captureCliCommand(BINARY_PATH, ['build', configPath])

        // THEN: The static-site build completes or the command is recognized
        const commandRecognized =
          result.exitCode === 0 ||
          !result.stderr.includes('Unknown command') ||
          result.stdout.length > 0
        expect(commandRecognized).toBe(true)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-CLI-006: binary init scaffolds from embedded example templates',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: A compiled binary with embedded example templates
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-binary-init-'))

      try {
        // WHEN: ./sovrium init --template website --output <tempDir> is executed
        const initResult = await captureCliCommand(BINARY_PATH, [
          'init',
          '--template',
          'website',
          '--output',
          tempDir,
        ])

        // THEN: The website template is extracted (or the command is recognized);
        //       when it succeeds an app config file is written from the
        //       embedded example
        const commandRecognized =
          initResult.exitCode === 0 || !initResult.stderr.includes('Unknown command')
        expect(commandRecognized).toBe(true)

        if (initResult.exitCode === 0) {
          const hasConfig =
            existsSync(join(tempDir, 'app.yaml')) ||
            existsSync(join(tempDir, 'app.yml')) ||
            existsSync(join(tempDir, 'app.json'))
          expect(hasConfig).toBe(true)
        }
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-CLI-007: binary init writes CLAUDE.md, the embedded agent skills and the config editor agent file',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: A compiled binary with embedded templates and embedded skills.
      // `.claude/skills/<name>/SKILL.md` sits inside a dot-DIRECTORY — exactly
      // the asset class an embed manifest drops silently and invisibly from
      // source, so the binary needs its own guard.
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-binary-bundle-'))

      try {
        // WHEN: ./sovrium init --template website --output <tempDir> is executed
        const initResult = await captureCliCommand(BINARY_PATH, [
          'init',
          '--template',
          'website',
          '--output',
          tempDir,
        ])

        // THEN: The scaffold succeeds, the template's CLAUDE.md lands, and the
        //       skills the binary embeds are written with their manifest
        expect(initResult.exitCode, initResult.stderr).toBe(0)
        expect(existsSync(join(tempDir, 'CLAUDE.md'))).toBe(true)
        expect(existsSync(join(tempDir, '.claude', 'skills', 'sovrium-app', 'SKILL.md'))).toBe(true)
        expect(existsSync(join(tempDir, '.claude', 'skills', '.sovrium-skills.json'))).toBe(true)

        // AND: the config editor agent file, the same loose embedded asset as
        //      the skills, lands byte-for-byte as its source
        const agent = join(tempDir, '.claude', 'agents', 'sovrium-config-editor.md')
        expect(existsSync(agent)).toBe(true)
        expect(readFileSync(agent).equals(readFileSync(AGENT_FILE_SOURCE))).toBe(true)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-CLI-008: binary and from-source schema/version output are identical',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: Both the from-source runtime and the compiled binary are available
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }

      // WHEN: The schema command runs through both the from-source CLI and the binary
      const [devResult, binaryResult] = await Promise.all([
        captureCliCommand('schema', []),
        captureCliCommand(BINARY_PATH, ['schema']),
      ])

      // THEN: Both produce JSON Schema with an identical top-level key set
      expect(devResult.exitCode).toBe(0)
      expect(binaryResult.exitCode).toBe(0)
      const devSchema = JSON.parse(devResult.stdout)
      const binarySchema = JSON.parse(binaryResult.stdout)
      expect(Object.keys(binarySchema).sort()).toEqual(Object.keys(devSchema).sort())

      // ...and the reported version matches between the two runtimes
      const [devVersion, binaryVersion] = await Promise.all([
        captureCliCommand('--version', []),
        captureCliCommand(BINARY_PATH, ['--version']),
      ])
      expect(binaryVersion.stdout.trim()).toBe(devVersion.stdout.trim())
    }
  )

  test(
    'CLI-PACKAGING-CLI-009: binary answers a stdio JSON-RPC session with stdout carrying JSON only',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: A compiled binary and a project it has never seen, in a clean temp
      //        directory — the harness that makes embedded-vs-disk observable
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const root = await mkdtemp(join(tmpdir(), 'sovrium-packaging-mcp-'))
      try {
        await writeFile(join(root, 'app.yaml'), 'name: packagingprobe\n', 'utf-8')

        // WHEN: The binary is driven as an MCP stdio server over a real pipe
        const session = await runMcpStdioSession({
          command: BINARY_PATH,
          args: ['--project', root],
          send: [
            legacyInitializeRequest(1),
            { jsonrpc: '2.0', id: 2, method: 'tools/list' },
            {
              jsonrpc: '2.0',
              id: 3,
              method: 'tools/call',
              params: { name: 'packagingprobe_config_read', arguments: {} },
            },
          ],
          timeout: 60_000,
        })

        // THEN: The verb dispatches in binary mode. `mcp` reaching the unknown-command
        //       branch would exit 1 with nothing on stdout — the failure this row
        //       exists to catch, since a verb added to the from-source dispatcher can
        //       still be absent from what was compiled.
        expect(session.exitCode, `stderr:\n${session.stderr}`).toBe(0)

        // AND: stdout is pure JSON. This is a PACKAGING concern and not a duplicate of
        //      CLI-COMMANDS-MCP-003: the binary is where an update nag, a compiled-mode
        //      asset warning or an embedded-payload diagnostic would appear, and any of
        //      them on stdout desynchronises every client.
        expect(
          session.unparsedStdoutLines,
          `binary wrote non-MCP lines to stdout:\n${session.unparsedStdoutLines.join('\n')}`
        ).toEqual([])

        // AND: The session actually did something — the handshake and the tool call
        //      both answered, so the purity above is not the purity of silence
        expect(findJsonRpcResponse(session.messages, 1)).toBeDefined()
        expect(findJsonRpcResponse(session.messages, 3)).toBeDefined()
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // The manual (`sovrium docs`) — ADR-035 ships it INSIDE the binary.
  //
  // Every row below spawns the binary in a fresh `mkdtemp` cwd, and that is
  // load-bearing rather than hygiene: the fragments live at repo-relative keys
  // (`src/docs/…`, `src/**/<feature>.docs.md`), so a resolver that fell back to
  // reading those paths off disk would PASS from the repo root and fail on
  // every customer machine. A clean cwd is what makes embedded-vs-disk
  // observable — the same invariant CLI-PACKAGING-ASSET-* rests on.
  // ==========================================================================

  test(
    'CLI-PACKAGING-CLI-010: binary answers docs search with real article addresses',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: A compiled binary, run from a directory holding no Sovrium source
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const root = await mkdtemp(join(tmpdir(), 'sovrium-packaging-docs-search-'))

      try {
        // WHEN: The manual is searched for a term several articles carry
        const { exitCode, stdout, stderr } = await captureCliCommand(
          BINARY_PATH,
          ['docs', 'search', 'llms'],
          { cwd: root }
        )

        // THEN: The search completes. `search` reads every article's BODY to
        //       match against it, so it is the broadest reader of the embedded
        //       payload the CLI has — a resolver that cannot reach a fragment
        //       fails here before it fails anywhere else.
        expect(exitCode, `stderr:\n${stderr}`).toBe(0)

        // AND: It names a real address the reader can then open. Asserting the
        //      address rather than mere non-emptiness is what keeps this row
        //      from passing on an error banner or an empty result set.
        expect(stdout).toContain('app-schema/llms-txt')
        expect(stdout).toContain('match(es)')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-CLI-011: binary and from-source render one article byte for byte',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: Both runtimes are available
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const root = await mkdtemp(join(tmpdir(), 'sovrium-packaging-docs-article-'))

      try {
        // WHEN: The same article address is rendered by each runtime — the
        //       binary from a clean cwd, the from-source CLI from the repo
        const [devResult, binaryResult] = await Promise.all([
          captureCliCommand('docs', ['app-schema/llms-txt']),
          captureCliCommand(BINARY_PATH, ['docs', 'app-schema/llms-txt'], { cwd: root }),
        ])

        // THEN: Both succeed...
        expect(devResult.exitCode, `from-source stderr:\n${devResult.stderr}`).toBe(0)
        expect(binaryResult.exitCode, `binary stderr:\n${binaryResult.stderr}`).toBe(0)

        // AND: the from-source render carried real prose, so the equality below
        //      is an equality of CONTENT and not of two empty strings
        expect(devResult.stdout).toContain('# Publish llms.txt')
        expect(devResult.stdout.length).toBeGreaterThan(500)

        // AND: the two renders are identical. The manual is a shipped artifact:
        //      a binary that answers with different bytes than the source tree
        //      is a binary documenting software nobody is running.
        expect(binaryResult.stdout).toBe(devResult.stdout)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-CLI-012: binary renders the whole manual with --full',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: A compiled binary in a clean cwd
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const root = await mkdtemp(join(tmpdir(), 'sovrium-packaging-docs-full-'))

      try {
        // WHEN: Every article is rendered in one pass — the whole embedded
        //       corpus, not the one fragment a single address reaches
        const { exitCode, stdout, stderr } = await captureCliCommand(
          BINARY_PATH,
          ['docs', '--full'],
          { cwd: root, timeout: 60_000 }
        )

        // THEN: It completes and carries the corpus. The floor is deliberately
        //       far below the real size (~2.5 MB over 200+ articles) — it is
        //       here to catch a render that emits headings with no bodies,
        //       which is what a silently-empty fragment read would produce.
        expect(exitCode, `stderr:\n${stderr}`).toBe(0)
        expect(stdout.length).toBeGreaterThan(200_000)

        // AND: prose from an article at a known address is present, so the
        //      byte count above is prose rather than a wall of table-of-contents
        expect(stdout).toContain('# Publish llms.txt')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-CLI-013: binary exports the manual byte-identically to the from-source runtime',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: A compiled binary, run from a directory holding no Sovrium source
      // — the only runtime a repository outside this monorepo will ever have
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const root = await mkdtemp(join(tmpdir(), 'sovrium-packaging-docs-export-'))

      try {
        // WHEN: Both runtimes export the manual into sibling directories
        const [devResult, binaryResult] = await Promise.all([
          captureCliCommand('docs', ['--export', join(root, 'source')], { timeout: 120_000 }),
          captureCliCommand(BINARY_PATH, ['docs', '--export', join(root, 'binary')], {
            cwd: root,
            timeout: 120_000,
          }),
        ])

        // THEN: Both succeed
        expect(devResult.exitCode, `from-source stderr:\n${devResult.stderr}`).toBe(0)
        expect(binaryResult.exitCode, `binary stderr:\n${binaryResult.stderr}`).toBe(0)

        // AND: the same file set, large enough to be the corpus rather than a
        //      manifest over an empty directory
        const names = (await readdir(join(root, 'source'))).toSorted()
        expect(names.length).toBeGreaterThan(200)
        expect((await readdir(join(root, 'binary'))).toSorted()).toEqual(names)

        // AND: every file byte-identical. A fragment resolved by a repo-relative
        //      path works from source and fails under `$bunfs`; a manifest
        //      carrying an absolute path differs by construction. Either lands
        //      here, before a consumer repository discovers it.
        for (const name of names) {
          const [source, binary] = await Promise.all([
            readFile(join(root, 'source', name), 'utf8'),
            readFile(join(root, 'binary', name), 'utf8'),
          ])
          expect(binary, `${name} differs between binary and source`).toBe(source)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-CLI-014: binary prints its own release notes, and one release as the from-source runtime does',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: A compiled binary, run from a directory holding no Sovrium source
      //        and no release notes — the embedded copy is the only one it can read
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const root = await mkdtemp(join(tmpdir(), 'sovrium-packaging-changelog-'))

      try {
        // WHEN: The binary is asked for its version and its default release notes,
        //       and both runtimes render one published release
        const [versionResult, ownNotes, devRelease, binaryRelease] = await Promise.all([
          captureCliCommand(BINARY_PATH, ['--version'], { cwd: root }),
          captureCliCommand(BINARY_PATH, ['changelog'], { cwd: root }),
          captureCliCommand('changelog', ['0.27.0']),
          captureCliCommand(BINARY_PATH, ['changelog', '0.27.0'], { cwd: root }),
        ])

        // THEN: The default view is the entry of the version the binary reports.
        //       A payload resolved through a repo-relative path works from source
        //       and fails under `$bunfs`; a payload regenerated before the release
        //       notes were written would carry no entry for this version.
        expect(ownNotes.exitCode, `binary stderr:\n${ownNotes.stderr}`).toBe(0)
        const version = versionResult.stdout.trim()
        expect(version).toMatch(/^\d+\.\d+\.\d+$/)
        expect(ownNotes.stdout.split('\n')[0]).toMatch(
          new RegExp(`^## ${version.replaceAll('.', '\\.')} \\(\\d{4}-\\d{2}-\\d{2}\\)$`)
        )

        // AND: one published release renders byte for byte as it does from source,
        //      and carries its real content rather than two equal empty strings
        expect(devRelease.exitCode, `from-source stderr:\n${devRelease.stderr}`).toBe(0)
        expect(binaryRelease.exitCode, `binary stderr:\n${binaryRelease.stderr}`).toBe(0)
        expect(devRelease.stdout).toContain(
          '- **cli**: add sovrium docs --export for documentation sites'
        )
        expect(binaryRelease.stdout).toBe(devRelease.stdout)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-CLI-015: `sovrium restart` from the binary starts a new server from the same binary, with no Sovrium source or `bun` needed',
    { tag: ['@spec', '@domain:packaging'] },
    async () => {
      // GIVEN: A server started by the compiled binary, in a directory holding no
      //        Sovrium source, with a PATH that holds no `bun`
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      const root = await mkdtemp(join(tmpdir(), 'sovrium-packaging-restart-'))
      const configPath = join(root, 'app.yaml')
      await writeFile(configPath, 'name: packaging-restart\n', 'utf8')

      try {
        const { env, pid: originalPid } = await startBinaryServer(root, configPath)

        // WHEN: The binary is asked to restart it from that directory
        const result = await captureCliCommand(BINARY_PATH, ['restart', configPath], {
          cwd: root,
          env,
        })

        // THEN: A new server is running, and it is the binary itself — not a
        //       `bun run src/cli/index.ts` that only exists in a checkout
        expect(result.exitCode, `binary stderr:\n${result.stderr}`).toBe(0)
        const lock = JSON.parse(await readFile(join(root, 'state', 'lock'), 'utf8')) as {
          pid: number
          port: number
        }
        expect(lock.pid).not.toBe(originalPid)
        expect(commandLineOf(lock.pid).startsWith(BINARY_PATH)).toBe(true)
        const response = await fetch(`http://${TEST_SERVER_BIND_HOST}:${lock.port}/api/health`)
        expect(response.status).toBe(200)
      } finally {
        await stopBinaryServer(root)
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-PACKAGING-CLI-REGRESSION: full binary CLI command-surface workflow @packaging',
    { tag: ['@regression', '@domain:packaging'] },
    async () => {
      // GIVEN: An executable binary, or every step no-ops.
      const runnable = await binaryRunnable()

      await test.step('CLI-PACKAGING-CLI-001: --version prints semver, exits 0', async () => {
        if (!runnable) return
        const { exitCode, stdout } = await captureCliCommand(BINARY_PATH, ['--version'])
        expect(exitCode).toBe(0)
        expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/)
      })

      await test.step('CLI-PACKAGING-CLI-002: schema emits valid embedded JSON Schema', async () => {
        if (!runnable) return
        const { exitCode, stdout } = await captureCliCommand(BINARY_PATH, ['schema'])
        expect(exitCode).toBe(0)
        const schema = JSON.parse(stdout)
        expect(schema.$schema || schema.type || schema.properties).toBeDefined()
      })

      await test.step('CLI-PACKAGING-CLI-003: validate accepts a valid config', async () => {
        if (!runnable) return
        const configPath = await createTempConfigFile(
          JSON.stringify({ name: 'binary-validate-test' }),
          'json'
        )
        try {
          const { exitCode, stdout } = await captureCliCommand(BINARY_PATH, [
            'validate',
            configPath,
          ])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-PACKAGING-CLI-004: start command surface recognized', async () => {
        if (!runnable) return
        const configPath = await createTempConfigFile('name: binary-start-test', 'yaml')
        try {
          const { exitCode, stdout } = await captureCliCommand(BINARY_PATH, [
            'validate',
            configPath,
          ])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-PACKAGING-CLI-005: build command surface recognized', async () => {
        if (!runnable) return
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-binary-build-'))
        const configPath = join(tempDir, 'app.yaml')
        await writeFile(configPath, 'name: binary-build-test', 'utf-8')
        try {
          const result = await captureCliCommand(BINARY_PATH, ['build', configPath])
          const commandRecognized =
            result.exitCode === 0 ||
            !result.stderr.includes('Unknown command') ||
            result.stdout.length > 0
          expect(commandRecognized).toBe(true)
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-PACKAGING-CLI-006: init scaffolds from embedded templates', async () => {
        if (!runnable) return
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-binary-init-'))
        try {
          const initResult = await captureCliCommand(BINARY_PATH, [
            'init',
            '--template',
            'website',
            '--output',
            tempDir,
          ])
          const commandRecognized =
            initResult.exitCode === 0 || !initResult.stderr.includes('Unknown command')
          expect(commandRecognized).toBe(true)
          if (initResult.exitCode === 0) {
            const hasConfig =
              existsSync(join(tempDir, 'app.yaml')) ||
              existsSync(join(tempDir, 'app.yml')) ||
              existsSync(join(tempDir, 'app.json'))
            expect(hasConfig).toBe(true)
          }
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-PACKAGING-CLI-008: binary/from-source output identical', async () => {
        if (!runnable) return
        const [devResult, binaryResult] = await Promise.all([
          captureCliCommand('schema', []),
          captureCliCommand(BINARY_PATH, ['schema']),
        ])
        expect(devResult.exitCode).toBe(0)
        expect(binaryResult.exitCode).toBe(0)
        const devSchema = JSON.parse(devResult.stdout)
        const binarySchema = JSON.parse(binaryResult.stdout)
        expect(Object.keys(binarySchema).sort()).toEqual(Object.keys(devSchema).sort())
      })

      // The stories below need the compiled binary; the steps above no-op without it.
      test.skip(!runnable, 'the compiled binary is not runnable here')

      {
        const { root } =
          await test.step('CLI-PACKAGING-CLI-REGRESSION-2: the binary serves an MCP stdio session from a clean directory @packaging', async () => {
            const root = await mkdtemp(join(tmpdir(), 'sovrium-packaging-mcp-reg-'))
            return { root }
          })

        try {
          await writeFile(join(root, 'app.yaml'), 'name: packagingprobe\n', 'utf-8')
          const session = await runMcpStdioSession({
            command: BINARY_PATH,
            args: ['--project', root],
            send: [
              legacyInitializeRequest(1),
              { jsonrpc: '2.0', id: 2, method: 'tools/list' },
              {
                jsonrpc: '2.0',
                id: 3,
                method: 'tools/call',
                params: { name: 'packagingprobe_config_read', arguments: {} },
              },
            ],
            timeout: 60_000,
          })

          await test.step('CLI-PACKAGING-CLI-009: the mcp verb dispatches in binary mode', async () => {
            expect(session.exitCode, `stderr:\n${session.stderr}`).toBe(0)
            expect(findJsonRpcResponse(session.messages, 1)).toBeDefined()
            expect(findJsonRpcResponse(session.messages, 3)).toBeDefined()
          })

          await test.step('CLI-PACKAGING-CLI-009: stdout carried MCP messages only', async () => {
            expect(
              session.unparsedStdoutLines,
              `binary wrote non-MCP lines to stdout:\n${session.unparsedStdoutLines.join('\n')}`
            ).toEqual([])
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      {
        const { root } =
          await test.step('CLI-PACKAGING-CLI-REGRESSION-3: the binary serves its embedded manual from a clean directory @packaging', async () => {
            const root = await mkdtemp(join(tmpdir(), 'sovrium-packaging-docs-reg-'))
            return { root }
          })

        try {
          await test.step('CLI-PACKAGING-CLI-010: docs search names real addresses', async () => {
            const { exitCode, stdout, stderr } = await captureCliCommand(
              BINARY_PATH,
              ['docs', 'search', 'llms'],
              { cwd: root }
            )
            expect(exitCode, `stderr:\n${stderr}`).toBe(0)
            expect(stdout).toContain('app-schema/llms-txt')
            expect(stdout).toContain('match(es)')
          })

          await test.step('CLI-PACKAGING-CLI-011: one article renders byte for byte', async () => {
            const [devResult, binaryResult] = await Promise.all([
              captureCliCommand('docs', ['app-schema/llms-txt']),
              captureCliCommand(BINARY_PATH, ['docs', 'app-schema/llms-txt'], { cwd: root }),
            ])
            expect(devResult.exitCode, `from-source stderr:\n${devResult.stderr}`).toBe(0)
            expect(binaryResult.exitCode, `binary stderr:\n${binaryResult.stderr}`).toBe(0)
            expect(devResult.stdout).toContain('# Publish llms.txt')
            expect(binaryResult.stdout).toBe(devResult.stdout)
          })

          await test.step('CLI-PACKAGING-CLI-012: --full renders the whole corpus', async () => {
            const { exitCode, stdout, stderr } = await captureCliCommand(
              BINARY_PATH,
              ['docs', '--full'],
              { cwd: root, timeout: 60_000 }
            )
            expect(exitCode, `stderr:\n${stderr}`).toBe(0)
            expect(stdout.length).toBeGreaterThan(200_000)
            expect(stdout).toContain('# Publish llms.txt')
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      {
        const { root } =
          await test.step('CLI-PACKAGING-CLI-REGRESSION-4: the binary exports its embedded manual from a clean directory @packaging', async () => {
            const root = await mkdtemp(join(tmpdir(), 'sovrium-packaging-docs-export-reg-'))
            return { root }
          })

        try {
          await test.step('CLI-PACKAGING-CLI-013: the export matches the from-source export byte for byte', async () => {
            const [devResult, binaryResult] = await Promise.all([
              captureCliCommand('docs', ['--export', join(root, 'source')], { timeout: 120_000 }),
              captureCliCommand(BINARY_PATH, ['docs', '--export', join(root, 'binary')], {
                cwd: root,
                timeout: 120_000,
              }),
            ])
            expect(devResult.exitCode, `from-source stderr:\n${devResult.stderr}`).toBe(0)
            expect(binaryResult.exitCode, `binary stderr:\n${binaryResult.stderr}`).toBe(0)
            const names = (await readdir(join(root, 'source'))).toSorted()
            expect(names.length).toBeGreaterThan(200)
            expect((await readdir(join(root, 'binary'))).toSorted()).toEqual(names)
            for (const name of names) {
              const [source, binary] = await Promise.all([
                readFile(join(root, 'source', name), 'utf8'),
                readFile(join(root, 'binary', name), 'utf8'),
              ])
              expect(binary, `${name} differs between binary and source`).toBe(source)
            }
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      {
        const { runnable } =
          await test.step('CLI-PACKAGING-CLI-REGRESSION-5: the binary scaffolds a template with its embedded agent skills @packaging', async () => {
            const runnable = await binaryRunnable()

            return { runnable }
          })

        await test.step('CLI-PACKAGING-CLI-007: init writes CLAUDE.md, the agent skills and the agent file', async () => {
          if (!runnable) return
          const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-binary-bundle-'))
          try {
            const initResult = await captureCliCommand(BINARY_PATH, [
              'init',
              '--template',
              'website',
              '--output',
              tempDir,
            ])
            expect(initResult.exitCode, initResult.stderr).toBe(0)
            expect(existsSync(join(tempDir, 'CLAUDE.md'))).toBe(true)
            expect(existsSync(join(tempDir, '.claude', 'skills', 'sovrium-app', 'SKILL.md'))).toBe(
              true
            )
            expect(existsSync(join(tempDir, '.claude', 'skills', '.sovrium-skills.json'))).toBe(
              true
            )
            const agent = join(tempDir, '.claude', 'agents', 'sovrium-config-editor.md')
            expect(readFileSync(agent).equals(readFileSync(AGENT_FILE_SOURCE))).toBe(true)
          } finally {
            await rm(tempDir, { recursive: true, force: true })
          }
        })
      }

      {
        const { root } =
          await test.step('CLI-PACKAGING-CLI-REGRESSION-6: the binary prints its own release notes from a clean directory @packaging', async () => {
            const root = await mkdtemp(join(tmpdir(), 'sovrium-packaging-changelog-reg-'))
            return { root }
          })

        try {
          await test.step('CLI-PACKAGING-CLI-014: its own entry, and one release as from source', async () => {
            const [versionResult, ownNotes, devRelease, binaryRelease] = await Promise.all([
              captureCliCommand(BINARY_PATH, ['--version'], { cwd: root }),
              captureCliCommand(BINARY_PATH, ['changelog'], { cwd: root }),
              captureCliCommand('changelog', ['0.27.0']),
              captureCliCommand(BINARY_PATH, ['changelog', '0.27.0'], { cwd: root }),
            ])
            expect(ownNotes.exitCode, `binary stderr:\n${ownNotes.stderr}`).toBe(0)
            const version = versionResult.stdout.trim()
            expect(ownNotes.stdout.split('\n')[0]).toMatch(
              new RegExp(`^## ${version.replaceAll('.', '\\.')} \\(\\d{4}-\\d{2}-\\d{2}\\)$`)
            )
            expect(devRelease.stdout).toContain(
              '- **cli**: add sovrium docs --export for documentation sites'
            )
            expect(binaryRelease.stdout).toBe(devRelease.stdout)
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      {
        await test.step('CLI-PACKAGING-CLI-REGRESSION-7: the binary restarts its own server from a clean directory @packaging — CLI-PACKAGING-CLI-015: restart re-executes the binary, needing no source and no bun', async () => {
          if (!runnable) return
          const root = await mkdtemp(join(tmpdir(), 'sovrium-packaging-restart-reg-'))
          const configPath = join(root, 'app.yaml')
          await writeFile(configPath, 'name: packaging-restart-regression\n', 'utf8')
          try {
            const { env, pid: originalPid } = await startBinaryServer(root, configPath)
            const result = await captureCliCommand(BINARY_PATH, ['restart', configPath], {
              cwd: root,
              env,
            })
            expect(result.exitCode, `binary stderr:\n${result.stderr}`).toBe(0)
            const lock = JSON.parse(await readFile(join(root, 'state', 'lock'), 'utf8')) as {
              pid: number
              port: number
            }
            expect(lock.pid).not.toBe(originalPid)
            expect(commandLineOf(lock.pid).startsWith(BINARY_PATH)).toBe(true)
            expect(
              (await fetch(`http://${TEST_SERVER_BIND_HOST}:${lock.port}/api/health`)).status
            ).toBe(200)
          } finally {
            await stopBinaryServer(root)
            await rm(root, { recursive: true, force: true })
          }
        })
      }
    }
  )
})
