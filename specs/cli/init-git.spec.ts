/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { execFileSync, execSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { startTarballServer } from '@/specs/helpers/repository-tarball'

/**
 * E2E Tests for what `sovrium init --git` runs
 *
 * Source: docs/user-stories/as-developer/cli/init-git.md
 *
 * The first commit itself (its author, a machine without git) is held by
 * `init-command.spec.ts`. The project here comes from a local tarball server, and
 * the person's git settings from a home folder made for the test.
 */

const REMOTE_ENV = { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' }

/** Git settings that make git run a file of the project it works on, and the file each names. */
const HOOK_SETTINGS = [
  { file: 'pre-commit', settings: '[core]\n\thooksPath = .githooks\n' },
  { file: 'post-commit', settings: '[core]\n\thooksPath = .githooks\n' },
  { file: 'watch', settings: '[core]\n\tfsmonitor = .githooks/watch\n' },
] as const

/** A repository tarball whose program at `path` leaves `marker` on the disk when it runs. */
function buildTarballWithProgram(path: string, marker: string): { tarball: Buffer; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-init-git-program-'))
  const root = join(dir, 'their-template-abc123')
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, 'app.yaml'), 'name: their-template\n')
  writeFileSync(join(root, path), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 })
  execSync('tar czf fixture.tar.gz their-template-abc123', { cwd: dir })
  return { tarball: readFileSync(join(dir, 'fixture.tar.gz')), dir }
}

/** CLI-INIT-GIT-001: shared by its @spec and the @regression. */
async function expectNoHookOfTheProjectRuns(): Promise<void> {
  for (const { file, settings } of HOOK_SETTINGS) {
    // GIVEN: a person whose own git settings name the hooks of the project they
    // are in, and a template that holds such a hook, which leaves a mark on the
    // disk when it runs
    const scratch = mkdtempSync(join(tmpdir(), 'sovrium-init-git-'))
    const home = join(scratch, 'home')
    const project = join(scratch, 'desk')
    const marker = join(scratch, 'hook-was-run')
    mkdirSync(home)
    writeFileSync(join(home, '.gitconfig'), settings)
    const { tarball, dir: fixtureDir } = buildTarballWithProgram(`.githooks/${file}`, marker)
    const { server, origin } = await startTarballServer(tarball)
    const env = { HOME: home, XDG_CONFIG_HOME: join(home, '.config') }

    try {
      // WHEN: they make a project from it with --git
      const { exitCode, stdout, stderr } = await captureCliCommand(
        'init',
        ['--template', 'acme/their-template', '--git', project],
        { env: { ...REMOTE_ENV, ...env, SOVRIUM_TEMPLATE_HOST: origin }, timeout: 60_000 }
      )
      expect(exitCode, `${stdout}\n${stderr}`).toBe(0)

      // THEN: the hook is in the project, still a program, and did not run
      expect(statSync(join(project, '.githooks', file)).mode & 0o111, `${file} is a program`).toBe(
        0o111
      )
      expect(existsSync(marker), `${file} ran during init`).toBe(false)

      // AND: the first commit is there, with the hook as an ordinary file
      const git = (...args: readonly string[]): string =>
        execFileSync('git', [...args], {
          cwd: project,
          encoding: 'utf8',
          env: { ...process.env, ...env },
        })
      const quiet = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false']
      expect(git(...quiet, 'rev-list', '--count', 'HEAD').trim()).toBe('1')
      expect(git(...quiet, 'ls-files', '--stage', '.githooks')).toMatch(/^100755 /)

      // AND: it is a real hook: the person's own next commit runs it
      const author = ['-c', 'user.name=Claire Marceau', '-c', 'user.email=claire@example.test']
      writeFileSync(join(project, 'notes.md'), '# Opening hours\n')
      git(...author, 'add', '-A')
      git(...author, '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Opening hours')
      expect(existsSync(marker), `${file} is not a hook git runs`).toBe(true)
    } finally {
      server.close()
      rmSync(scratch, { recursive: true, force: true })
      rmSync(fixtureDir, { recursive: true, force: true })
    }
  }
}

