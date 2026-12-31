/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Codegen: ship the release notes inside the compiled binary.
 *
 * Reads `CHANGELOG.md`, parses it with the one grammar
 * (`src/domain/kernel/markdown/release-notes.ts`), and writes
 * `src/infrastructure/assets/embedded-changelog.generated.json`, which
 * `src/infrastructure/assets/embedded-changelog.ts` loads for `sovrium changelog`.
 *
 * ## Fails closed
 *
 * Any line the grammar does not recognise refuses the whole payload, with every
 * refusal listed by line number (see the parser for why nothing is skipped).
 * So does a changelog with fewer than {@link CHANGELOG_MIN_RELEASES} releases:
 * a truncated source would otherwise produce a small, valid, wrong payload.
 *
 * ## Why JSON, and why embedded as a file
 *
 * `scripts/build/generate-css-assets.ts` harvests Tailwind candidates out of
 * every `src/**` `.ts` file, string literals included, so release-note prose
 * emitted as a `.ts` literal would flood the CSS corpus. A `.json` file is
 * outside that scan, and the accessor embeds it with `with { type: 'file' }`.
 * The output is deterministic — no timestamp, 2-space indent, one trailing
 * newline — so `--check` is a byte comparison and a release diff is readable.
 *
 * Regenerate after `CHANGELOG.md` changes (a release does it before its commit):
 *   bun run build:changelog            (writes the payload)
 *   bun run build:changelog --check    (exit 1 when the committed payload is stale)
 * `build:binary` runs `--check`, then verifies the payload carries its version.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  isEmbeddedChangelogPayload,
  parseReleaseNotes,
  toEmbeddedChangelogPayload,
  type ReleaseNotes,
} from '@/domain/kernel/markdown/release-notes'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { REPO_ROOT } from '../lib/drift/walk'
import { sameIgnoringCrlf, toLf } from '../lib/line-endings'

/** The source and the payload, root-parameterized for tests and the build. */
export const changelogPayloadPaths = (
  root: string
): { readonly source: string; readonly payload: string } => ({
  source: join(root, 'CHANGELOG.md'),
  payload: join(root, 'src', 'infrastructure', 'assets', 'embedded-changelog.generated.json'),
})

/**
 * The fewest releases a real payload holds. The changelog only grows —
 * 66 releases at 0.28.0 — so a count under this is a truncated source or a
 * stub, never a legitimate state. Deliberately a floor rather than the exact
 * count, so it is not a second number to bump at every release.
 */
export const CHANGELOG_MIN_RELEASES = 60

/** Thrown for a source or payload the binary must not be built from. */
export class ChangelogPayloadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ChangelogPayloadError'
  }
}

/** The payload for one changelog text, as the exact bytes to commit. */
export const renderChangelogPayload = (
  markdown: string,
  minReleases: number = CHANGELOG_MIN_RELEASES
): string => {
  const result = parseReleaseNotes(markdown)
  if (result._tag === 'Unparseable') {
    const listed = result.errors
      .slice(0, 20)
      .map((error) => `  line ${error.line}: ${error.reason}\n    ${error.text}`)
      .join('\n')
    const more = result.errors.length > 20 ? `\n  … and ${result.errors.length - 20} more` : ''
    throw new ChangelogPayloadError(
      `The changelog does not parse — ${result.errors.length} refusal(s):\n${listed}${more}\n` +
        'Every line must be a release heading, a `###` heading, a `- ` bullet or the ' +
        'no-changes note. Fix the changelog; the payload is never built around a line it cannot read.'
    )
  }
  if (result.releases.length < minReleases) {
    throw new ChangelogPayloadError(
      `The changelog holds ${result.releases.length} release(s), under the floor of ` +
        `${minReleases}. It only ever grows, so this is a truncated source, not a changelog.`
    )
  }
  return `${JSON.stringify(toEmbeddedChangelogPayload(result.releases), null, 2)}\n`
}

/**
 * Read and check a COMMITTED payload on its own, without its source.
 *
 * Three checks: it decodes as a payload this code can read, it clears the
 * release floor, and it carries an entry for `version` — the binary being built
 * must be able to print its own notes. Returns the releases for the build log.
 */
export const verifyCommittedChangelogPayload = (
  payloadText: string,
  version: string,
  minReleases: number = CHANGELOG_MIN_RELEASES
): readonly ReleaseNotes[] => {
  const decoded: unknown = (() => {
    try {
      return JSON.parse(payloadText)
    } catch (error) {
      throw new ChangelogPayloadError(`The changelog payload is not JSON: ${String(error)}`)
    }
  })()
  if (!isEmbeddedChangelogPayload(decoded)) {
    throw new ChangelogPayloadError(
      'The changelog payload does not have the embedded-changelog shape (format, ' +
        'schemaVersion 1, releases). Regenerate it with `bun run build:changelog`.'
    )
  }
  if (decoded.releases.length < minReleases) {
    throw new ChangelogPayloadError(
      `The changelog payload holds ${decoded.releases.length} release(s), under the floor of ${minReleases}.`
    )
  }
  if (!decoded.releases.some((release) => release.version === version)) {
    throw new ChangelogPayloadError(
      `The changelog payload has no entry for ${version}, the version being built, so ` +
        '`sovrium changelog` would not know its own release. The release job regenerates the ' +
        'payload after updating the changelog; a tag without it was cut by a path that skipped that step.'
    )
  }
  return decoded.releases
}

/**
 * The payload for a changelog file's text as it was read from disk: CRLF folded
 * BEFORE parsing, so a Windows checkout under `core.autocrlf` renders — and a
 * write from one commits — the bytes a Linux checkout does. Unfolded, the `\r`
 * of every line would ride into the rendered bodies. The identity on an LF file.
 */
export const renderChangelogSource = (
  markdown: string,
  minReleases: number = CHANGELOG_MIN_RELEASES
): string => renderChangelogPayload(toLf(markdown), minReleases)

/**
 * Whether the committed payload matches the rendered one, its CRLF folded: a
 * Windows checkout hands it back with CRLF structural newlines, which are not a
 * content change. The rendered side is always LF, so a moved release still fails.
 */
export const isChangelogPayloadCurrent = (committed: string, rendered: string): boolean =>
  sameIgnoringCrlf(committed, rendered)

const main = (argv: readonly string[]): number => {
  const check = argv.includes('--check')
  const { source, payload } = changelogPayloadPaths(REPO_ROOT)
  if (!existsSync(source)) {
    throw new ChangelogPayloadError(`No changelog at ${source}.`)
  }
  const rendered = renderChangelogSource(readFileSync(source, 'utf8'))
  const count = (JSON.parse(rendered) as { readonly releases: readonly unknown[] }).releases.length
  const name = 'embedded-changelog.generated.json'
  if (check) {
    const committed = existsSync(payload) ? readFileSync(payload, 'utf8') : ''
    if (!isChangelogPayloadCurrent(committed, rendered)) {
      console.log(
        `${name} does not match ${source} — run \`bun run build:changelog\` and commit the result.`
      )
      return 1
    }
    console.log(`${name} is current — ${count} release(s)`)
    return 0
  }
  writeFileSync(payload, rendered)
  console.log(`${name} — ${count} release(s), ${Buffer.byteLength(rendered)} bytes`)
  return 0
}

if (import.meta.main) {
  try {
    process.exit(main(process.argv.slice(2)))
  } catch (error) {
    printStderr(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
