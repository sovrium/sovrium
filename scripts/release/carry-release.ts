#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Write the pending release into the tree, so that it survives a new root
 * commit (`carried-release.ts` says why and who reads it).
 *
 * Run it on the history that holds the commits, on the last one that ships;
 * commit the file, then run the check on the tree that becomes the root.
 *
 * Usage:
 *   bun run release:carry             # write scripts/baselines/carried-release.json
 *   bun run release:carry --check     # is the committed file what this history says?
 *
 * Exit codes: 0 written, or equal; 1 refused, or different.
 */

import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { REPO_ROOT } from '../lib/drift/walk'
import { formatText } from '../lib/format'
import {
  analyze,
  createRealGitAdapter,
  publicChangelogProseLeaks,
  RELEASE_TAG_PATTERN,
  unknownChangelogScopes,
  type AnalysisResult,
} from './analyze-commits'
import {
  CARRIED_RELEASE_PATH,
  readCarriedRelease,
  sectionsOf,
  type CarriedRelease,
} from './carried-release'
import { PUBLIC_SCOPES } from './public-scopes'

/** What `result` carries, or why it must not be carried. */
export const carriedOf = (
  result: AnalysisResult
): { readonly carried: CarriedRelease } | { readonly refusal: string } => {
  const from = result.baselineRef
  if (from === null || !RELEASE_TAG_PATTERN.test(from)) {
    return { refusal: `This history has no release behind it (${from ?? 'no tag'}).` }
  }
  if (result.bump === null) return { refusal: `Nothing since ${from} is releasable.` }
  const unpublishable = [
    ...unknownChangelogScopes(result.changelog, PUBLIC_SCOPES).map((scope) => `scope ${scope}`),
    ...publicChangelogProseLeaks(result.changelog).map((leak) => leak.text),
  ]
  if (unpublishable.length > 0) {
    return { refusal: `These must not publish:\n  ${unpublishable.join('\n  ')}` }
  }
  return {
    carried: {
      from,
      bump: result.bump,
      commits: result.commitCount,
      publicCommits: result.publicCommitCount,
      closesIssues: result.closesIssues,
      sections: sectionsOf(result.changelog),
    },
  }
}

/**
 * What must not differ between the committed file and the history. `commits` is
 * left out: the commit that adds the file is itself one more.
 */
const published = ({ commits: _, ...rest }: CarriedRelease): string => JSON.stringify(rest)

const main = async (args: readonly string[]): Promise<number> => {
  const result = await analyze(createRealGitAdapter(REPO_ROOT))
  const outcome = carriedOf(result)
  if ('refusal' in outcome) {
    printStderr(`${outcome.refusal}\nNothing is carried.`)
    return 1
  }
  const { carried } = outcome
  const summary = `${carried.from} → ${result.newVersion}, ${carried.publicCommits} change(s) from ${carried.commits} commit(s)`

  if (args.includes('--check')) {
    const committed = await readCarriedRelease(REPO_ROOT)
    if (committed === null || published(committed) !== published(carried)) {
      printStderr(
        `${CARRIED_RELEASE_PATH} ${committed === null ? 'is missing' : 'is not what this history says'} ` +
          `(${summary}). Run \`bun run release:carry\` and commit it.`
      )
      return 1
    }
    console.log(`${CARRIED_RELEASE_PATH} is what this history says: ${summary}.`)
    return 0
  }

  const path = join(REPO_ROOT, CARRIED_RELEASE_PATH)
  await writeFile(path, formatText(JSON.stringify(carried, null, 2), path))
  console.log(`${result.changelog}\n${CARRIED_RELEASE_PATH}: ${summary}. Commit it.`)
  return 0
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
