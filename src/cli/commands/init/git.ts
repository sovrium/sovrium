/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium init --git` — put the fresh scaffold under version control.
 *
 * A CONVENIENCE, never a prerequisite. Going back to a previous version of an
 * app does not depend on git: the engine keeps its own history of every config
 * it accepted, because the people this scaffold is for have often never made a
 * commit. `--git` is for the people who have.
 *
 * That framing decides the failure mode. A host with no `git` loses the
 * convenience and keeps the project; failing the whole scaffold over a missing
 * optional tool would be out of all proportion to what was lost.
 */

import { lstat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { isMissing } from '@/infrastructure/filesystem/install-store-clients'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { makeEmptyFolder } from '@/infrastructure/process/empty-folder'
import {
  ProgramNotStarted,
  programToStart,
  startedEnvironment,
} from '@/infrastructure/process/started-program'

/**
 * The identity on the scaffold commit.
 *
 * Passed per-invocation with `-c` rather than read from the user's git config,
 * because a machine that has never run `git config --global user.email` is
 * precisely the machine this flag exists for — and on it, an inherited
 * identity is no identity and the commit simply fails.
 *
 * `local@sovrium` has no TLD on purpose: it cannot be mistaken for a real
 * mailbox, and nothing will ever try to deliver to it.
 */
const COMMIT_AUTHOR_NAME = 'Sovrium'
const COMMIT_AUTHOR_EMAIL = 'local@sovrium'

const COMMIT_MESSAGE = 'Initial commit from sovrium init'

/**
 * What every git command here is given over the list a started program has: no
 * settings file. The person's settings and the machine's are for the projects a
 * person works in; one may name a program to start, or a file of the project to
 * run, and nothing of a new project runs before it has been read.
 */
const noSettingsFile = (emptyFolder: string): Readonly<Record<string, string>> => ({
  // Where git looks for the person's files, whatever its version: nothing is there.
  HOME: emptyFolder,
  XDG_CONFIG_HOME: emptyFolder,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_ATTR_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
})

/**
 * What a commit needs, passed to every invocation since git reads it nowhere
 * else ({@link noSettingsFile}).
 *
 * - `init.defaultBranch` also silences the "using master as the name" advice
 *   git prints on an unconfigured host, which would otherwise be the first
 *   thing a new user sees.
 * - `commit.gpgsign=false`, no hooks folder and no file watcher: said here too,
 *   whatever the settings a version of git writes in a new repository.
 */
const gitConfig = (emptyFolder: string) => [
  '-c',
  'init.defaultBranch=main',
  '-c',
  `user.name=${COMMIT_AUTHOR_NAME}`,
  '-c',
  `user.email=${COMMIT_AUTHOR_EMAIL}`,
  '-c',
  'commit.gpgsign=false',
  '-c',
  `core.hooksPath=${emptyFolder}`,
  '-c',
  'core.fsmonitor=false',
]

/**
 * The arguments that name the repository of `projectDir` by its path, so git
 * uses the one `git init` just made and looks for no other on the way to it.
 */
const repositoryArgs = (projectDir: string): readonly string[] => [
  `--git-dir=${join(projectDir, '.git')}`,
  `--work-tree=${projectDir}`,
]

/**
 * Run one git invocation, capturing output so a scaffold stays quiet. It is the
 * machine's git, never one of `project`; it starts in `folder`, an empty one, is
 * given the project by its path, and reads no settings but the ones passed here.
 */
const runGit = async (
  { folder, project }: { readonly folder: string; readonly project: string },
  args: readonly string[]
): Promise<{ readonly ok: boolean; readonly stderr: string }> => {
  const proc = Bun.spawn([programToStart('git', project), ...gitConfig(folder), ...args], {
    cwd: folder,
    env: startedEnvironment('git', { project, own: noSettingsFile(folder) }),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [exitCode, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()])
  return { ok: exitCode === 0, stderr }
}

/** Whether something is at `path`, a link that leads nowhere included; what cannot be read is there. */
const isThere = (path: string): Promise<boolean> =>
  lstat(path).then(
    () => true,
    (cause: unknown) => !isMissing(cause)
  )

/** What is said when no `git` was started: there is none, or the only one is the project's. */
const skippedWithoutGit = ({ onlyInProject }: ProgramNotStarted): string =>
  onlyInProject
    ? 'git was found only in the project folder or through a relative entry of PATH, where no program is started from, so --git was skipped — the project itself was created.\n' +
      "Install git in a folder outside the project, then run 'git init' in the project directory to version it."
    : 'git is not installed, so --git was skipped — the project itself was created.\n' +
      "Install git and run 'git init' in the project directory to version it."

/** The three git commands of a first commit; what to say of the one that failed, if any. */
const makeFirstCommit = async (start: {
  readonly folder: string
  readonly project: string
}): Promise<string | undefined> => {
  const repository = repositoryArgs(start.project)
  const init = await runGit(start, ['init', '--quiet', '--template=', start.project])
  if (!init.ok) {
    return `Could not run 'git init' — the project was created without a repository.`
  }
  const staged = await runGit(start, [...repository, 'add', '-A'])
  if (!staged.ok) return `Could not stage the new files with git — no commit was made.`
  const committed = await runGit(start, [...repository, 'commit', '--quiet', '-m', COMMIT_MESSAGE])
  return committed.ok
    ? undefined
    : `Could not create the first commit — the repository exists but is empty.\n${committed.stderr.trim()}`
}

/**
 * `git init`, stage everything, and land one commit over the scaffold.
 *
 * `add -A` is correct HERE and nowhere else in this repository: the directory
 * was created by this command moments ago and contains nothing but what it
 * wrote, so there is no other party's work to sweep up. The `.gitignore` that
 * `init` also wrote is what keeps `.sovrium/` and `.env` out of the commit —
 * which is why this runs AFTER the support files, not alongside them.
 *
 * A folder that already holds a `.git`, whatever it is, is a repository with
 * settings, and maybe staged work, of its own: no git command runs in it.
 *
 * Never throws. Every failure path reports on stderr and returns, because the
 * scaffold itself has already succeeded by the time this is called.
 */
export const initGitRepository = async (targetDir: string): Promise<void> => {
  const project = resolve(targetDir)
  if (await isThere(join(project, '.git'))) {
    printStderr(
      'This folder is already a git repository, so --git made no commit — the project itself was created.\n' +
        'Look at the new files, then commit them yourself with git.'
    )
    return
  }
  const { path: folder, remove } = makeEmptyFolder()
  try {
    const failure = await makeFirstCommit({ folder, project })
    if (failure !== undefined) printStderr(failure)
  } catch (error) {
    if (error instanceof ProgramNotStarted) {
      // The documented outcome on a fresh machine, not an error: say what was
      // skipped and why, and leave the exit code alone.
      printStderr(skippedWithoutGit(error))
      return
    }
    printStderr(
      `Could not initialise a git repository — the project was created without one.\n` +
        (error instanceof Error ? error.message : String(error))
    )
  } finally {
    remove()
  }
}
