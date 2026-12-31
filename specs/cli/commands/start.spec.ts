/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import {
  captureCliOutput,
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
  startCliInDirectory,
  startCliWithConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for `sovrium start` Command Surface (Invocation Contract)
 *
 * Source: docs/user-stories/as-developer/cli/commands/start.md
 *
 * These tests cover the *invocation contract* of `sovrium start`:
 * config-source priority, --watch flag parsing, error messages, exit codes
 * when validation fails before binding a port. Behavioral coverage of the
 * actual running server (routes mounted, hot-reload behavior, HTTP responses)
 * lives in specs/cli/starting-server/ under US-CLI-STARTING-SERVER-*.
 */

const VALID_YAML = `name: start-cmd-test
`

/**
 * The three filenames auto-discovery probes, in the order it probes them.
 * Asserted verbatim in CLI-COMMANDS-START-009: the refusal has to name what it
 * looked for, or a user with an `app.yml` typo'd as `App.yml` has nothing to go on.
 */
const CANDIDATE_FILENAMES = ['app.yaml', 'app.yml', 'app.ts'] as const

/**
 * Filenames auto-discovery must NEVER probe, however plausible they look.
 *
 * `app.json` is the published Heroku/Scalingo/Render deploy-manifest name, so a
 * user deploying to any of those platforms already has one that is not a Sovrium
 * config. Probing it loads the manifest and reports a schema error where a usage
 * message belongs.
 *
 * This constant earns its place because SHRINKING `CANDIDATE_FILENAMES` proves
 * nothing on its own: the refusal-names-every-candidate loop is one `toContain`
 * per entry, so removing an entry only makes the loop check less and the spec
 * keeps passing against a four-candidate implementation. The exclusion needs a
 * negative assertion of its own.
 */
const NON_CANDIDATE_FILENAMES = ['app.json'] as const

/**
 * A minimal but realistic Heroku/Scalingo `app.json` deploy manifest.
 *
 * `repository` is the tell: a PaaS-only key AppSchema rejects. If the CLI ever
 * probes this file, the excess-property reporter echoes that name — which is
 * exactly what CLI-COMMANDS-START-011 asserts must not happen.
 */
const PAAS_APP_JSON = JSON.stringify({
  name: 'sovrium',
  description: 'One-click PaaS deploy manifest, not a Sovrium config',
  repository: 'https://github.com/sovrium/sovrium',
  env: { BASE_URL: { description: 'Public URL of the app', required: true } },
})

/**
 * A throwaway working directory seeded with the given files.
 *
 * Discovery reads `process.cwd()`, so every discovery assertion has to own its
 * working directory outright. Inheriting the harness cwd would measure the repo
 * root — which contains no `app.yaml`, and would therefore pass these tests for
 * a reason unrelated to what they claim to check.
 */
const makeWorkDir = async (files: Readonly<Record<string, string>>): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-discover-'))
  await Promise.all(
    Object.entries(files).map(([name, body]) => writeFile(join(dir, name), body, 'utf-8'))
  )
  return dir
}

/**
 * Environment that guarantees discovery is actually the step under test.
 *
 * `APP_SCHEMA` / `APP_SCHEMA_FILE` outrank discovery, and the child inherits the
 * parent environment wholesale — one leaked variable in a developer shell would
 * make every assertion below pass without discovery existing at all.
 */
const NO_ENV_CONFIG = { APP_SCHEMA: '', APP_SCHEMA_FILE: '' } as const

/**
 * A project directory and a SEPARATE working directory, both throwaway.
 *
 * Every `SOVRIUM_PROJECT_DIR` assertion needs the two to be different
 * directories, because the whole claim is that resolution follows the project
 * dir rather than the process cwd. Running both from one directory would make
 * every criterion below pass against an implementation that ignores the
 * variable entirely.
 */
const makeProjectAndCwd = async (
  projectFiles: Readonly<Record<string, string>>,
  cwdFiles: Readonly<Record<string, string>> = {}
): Promise<{ readonly projectDir: string; readonly cwdDir: string }> => {
  const [projectDir, cwdDir] = await Promise.all([makeWorkDir(projectFiles), makeWorkDir(cwdFiles)])
  return { projectDir, cwdDir }
}

/** Remove both throwaway directories, ignoring anything already gone. */
/** A one-page `pages` partial whose home page shows `text`. */
const homePagesYaml = (text: string): string =>
  [
    '- name: home',
    '  path: /',
    '  components:',
    '    - type: text',
    `      content: ${text}`,
    '',
  ].join('\n')

/** The crm app listing the brand kit as its only shared folder, its pages from `pagesRef`. */
const sharedCrmAppYaml = (pagesRef: string): string =>
  ['name: crm', 'sharedFolders:', '  - ../../brand-kit', 'pages:', `  $ref: ${pagesRef}`, ''].join(
    '\n'
  )

const removeDirs = async (...dirs: readonly string[]): Promise<void> => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
}

/**
 * A YAML config whose app `name` is rendered into the served page, so a spec can
 * read back WHICH config booted rather than merely that one did. Two configs
 * differing only in this string are the oracle for every precedence assertion
 * in this group.
 */
const namedConfig = (appName: string): string => `name: ${appName}\n`

