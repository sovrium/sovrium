/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A release carried across a new root commit.
 *
 * A history that begins again at one root commit holds none of the commits a
 * pending release is made of. What that release says is therefore computed
 * where the commits are, written to {@link CARRIED_RELEASE_PATH}
 * (`carry-release.ts`), and travels in the tree. `analyze()` adds it to the
 * commits made since the root, and only there: a range that starts at a release
 * tag never reads the file. The release that uses it removes it.
 *
 * The file holds the LINES of the changelog, already filtered and scrubbed, and
 * no commit: what a reviewer reads in it is what publishes.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as Schema from 'effect/Schema'
import type { BumpLevel } from './analyze-commits'

/** Repo-relative. */
export const CARRIED_RELEASE_PATH = 'scripts/baselines/carried-release.json'

/** The headings of a changelog section, in the order it prints them. */
const HEADINGS = ['BREAKING CHANGES', 'Features', 'Bug Fixes', 'Performance Improvements'] as const
type Heading = (typeof HEADINGS)[number]

const CarriedReleaseSchema = Schema.Struct({
  /** The tag of the last release: where the carried commits start. */
  from: Schema.String,
  bump: Schema.Literals(['major', 'minor', 'patch']),
  /** The commits read, and those the notes list. */
  commits: Schema.Finite,
  publicCommits: Schema.Finite,
  closesIssues: Schema.Array(Schema.Finite),
  sections: Schema.Array(
    Schema.Struct({ heading: Schema.Literals(HEADINGS), lines: Schema.Array(Schema.String) })
  ),
})

export type CarriedRelease = typeof CarriedReleaseSchema.Type
export type ChangelogSections = CarriedRelease['sections']

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(CarriedReleaseSchema))

/** The release `root` carries, or null when it carries none. A file it cannot read is an error. */
export const readCarriedRelease = async (root: string): Promise<CarriedRelease | null> => {
  const text = await readFile(join(root, CARRIED_RELEASE_PATH), 'utf-8').catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    }
  )
  return text === null ? null : decode(text)
}

/**
 * The entries of a rendered changelog section, under their headings. A line that
 * is neither is refused, never dropped: it would be missing from the notes.
 */
export const sectionsOf = (changelog: string): ChangelogSections => {
  const sections = new Map<Heading, string[]>()
  let current: string[] | undefined
  for (const line of changelog.split('\n').slice(1)) {
    const heading = HEADINGS.find((name) => line === `### ${name}`)
    if (heading !== undefined) {
      current = []
      sections.set(heading, current)
    } else if (line.startsWith('- ') && current !== undefined) {
      current.push(line)
    } else if (line !== '' && !/^_.*_$/.test(line)) {
      throw new Error(`Not a line of a changelog section: ${line}`)
    }
  }
  return HEADINGS.flatMap((heading) => {
    const lines = sections.get(heading)
    return lines === undefined ? [] : [{ heading, lines }]
  })
}

/** `changelog` with the carried entries after its own, heading by heading. */
export const withCarriedSections = (changelog: string, carried: ChangelogSections): string => {
  if (carried.length === 0) return changelog
  const own = sectionsOf(changelog)
  const body = HEADINGS.flatMap((heading) => {
    const lines = [...own, ...carried].flatMap((s) => (s.heading === heading ? s.lines : []))
    return lines.length === 0 ? [] : [`### ${heading}\n\n${lines.join('\n')}`]
  })
  return `${[changelog.split('\n')[0] ?? '', ...body].join('\n\n')}\n`
}

const LEVELS: readonly BumpLevel[] = ['patch', 'minor', 'major']

/** The higher of two bumps; null is none. */
export const higherBump = (a: BumpLevel | null, b: BumpLevel | null): BumpLevel | null =>
  LEVELS.findLast((level) => level === a || level === b) ?? null