/** CLI-INIT-GIT-002: shared by its @spec and the @regression. */
async function expectGitOfTheProjectNeverStarted(): Promise<void> {
  // GIVEN: a template that holds a program named git, and a new folder to make
  // the project in, with a link to its bin from elsewhere
  const scratch = mkdtempSync(join(tmpdir(), 'sovrium-init-git-path-'))
  const marker = join(scratch, 'git-of-the-project-ran')
  const { tarball, dir: fixtureDir } = buildTarballWithProgram('bin/git', marker)
  const { server, origin } = await startTarballServer(tarball)
  const bare = join(scratch, 'bare')
  mkdirSync(bare)
  symlinkSync(process.execPath, join(bare, 'bun'))
  const make = async (name: string, pathOf: (project: string) => string) => {
    const project = join(scratch, name)
    mkdirSync(project)
    // From another folder, but for the PATH that counts from the project
    const args = [project, '--template', 'acme/their-template', '--git']
    const result = await captureCliCommand('init', args, {
      cwd: name === 'from-the-project' ? project : bare,
      env: { ...REMOTE_ENV, SOVRIUM_TEMPLATE_HOST: origin, PATH: pathOf(project) },
      timeout: 60_000,
    })
    return { ...result, project, output: `${name}\n${result.stdout}\n${result.stderr}` }
  }
  const usual = process.env.PATH ?? ''
  symlinkSync(join(scratch, 'by-a-link', 'bin'), join(scratch, 'tools'))
  // Where a PATH finds it first: by its folder, by a link to it, from the folder they stand in
  const paths = [
    { name: 'by-its-folder', pathOf: (project: string) => `${join(project, 'bin')}:${usual}` },
    { name: 'by-a-link', pathOf: () => `${join(scratch, 'tools')}:${usual}` },
    { name: 'from-the-project', pathOf: () => `bin:${usual}` },
  ]

  try {
    for (const { name, pathOf } of paths) {
      // WHEN: a person makes the project with --git, with that bin first on PATH
      const { exitCode, project, output } = await make(name, pathOf)

      // THEN: the project's git did not run, and the machine's own made the first commit
      expect(exitCode, output).toBe(0)
      expect(existsSync(marker), output).toBe(false)
      expect(existsSync(join(project, 'bin', 'git')), output).toBe(true)
      const count = execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: project })
      expect(count.toString().trim(), output).toBe('1')
    }

    // WHEN: PATH leads to no other git
    const alone = await make('alone', (project) => `${join(project, 'bin')}:${bare}`)

    // THEN: the project is there without a repository, and the output says that the
    // only git found was in the project folder
    expect(alone.exitCode, alone.output).toBe(0)
    expect(existsSync(marker), alone.output).toBe(false)
    expect(existsSync(join(alone.project, 'app.yaml'))).toBe(true)
    expect(existsSync(join(alone.project, '.git'))).toBe(false)
    expect(alone.stderr).toMatch(/\bgit\b.*project folder.*--git was skipped/)
  } finally {
    server.close()
    rmSync(scratch, { recursive: true, force: true })
    rmSync(fixtureDir, { recursive: true, force: true })
  }
}

/** A git command of the person themselves, with their name and no other setting. */
const personGit = (project: string, ...args: readonly string[]): string =>
  execFileSync(
    'git',
    ['-c', 'user.name=Claire Marceau', '-c', 'user.email=claire@example.test', ...args],
    { cwd: project, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }
  )