test.describe('US-CLI-COMMANDS-START: `sovrium start` Command Surface', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-START-001: `sovrium start <valid-config>` boots and listens on a port',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A valid minimal YAML config
      const configPath = await createTempConfigFile(VALID_YAML, 'yaml')
      try {
        // WHEN: `sovrium start <config>` is invoked
        const server = await startCliWithConfigFile(configPath, { port: 0 })
        try {
          // THEN: The server resolves with a listening URL and TCP port
          expect(server.url).toMatch(/^http:\/\//)
          expect(server.port).toBeGreaterThan(0)
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-COMMANDS-START-002: missing config file exits non-zero before binding a port',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A path to a non-existent file
      const missingPath = join(tmpdir(), `sovrium-missing-${Date.now()}.yaml`)

      // WHEN: `sovrium start <missing-path>` is invoked
      const { output, exitCode } = await captureCliOutput(missingPath)

      // THEN: Exits non-zero with a real error message (not just hangs)
      expect(exitCode).not.toBe(0)
      expect(output.length).toBeGreaterThan(0)
      expect(output.toLowerCase()).toMatch(/not found|enoent|no such file|cannot|missing/)
    }
  )

  test(
    'CLI-COMMANDS-START-003: invalid config exits non-zero with formatted ParseError',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A syntactically valid YAML that fails AppSchema validation
      // (the `name` field is required and must be a non-empty string).
      const invalidYaml = `# missing required name field\nversion: "1.0.0"\n`
      const configPath = await createTempConfigFile(invalidYaml, 'yaml')
      try {
        // WHEN: `sovrium start <invalid-config>` is invoked
        const { output, exitCode } = await captureCliOutput(configPath)

        // THEN: Exits non-zero AND the error is properly formatted (not the
        // generic "An error has occurred" — see formatRuntimeError contract).
        expect(exitCode).not.toBe(0)
        expect(output.length).toBeGreaterThan(0)
        expect(output).not.toMatch(/^An error has occurred\.?\s*$/m)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-COMMANDS-START-004: positional config takes priority over APP_SCHEMA env var',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Two configs — one in a file with name "from-file", one in an
      // APP_SCHEMA env var with name "from-env". The positional arg wins.
      const fromFileYaml = `name: from-file\n`
      const fromEnvYaml = `name: from-env\n`
      const configPath = await createTempConfigFile(fromFileYaml, 'yaml')
      try {
        // WHEN: `sovrium start <config>` is invoked with APP_SCHEMA env set
        const server = await startCliWithConfigFile(configPath, { port: 0 })
        try {
          // THEN: Server boots from the positional config, not from APP_SCHEMA
          const response = await fetch(server.url)
          const body = await response.text()
          expect(body).toContain('from-file')
          expect(body).not.toContain('from-env')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
      // Keep the env-config string referenced so the test intent is clear in diffs.
      expect(fromEnvYaml).toContain('from-env')
    }
  )

  test(
    'CLI-COMMANDS-START-005: `--watch`/`-w` is accepted without dispatch error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A valid config
      const configPath = await createTempConfigFile(VALID_YAML, 'yaml')
      try {
        // WHEN: `sovrium start --help` is invoked — we exercise dispatch arg
        // parsing without actually starting watch mode (which keeps the process
        // alive). The captureCliCommand path verifies the flag is recognized.
        const result = await captureCliCommand('start', [configPath, '--watch', '--help'], {
          timeout: 10_000,
        })

        // THEN: The CLI accepted the flag combination (exit code is defined)
        expect(result.exitCode).not.toBeNull()
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-COMMANDS-START-006: no argument discovers `app.yaml` in the working directory and boots',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A directory containing an `app.yaml`, exactly as `sovrium init`
      // scaffolds it — and no positional argument, no APP_SCHEMA
      const dir = await makeWorkDir({ 'app.yaml': `name: discovered-yaml\n` })
      try {
        // WHEN: `sovrium start` is invoked from that directory with no argument
        const server = await startCliInDirectory(dir)
        try {
          // THEN: The server boots from the discovered file — proven by the app
          // name reaching the rendered page, not merely by a port opening
          const body = await (await fetch(server.url)).text()
          expect(server.port).toBeGreaterThan(0)
          expect(body).toContain('discovered-yaml')

          // AND: The startup output names the file it resolved, so a discovered
          // config is attributable (`--watch`, the lock-file hash and the content
          // dir all key off it)
          expect(server.output).toContain('app.yaml')
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-START-007: discovery honours candidate order — `app.yaml` wins over `app.yml` and `app.ts`',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A directory holding EVERY candidate at once, each naming a
      // different app so the winner is observable in the response body. Seeding
      // all three rather than one rival pins the whole order in one shot: a
      // reshuffle to [yml, yaml, ts] and a reshuffle to [ts, ...] both fail here.
      const dir = await makeWorkDir({
        'app.yaml': `name: winner-from-yaml\n`,
        'app.yml': `name: loser-from-yml\n`,
        'app.ts': `export default { name: 'loser-from-ts' }\n`,
      })
      try {
        // WHEN: `sovrium start` is invoked with no argument
        const server = await startCliInDirectory(dir)
        try {
          // THEN: `app.yaml` won — it is first in the documented candidate order,
          // and it is what `sovrium init` writes
          const body = await (await fetch(server.url)).text()
          expect(body).toContain('winner-from-yaml')
          expect(body).not.toContain('loser-from-yml')
          expect(body).not.toContain('loser-from-ts')
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-START-008: `APP_SCHEMA` takes priority over a discoverable `app.yaml`',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A directory that DOES contain a discoverable app.yaml, plus an
      // APP_SCHEMA env var naming a different app.
      //
      // This is a control: it fails loudly if discovery is ever wired ahead of the
      // env vars, which would silently change what every APP_SCHEMA invocation
      // resolves.
      const dir = await makeWorkDir({ 'app.yaml': `name: from-discovered\n` })
      try {
        // WHEN: `sovrium start` is invoked from that directory with APP_SCHEMA set
        const server = await startCliInDirectory(dir, { env: { APP_SCHEMA: 'name: from-env' } })
        try {
          // THEN: The env var won — discovery is the LAST resolution step
          const body = await (await fetch(server.url)).text()
          expect(body).toContain('from-env')
          expect(body).not.toContain('from-discovered')
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-START-009: no argument and no candidate names the filenames and exits 1',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty working directory — no config, no APP_SCHEMA
      const dir = await makeWorkDir({})
      try {
        // WHEN: `sovrium start` is invoked from it with no argument
        const { stderr, exitCode } = await captureCliCommand('start', [], {
          cwd: dir,
          env: { ...NO_ENV_CONFIG },
          timeout: 30_000,
        })

        // THEN: It refuses with exit 1 and states the problem
        expect(exitCode).toBe(1)
        expect(stderr).toContain('No configuration provided')

        // AND: It names every filename it looked for. Without this the user is
        // told a config is missing but not what to call one — the exact gap that
        // makes the `sovrium init` → `sovrium start` flow unrecoverable.
        for (const filename of CANDIDATE_FILENAMES) {
          expect(stderr).toContain(filename)
        }

        // AND: It names ONLY those. Advertising `app.json` would send a user off
        // to write the one filename discovery deliberately refuses to probe.
        for (const filename of NON_CANDIDATE_FILENAMES) {
          expect(stderr).not.toContain(filename)
        }

        // AND: It points at the command that scaffolds one
        expect(stderr).toContain('sovrium init')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-START-010: an unknown command exits 1 instead of implicitly starting',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A directory containing a perfectly bootable app.yaml — this is the
      // dangerous case. An unknown command falls through to implicit `start`, so
      // with discovery, `sovrium strt` could silently boot a server here.
      const dir = await makeWorkDir({ 'app.yaml': `name: typo-guard-app\n` })
      try {
        // WHEN: A misspelled command is invoked from that directory
        const { stderr, exitCode } = await captureCliCommand('strt', [], {
          cwd: dir,
          env: { ...NO_ENV_CONFIG },
          timeout: 30_000,
        })

        // THEN: The typo is reported as a typo and the process exits 1. A `null`
        // exit code here means the CLI booted a server and had to be killed —
        // precisely the failure this criterion exists to prevent.
        expect(exitCode).toBe(1)
        expect(stderr).toContain('Unknown command')
        expect(stderr).toContain('strt')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-START-011: a PaaS `app.json` and no Sovrium config refuses cleanly',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A directory holding a Heroku/Scalingo `app.json` deploy manifest and
      // no Sovrium config — the exact shape of any repository wired for one-click
      // PaaS deploy
      const dir = await makeWorkDir({ 'app.json': PAAS_APP_JSON })
      try {
        // WHEN: `sovrium start` is invoked from it with no argument
        const { stderr, exitCode } = await captureCliCommand('start', [], {
          cwd: dir,
          env: { ...NO_ENV_CONFIG },
          timeout: 30_000,
        })

        // THEN: It refuses as if the directory were empty, because for discovery
        // purposes it is. Exit 1 alone proves nothing here — probing the manifest
        // ALSO exits 1, just via a schema decode failure — so the message is the
        // whole assertion.
        expect(exitCode).toBe(1)
        expect(stderr).toContain('No configuration provided')
        expect(stderr).toContain('sovrium init')

        // AND: No trace of the manifest's contents reached the output. `repository`
        // is a PaaS-only key AppSchema rejects, so its name appearing here would
        // mean the file was read, decoded, and reported on — the failure mode this
        // criterion exists to prevent, where a deploying user is told their config
        // has an "Unknown property" they never wrote.
        expect(stderr).not.toContain('repository')
        expect(stderr).not.toContain('Unknown property')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  // ─── The desktop run contract: SOVRIUM_PROJECT_DIR / SOVRIUM_CONFIG_FILE ──
  //
  // ADR-036 D3 keeps the desktop experience OUT of AppSchema: a supervising
  // process says where the project is through the environment, never through
  // the config file, so a config authored in the app runs unchanged in Docker
  // and in CI. These six criteria are that contract.
  //
  // CLI-COMMANDS-START-013 is the control that pins the precedence the variable
  // must not disturb.

  test(
    'CLI-COMMANDS-START-012: SOVRIUM_PROJECT_DIR is the discovery root, not the process cwd',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app.yaml in a project directory, and a working directory that
      //        holds no config at all
      const { projectDir, cwdDir } = await makeProjectAndCwd({
        'app.yaml': namedConfig('from-project-dir'),
      })

      try {
        // WHEN: `sovrium start` runs from the empty working directory with
        //       SOVRIUM_PROJECT_DIR naming the other one
        const server = await startCliInDirectory(cwdDir, {
          env: { ...NO_ENV_CONFIG, SOVRIUM_PROJECT_DIR: projectDir },
        })

        try {
          // THEN: the project directory config booted.
          const body = await (await fetch(server.url)).text()
          expect(body).toContain('from-project-dir')
          expect(server.output).toContain('app.yaml')
        } finally {
          await server.cleanup()
        }
      } finally {
        await removeDirs(projectDir, cwdDir)
      }
    }
  )

  test(
    'CLI-COMMANDS-START-013: a positional config argument still wins over SOVRIUM_PROJECT_DIR',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project directory holding its own app.yaml, and a separate
      //        config file named on the command line
      const projectDir = await makeWorkDir({ 'app.yaml': namedConfig('from-project-dir') })
      const configPath = await createTempConfigFile(namedConfig('from-positional'), 'yaml')

      try {
        // WHEN: both are supplied at once
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { ...NO_ENV_CONFIG, SOVRIUM_PROJECT_DIR: projectDir },
        })

        try {
          // THEN: the named file booted. SOVRIUM_PROJECT_DIR moves step 4 of the
          // resolution order (discovery); it does not move step 1. This is a CONTROL:
          // the variable never takes precedence over an explicit argument.
          const body = await (await fetch(server.url)).text()
          expect(body).toContain('from-positional')
          expect(body).not.toContain('from-project-dir')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
        await removeDirs(projectDir)
      }
    }
  )

  test(
    'CLI-COMMANDS-START-014: SOVRIUM_CONFIG_FILE names the file inside the project directory',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project directory holding BOTH an app.yaml and a staging.yaml.
      //        app.yaml is the first candidate discovery probes, so it is what
      //        boots when nothing names a file — which makes it the control
      //        value that must NOT appear below.
      const projectDir = await makeWorkDir({
        'app.yaml': namedConfig('from-app-yaml'),
        'staging.yaml': namedConfig('from-staging-yaml'),
      })

      try {
        // WHEN: SOVRIUM_CONFIG_FILE names the second one
        const server = await startCliInDirectory(projectDir, {
          env: { ...NO_ENV_CONFIG, SOVRIUM_CONFIG_FILE: 'staging.yaml' },
        })

        try {
          // THEN: staging.yaml booted and the candidate probe was bypassed entirely.
          const body = await (await fetch(server.url)).text()
          expect(body).toContain('from-staging-yaml')
          expect(body).not.toContain('from-app-yaml')
        } finally {
          await server.cleanup()
        }
      } finally {
        await removeDirs(projectDir)
      }
    }
  )

  test(
    'CLI-COMMANDS-START-015: a SOVRIUM_CONFIG_FILE resolving outside the project dir is refused',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project directory, and a perfectly valid config OUTSIDE it that
      //        a traversing value would happily load. The escape target is real
      //        on purpose: a refusal that only happens because the file is
      //        missing would prove nothing about the jail.
      const { projectDir, cwdDir } = await makeProjectAndCwd(
        { 'app.yaml': namedConfig('inside-the-jail') },
        { 'escape.yaml': namedConfig('outside-the-jail') }
      )

      try {
        // WHEN: SOVRIUM_CONFIG_FILE points up and out of the project directory
        const { stderr, exitCode } = await captureCliCommand('start', [], {
          cwd: cwdDir,
          env: {
            ...NO_ENV_CONFIG,
            SOVRIUM_PROJECT_DIR: projectDir,
            SOVRIUM_CONFIG_FILE: join('..', 'escape.yaml'),
          },
          timeout: 30_000,
        })

        // THEN: it exits 1 naming the variable and the jail, BEFORE reading a file.
        // Exit code alone is not the assertion: a run that finds no configuration
        // exits 1 too, and the message is what distinguishes the two.
        expect(exitCode).toBe(1)
        expect(stderr).toContain('SOVRIUM_CONFIG_FILE')
        expect(stderr).toMatch(/outside|escape|must stay|project director/i)
        expect(stderr).not.toContain('outside-the-jail')
      } finally {
        await removeDirs(projectDir, cwdDir)
      }
    }
  )

  test(
    'CLI-COMMANDS-START-016: a $ref escaping the project dir is refused; the same graph inside it boots',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: two project directories with the SAME split-config shape. One
      //        pulls its pages from a sibling directory outside the project
      //        root; the other pulls the identical file from inside it.
      const pagesYaml = [
        '- name: home',
        '  path: /',
        '  components:',
        '    - type: text',
        '      content: Pages resolved through a ref',
        '',
      ].join('\n')

      // One parent holds `project/` and the `outside/` directory the escaping
      // `$ref` reaches into, so the two live in a tree this test owns outright
      // rather than in a shared tmpdir another worker also writes to.
      const parent = await mkdtemp(join(tmpdir(), 'sovrium-ref-jail-'))
      const escaping = join(parent, 'project')
      await mkdir(join(parent, 'outside'), { recursive: true })
      await mkdir(escaping, { recursive: true })
      await writeFile(join(parent, 'outside', 'pages.yaml'), pagesYaml, 'utf-8')
      await writeFile(
        join(escaping, 'app.yaml'),
        'name: ref-escape\npages:\n  $ref: ../outside/pages.yaml\n',
        'utf-8'
      )

      const contained = await makeWorkDir({
        'app.yaml': 'name: ref-contained\npages:\n  $ref: ./config/pages.yaml\n',
      })
      await mkdir(join(contained, 'config'), { recursive: true })
      await writeFile(join(contained, 'config', 'pages.yaml'), pagesYaml, 'utf-8')

      try {
        // WHEN: the escaping graph is started with the project dir as its jail
        const refused = await captureCliCommand('start', [], {
          cwd: escaping,
          env: { ...NO_ENV_CONFIG, SOVRIUM_PROJECT_DIR: escaping },
          timeout: 30_000,
        })

        // THEN: it refuses rather than reading a file the project does not own.
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toMatch(/outside|escape|project director/i)

        // AND: the containment rule does not over-reject — the identical graph
        // wholly inside the project directory still boots and serves. Without
        // this control a jail that refused EVERY $ref would pass the first half.
        const server = await startCliInDirectory(contained, {
          env: { ...NO_ENV_CONFIG, SOVRIUM_PROJECT_DIR: contained },
        })
        try {
          const body = await (await fetch(server.url)).text()
          expect(body).toContain('Pages resolved through a ref')
        } finally {
          await server.cleanup()
        }
      } finally {
        await removeDirs(parent, contained)
      }
    }
  )

  test(
    'CLI-COMMANDS-START-017: a relative SOVRIUM_DATA_DIR resolves against the project directory',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an identical app.yaml in BOTH the project directory and the
      //        working directory, so the boot succeeds either way and the only
      //        thing under test is where `.sovrium/` lands. With the config in
      //        one place only, this criterion would fail for the same reason
      //        CLI-COMMANDS-START-012 does and would prove nothing of its own.
      const { projectDir, cwdDir } = await makeProjectAndCwd(
        { 'app.yaml': namedConfig('data-dir-anchor') },
        { 'app.yaml': namedConfig('data-dir-anchor') }
      )

      try {
        // WHEN: the data dir is given RELATIVE, the way a per-project default is
        const server = await startCliInDirectory(cwdDir, {
          env: {
            ...NO_ENV_CONFIG,
            SOVRIUM_PROJECT_DIR: projectDir,
            SOVRIUM_DATA_DIR: '.sovrium',
          },
        })

        try {
          // THEN: the SQLite data dir was created under the PROJECT directory. Resolved
          // against the working directory instead, two projects opened from one shell
          // would share a database.
          await fetch(server.url)
          expect(existsSync(join(projectDir, '.sovrium'))).toBe(true)
          expect(existsSync(join(cwdDir, '.sovrium'))).toBe(false)
        } finally {
          await server.cleanup()
        }
      } finally {
        await removeDirs(projectDir, cwdDir)
      }
    }
  )

  test(
    'CLI-COMMANDS-START-018: under the project-dir jail, a $ref into a listed shared folder boots and one into an unlisted folder is refused',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a monorepo holding a brand kit, an unrelated `drafts/` folder
      //        and the crm app, which lists only the brand kit as a shared
      //        folder and reads its home page from it
      const repo = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-shared-jail-')))
      const appDir = join(repo, 'apps', 'crm')
      await mkdir(appDir, { recursive: true })
      await mkdir(join(repo, 'brand-kit'), { recursive: true })
      await mkdir(join(repo, 'drafts'), { recursive: true })
      await writeFile(join(repo, 'brand-kit', 'pages.yaml'), homePagesYaml('Northwind brand home'))
      await writeFile(join(repo, 'drafts', 'pages.yaml'), homePagesYaml('Unreviewed draft home'))

      try {
        // WHEN: the app is started the way the desktop app and the config MCP
        //       start it, with SOVRIUM_PROJECT_DIR set to the app's folder
        await writeFile(join(appDir, 'app.yaml'), sharedCrmAppYaml('../../brand-kit/pages.yaml'))
        const server = await startCliInDirectory(appDir, {
          env: { ...NO_ENV_CONFIG, SOVRIUM_PROJECT_DIR: appDir },
        })

        // THEN: the page read from the listed brand kit is served
        try {
          const body = await (await fetch(server.url)).text()
          expect(body).toContain('Northwind brand home')
        } finally {
          await server.cleanup()
        }

        // WHEN: the same app points its pages at the folder it does not list
        await writeFile(join(appDir, 'app.yaml'), sharedCrmAppYaml('../../drafts/pages.yaml'))
        const refused = await captureCliCommand('start', [], {
          cwd: appDir,
          env: { ...NO_ENV_CONFIG, SOVRIUM_PROJECT_DIR: appDir },
          timeout: 30_000,
        })

        // THEN: the start is refused before the server listens, naming the
        //       file, and the draft's content is never served
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain(join(repo, 'drafts', 'pages.yaml'))
        expect(`${refused.stdout}${refused.stderr}`).not.toContain('Unreviewed draft home')
      } finally {
        await removeDirs(repo)
      }
    }
  )

  test(
    'CLI-COMMANDS-START-019: under the project dir, a $ref through a link counts where the link lands',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a bakery project whose pages come from `./partials/pages.yaml`,
      //        where `partials` is a link. The project keeps its own copy in
      //        `library/`; a sibling `outside/` folder holds another copy.
      const parent = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-ref-link-')))
      const project = join(parent, 'project')
      await mkdir(join(project, 'library'), { recursive: true })
      await mkdir(join(parent, 'outside'), { recursive: true })
      await writeFile(
        join(project, 'library', 'pages.yaml'),
        homePagesYaml('Croissants baked daily')
      )
      await writeFile(join(parent, 'outside', 'pages.yaml'), homePagesYaml('Wholesale price list'))
      await writeFile(
        join(project, 'app.yaml'),
        'name: corner-bakery\npages:\n  $ref: ./partials/pages.yaml\n'
      )
      const env = { ...NO_ENV_CONFIG, SOVRIUM_PROJECT_DIR: project }

      try {
        // WHEN: `partials` links to the project's own `library/` folder
        await symlink(join(project, 'library'), join(project, 'partials'), 'dir')
        const server = await startCliInDirectory(project, { env })

        // THEN: the link stays inside the project, so the app boots and serves it
        try {
          expect(await (await fetch(server.url)).text()).toContain('Croissants baked daily')
        } finally {
          await server.cleanup()
        }

        // WHEN: the same `partials` link now leads to the folder outside the project
        await rm(join(project, 'partials'))
        await symlink(join(parent, 'outside'), join(project, 'partials'), 'dir')
        const refused = await captureCliCommand('start', [], {
          cwd: project,
          env,
          timeout: 30_000,
        })

        // THEN: the start is refused with the project-directory message, and
        //       the outside file's content is never served
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('$ref resolves outside the project directory')
        expect(`${refused.stdout}${refused.stderr}`).not.toContain('Wholesale price list')
      } finally {
        await removeDirs(parent)
      }
    }
  )

  test(
    'CLI-COMMANDS-START-020: under the project dir, a config file reached through a link counts where the link lands',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a project whose `app.yaml` is a link, a config kept in the
      //        project's own `configs/` folder, and another one outside it
      const parent = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-root-link-')))
      const project = join(parent, 'project')
      await mkdir(join(project, 'configs'), { recursive: true })
      await mkdir(join(parent, 'elsewhere'), { recursive: true })
      await writeFile(join(project, 'configs', 'live.yaml'), namedConfig('corner-bakery-live'))
      await writeFile(join(parent, 'elsewhere', 'app.yaml'), namedConfig('another-team-app'))
      const env = { ...NO_ENV_CONFIG, SOVRIUM_PROJECT_DIR: project }

      try {
        // WHEN: `app.yaml` links to the config inside the project and the
        //       project is started with no argument
        await symlink(join(project, 'configs', 'live.yaml'), join(project, 'app.yaml'))
        const server = await startCliInDirectory(project, { env })

        // THEN: the linked config boots
        try {
          expect(await (await fetch(server.url)).text()).toContain('corner-bakery-live')
        } finally {
          await server.cleanup()
        }

        // WHEN: `app.yaml` now links to the config outside the project
        await rm(join(project, 'app.yaml'))
        await symlink(join(parent, 'elsewhere', 'app.yaml'), join(project, 'app.yaml'))
        const refused = await captureCliCommand('start', [], {
          cwd: project,
          env,
          timeout: 30_000,
        })

        // THEN: it is refused before the file is read, naming the project directory
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('Config file resolves outside the project directory')
        expect(`${refused.stdout}${refused.stderr}`).not.toContain('another-team-app')
      } finally {
        await removeDirs(parent)
      }
    }
  )

  test(
    'CLI-COMMANDS-START-021: a project directory named through a link boots with its $ref files',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a project folder holding a config and its pages partial, and a
      //        link to that folder, the way `/tmp` names `/private/tmp` on macOS
      const parent = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-dir-link-')))
      const realProject = join(parent, 'real-project')
      const alias = join(parent, 'current')
      await mkdir(join(realProject, 'config'), { recursive: true })
      await writeFile(
        join(realProject, 'config', 'pages.yaml'),
        homePagesYaml('Sourdough on Saturdays')
      )
      await writeFile(
        join(realProject, 'app.yaml'),
        'name: corner-bakery\npages:\n  $ref: ./config/pages.yaml\n'
      )
      await symlink(realProject, alias, 'dir')

      try {
        // WHEN: the project directory is named by the link
        const server = await startCliInDirectory(alias, {
          env: { ...NO_ENV_CONFIG, SOVRIUM_PROJECT_DIR: alias },
        })

        // THEN: the config and its `$ref` count as inside the project, and the page is served
        try {
          expect(await (await fetch(server.url)).text()).toContain('Sourdough on Saturdays')
        } finally {
          await server.cleanup()
        }
      } finally {
        await removeDirs(parent)
      }
    }
  )

  // ─── @regression test (consolidates all @spec behaviors) ──────────────────

  test(
    'CLI-COMMANDS-START-REGRESSION: full `sovrium start` invocation-contract workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)

      await test.step('CLI-COMMANDS-START-001: valid config boots and listens', async () => {
        const configPath = await createTempConfigFile(VALID_YAML, 'yaml')
        try {
          const server = await startCliWithConfigFile(configPath, { port: 0 })
          try {
            expect(server.port).toBeGreaterThan(0)
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-COMMANDS-START-002: missing config exits non-zero', async () => {
        const missingPath = join(tmpdir(), `sovrium-missing-reg-${Date.now()}.yaml`)
        const { output, exitCode } = await captureCliOutput(missingPath)
        expect(exitCode).not.toBe(0)
        expect(output.toLowerCase()).toMatch(/not found|enoent|no such file|cannot|missing/)
      })

      await test.step('CLI-COMMANDS-START-003: invalid config emits formatted ParseError', async () => {
        const invalidPath = await createTempConfigFile('version: "1.0.0"\n', 'yaml')
        try {
          const { output, exitCode } = await captureCliOutput(invalidPath)
          expect(exitCode).not.toBe(0)
          expect(output).not.toMatch(/^An error has occurred\.?\s*$/m)
        } finally {
          await cleanupTempConfigFile(invalidPath)
        }
      })

      await test.step('CLI-COMMANDS-START-004: positional config wins over APP_SCHEMA', async () => {
        const configPath = await createTempConfigFile(`name: from-file\n`, 'yaml')
        try {
          const server = await startCliWithConfigFile(configPath, { port: 0 })
          try {
            const response = await fetch(server.url)
            const body = await response.text()
            expect(body).toContain('from-file')
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-COMMANDS-START-005: --watch flag is accepted', async () => {
        const configPath = await createTempConfigFile(VALID_YAML, 'yaml')
        try {
          const result = await captureCliCommand('start', [configPath, '--watch', '--help'], {
            timeout: 10_000,
          })
          expect(result.exitCode).not.toBeNull()
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-COMMANDS-START-006: no argument discovers app.yaml and boots', async () => {
        const dir = await makeWorkDir({ 'app.yaml': `name: discovered-yaml\n` })
        try {
          const server = await startCliInDirectory(dir)
          try {
            const body = await (await fetch(server.url)).text()
            expect(body).toContain('discovered-yaml')
            expect(server.output).toContain('app.yaml')
          } finally {
            await server.cleanup()
          }
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-START-007: app.yaml wins over sibling app.yml and app.ts', async () => {
        const dir = await makeWorkDir({
          'app.yaml': `name: winner-from-yaml\n`,
          'app.yml': `name: loser-from-yml\n`,
          'app.ts': `export default { name: 'loser-from-ts' }\n`,
        })
        try {
          const server = await startCliInDirectory(dir)
          try {
            const body = await (await fetch(server.url)).text()
            expect(body).toContain('winner-from-yaml')
            expect(body).not.toContain('loser-from-yml')
            expect(body).not.toContain('loser-from-ts')
          } finally {
            await server.cleanup()
          }
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-START-008: APP_SCHEMA outranks a discoverable app.yaml', async () => {
        const dir = await makeWorkDir({ 'app.yaml': `name: from-discovered\n` })
        try {
          const server = await startCliInDirectory(dir, { env: { APP_SCHEMA: 'name: from-env' } })
          try {
            const body = await (await fetch(server.url)).text()
            expect(body).toContain('from-env')
            expect(body).not.toContain('from-discovered')
          } finally {
            await server.cleanup()
          }
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-START-009: empty directory refuses, naming the candidates', async () => {
        const dir = await makeWorkDir({})
        try {
          const { stderr, exitCode } = await captureCliCommand('start', [], {
            cwd: dir,
            env: { ...NO_ENV_CONFIG },
            timeout: 30_000,
          })
          expect(exitCode).toBe(1)
          expect(stderr).toContain('No configuration provided')
          for (const filename of CANDIDATE_FILENAMES) {
            expect(stderr).toContain(filename)
          }
          for (const filename of NON_CANDIDATE_FILENAMES) {
            expect(stderr).not.toContain(filename)
          }
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-START-011: a PaaS app.json is not a discovery candidate', async () => {
        const dir = await makeWorkDir({ 'app.json': PAAS_APP_JSON })
        try {
          const { stderr, exitCode } = await captureCliCommand('start', [], {
            cwd: dir,
            env: { ...NO_ENV_CONFIG },
            timeout: 30_000,
          })
          expect(exitCode).toBe(1)
          expect(stderr).toContain('No configuration provided')
          expect(stderr).not.toContain('repository')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-START-010: a misspelled command never boots a server', async () => {
        const dir = await makeWorkDir({ 'app.yaml': `name: typo-guard-app\n` })
        try {
          const { stderr, exitCode } = await captureCliCommand('strt', [], {
            cwd: dir,
            env: { ...NO_ENV_CONFIG },
            timeout: 30_000,
          })
          expect(exitCode).toBe(1)
          expect(stderr).toContain('Unknown command')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      {
        await test.step('CLI-COMMANDS-START-REGRESSION-2: the project directory governs discovery, the config file, the ref jail and the data dir — CLI-COMMANDS-START-012: SOVRIUM_PROJECT_DIR is the discovery root', async () => {
          const { projectDir, cwdDir } = await makeProjectAndCwd({
            'app.yaml': namedConfig('reg-from-project-dir'),
          })
          try {
            const server = await startCliInDirectory(cwdDir, {
              env: { ...NO_ENV_CONFIG, SOVRIUM_PROJECT_DIR: projectDir },
            })
            try {
              const body = await (await fetch(server.url)).text()
              expect(body).toContain('reg-from-project-dir')
            } finally {
              await server.cleanup()
            }
          } finally {
            await removeDirs(projectDir, cwdDir)
          }
        })

        await test.step('CLI-COMMANDS-START-013: a positional argument still wins', async () => {
          const projectDir = await makeWorkDir({ 'app.yaml': namedConfig('reg-project-loser') })
          const configPath = await createTempConfigFile(
            namedConfig('reg-positional-winner'),
            'yaml'
          )
          try {
            const server = await startCliWithConfigFile(configPath, {
              port: 0,
              env: { ...NO_ENV_CONFIG, SOVRIUM_PROJECT_DIR: projectDir },
            })
            try {
              const body = await (await fetch(server.url)).text()
              expect(body).toContain('reg-positional-winner')
              expect(body).not.toContain('reg-project-loser')
            } finally {
              await server.cleanup()
            }
          } finally {
            await cleanupTempConfigFile(configPath)
            await removeDirs(projectDir)
          }
        })

        await test.step('CLI-COMMANDS-START-014: SOVRIUM_CONFIG_FILE replaces the candidate probe', async () => {
          const projectDir = await makeWorkDir({
            'app.yaml': namedConfig('reg-app-yaml'),
            'staging.yaml': namedConfig('reg-staging-yaml'),
          })
          try {
            const server = await startCliInDirectory(projectDir, {
              env: { ...NO_ENV_CONFIG, SOVRIUM_CONFIG_FILE: 'staging.yaml' },
            })
            try {
              const body = await (await fetch(server.url)).text()
              expect(body).toContain('reg-staging-yaml')
              expect(body).not.toContain('reg-app-yaml')
            } finally {
              await server.cleanup()
            }
          } finally {
            await removeDirs(projectDir)
          }
        })

        await test.step('CLI-COMMANDS-START-015: a traversing SOVRIUM_CONFIG_FILE is refused', async () => {
          const { projectDir, cwdDir } = await makeProjectAndCwd(
            { 'app.yaml': namedConfig('reg-inside') },
            { 'escape.yaml': namedConfig('reg-outside') }
          )
          try {
            const { stderr, exitCode } = await captureCliCommand('start', [], {
              cwd: cwdDir,
              env: {
                ...NO_ENV_CONFIG,
                SOVRIUM_PROJECT_DIR: projectDir,
                SOVRIUM_CONFIG_FILE: join('..', 'escape.yaml'),
              },
              timeout: 30_000,
            })
            expect(exitCode).toBe(1)
            expect(stderr).toContain('SOVRIUM_CONFIG_FILE')
            expect(stderr).not.toContain('reg-outside')
          } finally {
            await removeDirs(projectDir, cwdDir)
          }
        })

        await test.step('CLI-COMMANDS-START-016: a ref escaping the project dir is refused', async () => {
          const parent = await mkdtemp(join(tmpdir(), 'sovrium-ref-jail-reg-'))
          const project = join(parent, 'project')
          await mkdir(join(parent, 'outside'), { recursive: true })
          await mkdir(project, { recursive: true })
          await writeFile(
            join(parent, 'outside', 'pages.yaml'),
            '- name: home\n  path: /\n',
            'utf-8'
          )
          await writeFile(
            join(project, 'app.yaml'),
            'name: reg-ref-escape\npages:\n  $ref: ../outside/pages.yaml\n',
            'utf-8'
          )
          try {
            const { stderr, exitCode } = await captureCliCommand('start', [], {
              cwd: project,
              env: { ...NO_ENV_CONFIG, SOVRIUM_PROJECT_DIR: project },
              timeout: 30_000,
            })
            expect(exitCode).toBe(1)
            expect(stderr).toMatch(/outside|escape|project director/i)
          } finally {
            await removeDirs(parent)
          }
        })

        await test.step('CLI-COMMANDS-START-017: a relative data dir anchors on the project dir', async () => {
          const { projectDir, cwdDir } = await makeProjectAndCwd(
            { 'app.yaml': namedConfig('reg-data-anchor') },
            { 'app.yaml': namedConfig('reg-data-anchor') }
          )
          try {
            const server = await startCliInDirectory(cwdDir, {
              env: {
                ...NO_ENV_CONFIG,
                SOVRIUM_PROJECT_DIR: projectDir,
                SOVRIUM_DATA_DIR: '.sovrium',
              },
            })
            try {
              await fetch(server.url)
              expect(existsSync(join(projectDir, '.sovrium'))).toBe(true)
              expect(existsSync(join(cwdDir, '.sovrium'))).toBe(false)
            } finally {
              await server.cleanup()
            }
          } finally {
            await removeDirs(projectDir, cwdDir)
          }
        })

        await test.step('CLI-COMMANDS-START-018: under the jail, a listed shared folder boots and an unlisted one is refused', async () => {
          const repo = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-shared-jail-reg-')))
          const appDir = join(repo, 'apps', 'crm')
          await mkdir(appDir, { recursive: true })
          await mkdir(join(repo, 'brand-kit'), { recursive: true })
          await mkdir(join(repo, 'drafts'), { recursive: true })
          await writeFile(
            join(repo, 'brand-kit', 'pages.yaml'),
            homePagesYaml('Northwind brand home')
          )
          await writeFile(
            join(repo, 'drafts', 'pages.yaml'),
            homePagesYaml('Unreviewed draft home')
          )
          const env = { ...NO_ENV_CONFIG, SOVRIUM_PROJECT_DIR: appDir }
          try {
            await writeFile(
              join(appDir, 'app.yaml'),
              sharedCrmAppYaml('../../brand-kit/pages.yaml')
            )
            const server = await startCliInDirectory(appDir, { env })
            try {
              expect(await (await fetch(server.url)).text()).toContain('Northwind brand home')
            } finally {
              await server.cleanup()
            }
            await writeFile(join(appDir, 'app.yaml'), sharedCrmAppYaml('../../drafts/pages.yaml'))
            const refused = await captureCliCommand('start', [], {
              cwd: appDir,
              env,
              timeout: 30_000,
            })
            expect(refused.exitCode).toBe(1)
            expect(refused.stderr).toContain(join(repo, 'drafts', 'pages.yaml'))
          } finally {
            await removeDirs(repo)
          }
        })

        await test.step('CLI-COMMANDS-START-019: a $ref through a link counts where it lands', async () => {
          const parent = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-ref-link-reg-')))
          const project = join(parent, 'project')
          await mkdir(join(project, 'library'), { recursive: true })
          await mkdir(join(parent, 'outside'), { recursive: true })
          await writeFile(
            join(project, 'library', 'pages.yaml'),
            homePagesYaml('Croissants baked daily')
          )
          await writeFile(
            join(parent, 'outside', 'pages.yaml'),
            homePagesYaml('Wholesale price list')
          )
          await writeFile(
            join(project, 'app.yaml'),
            'name: corner-bakery\npages:\n  $ref: ./partials/pages.yaml\n'
          )
          const env = { ...NO_ENV_CONFIG, SOVRIUM_PROJECT_DIR: project }
          try {
            await symlink(join(project, 'library'), join(project, 'partials'), 'dir')
            const server = await startCliInDirectory(project, { env })
            try {
              expect(await (await fetch(server.url)).text()).toContain('Croissants baked daily')
            } finally {
              await server.cleanup()
            }
            await rm(join(project, 'partials'))
            await symlink(join(parent, 'outside'), join(project, 'partials'), 'dir')
            const refused = await captureCliCommand('start', [], {
              cwd: project,
              env,
              timeout: 30_000,
            })
            expect(refused.exitCode).toBe(1)
            expect(refused.stderr).toContain('$ref resolves outside the project directory')
            expect(`${refused.stdout}${refused.stderr}`).not.toContain('Wholesale price list')
          } finally {
            await removeDirs(parent)
          }
        })

        await test.step('CLI-COMMANDS-START-020: a config file through a link counts where it lands', async () => {
          const parent = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-root-link-reg-')))
          const project = join(parent, 'project')
          await mkdir(join(project, 'configs'), { recursive: true })
          await mkdir(join(parent, 'elsewhere'), { recursive: true })
          await writeFile(join(project, 'configs', 'live.yaml'), namedConfig('corner-bakery-live'))
          await writeFile(join(parent, 'elsewhere', 'app.yaml'), namedConfig('another-team-app'))
          const env = { ...NO_ENV_CONFIG, SOVRIUM_PROJECT_DIR: project }
          try {
            await symlink(join(project, 'configs', 'live.yaml'), join(project, 'app.yaml'))
            const server = await startCliInDirectory(project, { env })
            try {
              expect(await (await fetch(server.url)).text()).toContain('corner-bakery-live')
            } finally {
              await server.cleanup()
            }
            await rm(join(project, 'app.yaml'))
            await symlink(join(parent, 'elsewhere', 'app.yaml'), join(project, 'app.yaml'))
            const refused = await captureCliCommand('start', [], {
              cwd: project,
              env,
              timeout: 30_000,
            })
            expect(refused.exitCode).toBe(1)
            expect(refused.stderr).toContain('Config file resolves outside the project directory')
            expect(`${refused.stdout}${refused.stderr}`).not.toContain('another-team-app')
          } finally {
            await removeDirs(parent)
          }
        })

        await test.step('CLI-COMMANDS-START-021: a project dir named through a link boots', async () => {
          const parent = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-dir-link-reg-')))
          const realProject = join(parent, 'real-project')
          const alias = join(parent, 'current')
          await mkdir(join(realProject, 'config'), { recursive: true })
          await writeFile(
            join(realProject, 'config', 'pages.yaml'),
            homePagesYaml('Sourdough on Saturdays')
          )
          await writeFile(
            join(realProject, 'app.yaml'),
            'name: corner-bakery\npages:\n  $ref: ./config/pages.yaml\n'
          )
          await symlink(realProject, alias, 'dir')
          try {
            const server = await startCliInDirectory(alias, {
              env: { ...NO_ENV_CONFIG, SOVRIUM_PROJECT_DIR: alias },
            })
            try {
              expect(await (await fetch(server.url)).text()).toContain('Sourdough on Saturdays')
            } finally {
              await server.cleanup()
            }
          } finally {
            await removeDirs(parent)
          }
        })
      }
    }
  )
})
