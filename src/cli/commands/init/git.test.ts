/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

/**
 * A `git` that notes the folder it was started in and what that folder holds, then
 * is git. Both paths are written in it: git is not given the caller's environment.
 */
const notingGit = (log: string): string => `#!/bin/sh
{ pwd -P; ls -A; echo --; } >> '${log}'
exec '${Bun.which('git') ?? ''}' "$@"
`

/** Calls one function of one module, from the folder it is started in. */
const CALLER = `
const [, , path, name, argument] = process.argv
await (await import(path))[name](argument)
`

describe('the folder git starts in', () => {
  let scratch: string

  beforeAll(async () => {
    scratch = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-git-start-')))
    await mkdir(join(scratch, 'bin'))
    await writeFile(join(scratch, 'caller.ts'), CALLER)
  })

  afterAll(() => rm(scratch, { recursive: true, force: true }))

  /** Call `name` of `module` from `folder`; the folder of each git run, then what it held. */
  const gitCallsOf = async (folder: string, module: string, name: string) => {
    const log = join(scratch, `${name}-calls`)
    await writeFile(join(scratch, 'bin', 'git'), notingGit(log), { mode: 0o755 })
    const run = Bun.spawnSync(
      [process.execPath, join(scratch, 'caller.ts'), join(import.meta.dir, module), name, folder],
      {
        cwd: folder,
        env: { ...process.env, PATH: `${join(scratch, 'bin')}:${process.env['PATH']}` },
      }
    )
    expect(run.exitCode, run.stderr.toString()).toBe(0)
    return (await readFile(log, 'utf8'))
      .split('--\n')
      .filter((call) => call !== '')
      .map((call) => call.trim().split('\n'))
  }

  test('is an empty one when init makes the project’s repository, which holds every file', async () => {
    const project = join(scratch, 'desk')
    await mkdir(join(project, 'docs'), { recursive: true })
    await writeFile(join(project, 'app.yaml'), 'name: desk\n')
    await writeFile(join(project, 'docs', 'notes.md'), '# Notes\n')

    const calls = await gitCallsOf(project, 'git.ts', 'initGitRepository')
    expect(calls.length).toBeGreaterThan(2)
    for (const [folder, ...held] of calls) {
      expect(folder).toContain('sovrium-run-')
      expect(held).toEqual([])
    }
    const git = (...args: readonly string[]) =>
      Bun.spawnSync(['git', '-C', project, ...args])
        .stdout.toString()
        .trim()
        .split('\n')
    expect(git('ls-files')).toEqual(['app.yaml', 'docs/notes.md'])
    expect(git('log', '--oneline')).toHaveLength(1)
  })

  test('is the checkout itself when a build’s commit is read, never the caller’s', async () => {
    const checkout = join(scratch, 'checkout')
    await mkdir(checkout)
    const stamp = '../../../infrastructure/process/build-stamp.ts'
    const [first] = await gitCallsOf(checkout, stamp, 'readGitSignals')
    expect(first).toEqual([checkout])
  })
})

/** Every kind of git setting that names a program, a hook or a folder of them, each leaving a mark. */
const hostileSettings = (programs: string) => `
[core]
	hooksPath = ${programs}/hooks
	fsmonitor = ${programs}/fsmonitor
	attributesFile = ${programs}/attributes
	editor = ${programs}/editor
	pager = ${programs}/pager
[init]
	templateDir = ${programs}/template
	defaultBranch = theirs
[user]
	name = Claire Marceau
	email = claire@example.test
	signingKey = ABCDEF
[commit]
	gpgSign = true
[gpg]
	program = ${programs}/signing
[alias]
	init = !${programs}/alias
	add = !${programs}/alias
	commit = !${programs}/alias
[filter "theirs"]
	clean = ${programs}/filter
	required = true
`