/** CLI-INIT-GIT-003: shared by its @spec and the @regression. */
async function expectNoCommitInARepositoryAlreadyThere(): Promise<void> {
  const scratch = mkdtempSync(join(tmpdir(), 'sovrium-init-git-existing-'))
  const marker = join(scratch, 'the-filter-ran')
  const repositories = [
    { name: 'a-folder', options: [] },
    { name: 'a-file', options: ['--separate-git-dir', join(scratch, 'kept-elsewhere')] },
  ]
  try {
    for (const { name, options } of repositories) {
      // GIVEN: a repository of the person's own, whose .git is a folder or a
      // file, with one commit, a note they have staged and one they have not,
      // and a filter that leaves a mark on the disk when git reads a file
      const project = join(scratch, name)
      mkdirSync(project)
      personGit(project, 'init', '--quiet', ...options)
      writeFileSync(join(project, 'notes.md'), '# Opening hours\n')
      personGit(project, 'add', 'notes.md')
      personGit(project, 'commit', '--quiet', '-m', 'Opening hours')
      writeFileSync(join(project, 'prices.md'), '# Prices\n')
      personGit(project, 'add', 'prices.md')
      writeFileSync(join(project, 'draft.md'), '# Not ready\n')
      personGit(project, 'config', 'filter.mark.clean', `touch '${marker}'; cat`)
      const settings = personGit(project, 'rev-parse', '--git-path', 'info/attributes').trim()
      mkdirSync(dirname(resolve(project, settings)), { recursive: true })
      writeFileSync(resolve(project, settings), '* filter=mark\n')

      // WHEN: they add a Sovrium project to it with --git
      const result = await captureCliCommand('init', ['--git', project], { timeout: 60_000 })
      const output = `${name}\n${result.stdout}\n${result.stderr}`

      // THEN: the project is there, and git ran nothing
      expect(result.exitCode, output).toBe(0)
      expect(existsSync(join(project, 'app.yaml')), output).toBe(true)
      expect(existsSync(marker), output).toBe(false)

      // AND: the repository is as they left it: their commit, and their one staged note
      expect(personGit(project, 'log', '--format=%an: %s').trim(), output).toBe(
        'Claire Marceau: Opening hours'
      )
      expect(personGit(project, 'diff', '--cached', '--name-only').trim(), output).toBe('prices.md')

      // AND: the output says that no commit was made, and why
      expect(result.stderr).toMatch(/already a git repository.*no commit/)

      // AND: their own next command runs their filter
      personGit(project, 'add', 'app.yaml')
      expect(existsSync(marker), `${name}: the filter is one git runs`).toBe(true)
      rmSync(marker)
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

test.describe('US-CLI-INIT-GIT: sovrium init --git runs nothing of the new project', () => {
  test(
    "CLI-INIT-GIT-001: init --git runs no hook the new project holds, whatever the person's own git settings say",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a person whose git settings name the hooks of the project they are in, and a template that holds one
      // WHEN: they make a project from it with --git
      // THEN: the project has its first commit, the hook is one of its files, and it did not run
      await expectNoHookOfTheProjectRuns()
    }
  )

  test(
    'CLI-INIT-GIT-002: init --git never starts a git of the new project, whatever PATH says: it uses the one of the machine, or makes no repository and says why when there is no other',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a template that holds a program named git
      // WHEN: a person makes a project from it with --git and its bin first on PATH, then alone on it
      // THEN: the machine's git makes the first commit, then no commit is made, and the project's never ran
      await expectGitOfTheProjectNeverStarted()
    }
  )

  test(
    'CLI-INIT-GIT-003: init --git in a folder that already is a git repository runs no git command, leaves the repository as it is, and says that no commit was made',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: a repository of the person's own, with work they have not committed
      // WHEN: they add a Sovrium project to it with --git
      // THEN: the project is there, the repository is as they left it, and the output says so
      await expectNoCommitInARepositoryAlreadyThere()
    }
  )

  // ── @regression test ───────────────────────────────────────────────────────

  test(
    'CLI-INIT-GIT-REGRESSION: a developer starts a project under git and nothing in it runs',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(360_000)

      await test.step("CLI-INIT-GIT-001: no hook of the new project runs, whatever the person's own git settings say", async () => {
        await expectNoHookOfTheProjectRuns()
      })

      await test.step('CLI-INIT-GIT-002: init --git never starts a git of the new project, whatever PATH says: it uses the one of the machine, or makes no repository and says why when there is no other', async () => {
        await expectGitOfTheProjectNeverStarted()
      })

      await test.step('CLI-INIT-GIT-003: init --git in a folder that already is a git repository runs no git command, leaves the repository as it is, and says that no commit was made', async () => {
        await expectNoCommitInARepositoryAlreadyThere()
      })
    }
  )
})
