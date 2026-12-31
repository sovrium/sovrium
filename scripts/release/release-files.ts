/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every file a release rewrites, for both ways of cutting one: the release job
 * (`cut-release.ts`) and a release by hand (`release.ts`). One list, so the two
 * cannot ship different trees.
 *
 *   1. the version, in `package.json`, `bun.lock` and the desktop's manifests;
 *   2. the new section, at the top of `CHANGELOG.md`, and the copy of the
 *      changelog the binary embeds (`sovrium changelog`);
 *   3. the version and the rolling Change Date, in `LICENSE.md` and `AGENTS.md`;
 *   4. the copyright years.
 *
 * It removes a carried release (`carried-release.ts`), whose notes are now the section.
 *
 * Nothing here commits, tags or pushes, and nothing reverts: a run that fails
 * half-way leaves its writes, and says which through `onWrite`.
 */

import { existsSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { getExtendedEnv, spawn } from '../lib/effect/command-service'
import { withoutThrowawayOptOut } from '../lib/throwaway-runtime-manifest'
import { CARRIED_RELEASE_PATH } from './carried-release'
import { computeChangeDate, stampReleaseMetadata } from './release-metadata'
import type { CommandError, CommandService } from '../lib/effect/command-service'

/** Parsing one markdown file into one JSON file: under a second. */
const CODEGEN_TIMEOUT_MS = 30_000

/** `bun install --lockfile-only` resolves the whole manifest; registry-bound. */
const INSTALL_TIMEOUT_MS = 180_000

/** `bun run license` walks every source file in the repository and rewrites headers. */
const LICENSE_TIMEOUT_MS = 300_000

/** A `git` call against the local repository. */
const GIT_TIMEOUT_MS = 30_000

/** A release that stops here, with what to do next. */
export class ReleaseAborted extends Data.TaggedError('ReleaseAborted')<{
  readonly message: string
}> {}

/**
 * Every child of a release runs without the runtime-manifest throwaway opt-out
 * (`scripts/lib/throwaway-runtime-manifest.ts`): a release builds and commits
 * real artefacts, so a shell export of it must never reach a generator here.
 */
export const RELEASE_CHILD_ENV = withoutThrowawayOptOut(getExtendedEnv())

/** What the release commit carries. The progress regeneration stages its own. */
export const RELEASE_PATHS: readonly string[] = [
  'package.json',
  'bun.lock',
  'CHANGELOG.md',
  'LICENSE.md',
  'AGENTS.md',
  'src',
  'scripts',
  'specs',
  'eslint',
  'eslint.config.ts',
  'desktop',
]

/** Render a command failure as the operator's next action rather than as a stack. */
export const describeCommandError = (error: CommandError): string => {
  switch (error._tag) {
    case 'CommandTimeoutError':
      return `\`${error.command}\` exceeded its ${error.timeoutMs} ms deadline and was terminated.`
    case 'CommandFailedError':
      return `\`${error.command}\` exited ${error.exitCode}.\n${error.stderr.trim()}`
    default:
      return `\`${error.command}\` could not be started: ${String(error.cause)}`
  }
}

/**
 * `changelog` with `section` on top, or why it must not be written. A section
 * for another version, or one that is already there, would publish the wrong
 * notes under this tag.
 */
export const prependSection = (
  changelog: string,
  section: string,
  version: string
): { readonly text: string } | { readonly refusal: string } => {
  const heading = `## [${version}](`
  if (!section.startsWith(heading)) {
    return { refusal: `The changelog section does not open with "${heading}…": nothing written.` }
  }
  if (`\n${changelog}`.includes(`\n${heading}`)) {
    return { refusal: `CHANGELOG.md already holds a section for ${version}.` }
  }
  return { text: `${section.trimEnd()}\n\n${changelog}` }
}

export interface ReleaseEdit {
  readonly version: string
  /** The new section of CHANGELOG.md, heading included. */
  readonly section: string
  /** The day of the release, `YYYY-MM-DD`. */
  readonly date: string
  /** Called with each path once it is written. */
  readonly onWrite: (path: string) => void
}

const attempt = <A>(what: string, run: () => Promise<A>): Effect.Effect<A, ReleaseAborted> =>
  Effect.tryPromise({
    try: run,
    catch: (error) =>
      new ReleaseAborted({
        message: `Cannot ${what}: ${error instanceof Error ? error.message : String(error)}`,
      }),
  })

const run = (argv: readonly string[], timeout: number) =>
  spawn(argv, { timeout, env: RELEASE_CHILD_ENV })

/** Write everything the release commit carries, in the working tree. */
export const writeReleaseFiles = ({
  version,
  section,
  date,
  onWrite,
}: ReleaseEdit): Effect.Effect<void, ReleaseAborted | CommandError, CommandService> =>
  Effect.gen(function* () {
    const changelog = yield* attempt('read CHANGELOG.md', () => readFile('CHANGELOG.md', 'utf-8'))
    const next = prependSection(changelog, section, version)
    if ('refusal' in next) return yield* new ReleaseAborted({ message: next.refusal })

    console.log(`Version ${version}: package.json, bun.lock, the desktop's manifests…`)
    yield* attempt('write package.json', async () => {
      const manifest = JSON.parse(await readFile('package.json', 'utf-8')) as object
      await writeFile('package.json', `${JSON.stringify({ ...manifest, version }, null, 2)}\n`)
    })
    onWrite('package.json')
    yield* run(['bun', 'install', '--lockfile-only'], INSTALL_TIMEOUT_MS)
    onWrite('bun.lock')
    yield* run(['bun', 'run', 'scripts/release/sync-desktop-version.ts'], INSTALL_TIMEOUT_MS)
    onWrite('desktop (version manifests)')

    console.log('CHANGELOG.md and the copy the binary embeds…')
    yield* attempt('write CHANGELOG.md', () => writeFile('CHANGELOG.md', next.text))
    onWrite('CHANGELOG.md')
    // It refuses a line it cannot parse, which stops the release here.
    yield* run(['bun', 'run', 'scripts/build/generate-embedded-changelog.ts'], CODEGEN_TIMEOUT_MS)
    onWrite('src/infrastructure/assets/embedded-changelog.generated.json')
    if (existsSync(CARRIED_RELEASE_PATH)) {
      yield* attempt('remove the carried release', () => rm(CARRIED_RELEASE_PATH))
      onWrite(`${CARRIED_RELEASE_PATH} (removed: this release is the one it carried)`)
    }

    console.log('The Change Date and the copyright years…')
    const changeDate = computeChangeDate(new Date(`${date}T00:00:00Z`))
    yield* attempt('stamp the release metadata', () =>
      stampReleaseMetadata({ version, changeDate })
    )
    onWrite('LICENSE.md, AGENTS.md (release metadata)')
    yield* run(['bun', 'run', 'license'], LICENSE_TIMEOUT_MS)
    onWrite('every source file (license headers)')
  })

/** Stage {@link RELEASE_PATHS}; a path this tree does not have is left out. */
export const stageReleaseFiles = Effect.suspend(() =>
  run(['git', 'add', '--', ...RELEASE_PATHS.filter((path) => existsSync(path))], GIT_TIMEOUT_MS)
)