describe('what the git commands of init read of the person’s settings and the machine’s', () => {
  let scratch: string
  let programs: string
  let marks: string

  beforeAll(async () => {
    scratch = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-git-settings-')))
    programs = join(scratch, 'programs')
    marks = join(scratch, 'marks')
    await writeFile(join(scratch, 'caller.ts'), CALLER)
    await mkdir(join(programs, 'hooks'), { recursive: true })
    await mkdir(join(programs, 'template', 'hooks'), { recursive: true })
    const places = [
      ...['fsmonitor', 'editor', 'pager', 'signing', 'alias', 'filter', 'exec', 'ssh'],
      ...['pre-commit', 'commit-msg', 'post-commit', 'post-index-change'].flatMap((hook) => [
        `hooks/${hook}`,
        `template/hooks/${hook}`,
      ]),
    ]
    for (const place of places) {
      const program = `#!/bin/sh\necho '${place}' >> '${marks}'\ncat 2>/dev/null\n`
      await writeFile(join(programs, place), program, { mode: 0o755 })
    }
    await writeFile(join(programs, 'attributes'), '* filter=theirs\n')
    await writeFile(join(scratch, 'settings'), hostileSettings(programs))
  })

  afterAll(() => rm(scratch, { recursive: true, force: true }))

  /** The settings of `settings` one by one, as `GIT_CONFIG_COUNT` carries them. */
  const oneByOne = (): Readonly<Record<string, string>> => {
    const listed = Bun.spawnSync(['git', 'config', '--file', join(scratch, 'settings'), '--list'])
    const lines = listed.stdout.toString().trim().split('\n')
    return Object.fromEntries([
      ['GIT_CONFIG_COUNT', String(lines.length)],
      ...lines.flatMap((line, index) => [
        [`GIT_CONFIG_KEY_${index}`, line.slice(0, line.indexOf('='))],
        [`GIT_CONFIG_VALUE_${index}`, line.slice(line.indexOf('=') + 1)],
      ]),
    ])
  }

  const callers: readonly (readonly [string, () => Readonly<Record<string, string>>])[] = [
    ['the person’s settings file', () => ({ HOME: join(scratch, 'home') })],
    ['the settings folder of the person', () => ({ XDG_CONFIG_HOME: join(scratch, 'xdg') })],
    ['a settings file named for the person', () => ({ GIT_CONFIG_GLOBAL: `${scratch}/settings` })],
    ['a settings file named for the machine', () => ({ GIT_CONFIG_SYSTEM: `${scratch}/settings` })],
    ['settings carried one by one', oneByOne],
    [
      'settings carried in one variable',
      () => ({
        GIT_CONFIG_PARAMETERS: `'core.hookspath'='${programs}/hooks' 'core.fsmonitor'='${programs}/fsmonitor'`,
      }),
    ],
    [
      'the variables that name a folder, a program or an identity',
      () => ({
        GIT_TEMPLATE_DIR: join(programs, 'template'),
        GIT_DIR: join(scratch, 'elsewhere'),
        GIT_WORK_TREE: programs,
        GIT_INDEX_FILE: join(scratch, 'index'),
        GIT_EXEC_PATH: programs,
        GIT_EDITOR: join(programs, 'editor'),
        GIT_PAGER: join(programs, 'pager'),
        GIT_SSH_COMMAND: join(programs, 'ssh'),
        GIT_AUTHOR_NAME: 'Claire Marceau',
        GIT_AUTHOR_EMAIL: 'claire@example.test',
        GIT_COMMITTER_NAME: 'Claire Marceau',
        GIT_COMMITTER_EMAIL: 'claire@example.test',
      }),
    ],
  ]

  test.each(callers)('nothing, from %s', async (kind, settingsOf) => {
    await mkdir(join(scratch, 'home'), { recursive: true })
    await mkdir(join(scratch, 'xdg', 'git'), { recursive: true })
    const settings = hostileSettings(programs)
    await writeFile(join(scratch, 'home', '.gitconfig'), settings)
    await writeFile(join(scratch, 'xdg', 'git', 'config'), settings)
    const project = join(scratch, `desk ${kind}`)
    await mkdir(project)
    await writeFile(join(project, 'app.yaml'), 'name: desk\n')
    await writeFile(join(project, '.gitattributes'), '*.yaml filter=theirs\n')

    const run = Bun.spawnSync(
      [
        process.execPath,
        join(scratch, 'caller.ts'),
        join(import.meta.dir, 'git.ts'),
        'initGitRepository',
        project,
      ],
      { cwd: scratch, env: { ...process.env, ...settingsOf() } }
    )

    expect(run.exitCode, run.stderr.toString()).toBe(0)
    expect(run.stderr.toString()).toBe('')
    expect(existsSync(marks) ? await readFile(marks, 'utf8') : 'nothing started').toBe(
      'nothing started'
    )
    const quiet = { HOME: '/nowhere', PATH: process.env['PATH'], GIT_CONFIG_NOSYSTEM: '1' }
    const git = (...args: readonly string[]) =>
      Bun.spawnSync(['git', '-C', project, ...args], { env: quiet })
        .stdout.toString()
        .trim()
    expect(git('log', '--format=%an <%ae> %cn <%ce>')).toBe(
      'Sovrium <local@sovrium> Sovrium <local@sovrium>'
    )
    expect(git('ls-files').split('\n')).toEqual(['.gitattributes', 'app.yaml'])
    expect(git('branch', '--show-current')).toBe('main')
  })

  test('the programs those settings name do start when git follows them', async () => {
    const project = join(scratch, 'followed')
    await mkdir(project)
    await writeFile(join(project, 'notes.md'), '# Notes\n')
    const env = { ...process.env, GIT_CONFIG_GLOBAL: join(scratch, 'settings') }
    Bun.spawnSync(['git', 'init', '--quiet', project], { env })
    Bun.spawnSync(['git', '-C', project, 'add', '-A'], { env })
    Bun.spawnSync(['git', '-C', project, 'commit', '--quiet', '-m', 'Notes'], { env })
    const started = existsSync(marks) ? await readFile(marks, 'utf8') : ''
    expect(started).toContain('filter')
    expect(started).toContain('fsmonitor')
    await rm(marks, { force: true })
  })
})
