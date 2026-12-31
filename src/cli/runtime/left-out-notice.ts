/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { terminalPathList } from '@/domain/kernel/sanitize/terminal-text'
import type { LeftOutKind } from '@/domain/kernel/identity/left-out-path'

/**
 * The lines that name what a command left out of the files it wrote: one line
 * per kind, with the reason, and never what a file holds.
 *
 * The paths come from a source somebody else may have prepared, so each is
 * drawn as one harmless word of its line (`terminalPathList`), and at most ten
 * are named one by one.
 */

/** What a command leaves out: the kinds no source brings, and a template's links. */
export interface LeftOutEntry {
  readonly kind: LeftOutKind | 'link'
  readonly path: string
}

type Reasons = Readonly<Record<LeftOutEntry['kind'], (several: boolean) => string>>

const LINK = (several: boolean): string =>
  several
    ? 'only regular files are copied, so replace each link with the file or folder itself.'
    : 'only regular files are copied, so replace the link with the file or folder itself.'

/** Why a project made from a source does not get them. */
const RECEIVED: Reasons = {
  'environment-file': () =>
    "an environment file sets this server's own settings, so write your own.",
  'data-directory': (several) =>
    `${several ? 'they hold' : 'it holds'} a server's own data, and yours makes its own at its first start.`,
  'version-control': () =>
    'a version control tool acts on the settings it holds without asking you, so start your own history in the project.',
  link: LINK,
}

/** Why an archive made to be shared does not carry them. */
const SHARED: Reasons = {
  'environment-file': () =>
    "an environment file holds one server's own settings, so a bundle never carries it.",
  'data-directory': (several) =>
    `${several ? 'they hold' : 'it holds'} one server's own data, so a bundle never carries it.`,
  'version-control': () =>
    'a version control tool acts on the settings it holds without asking, so a bundle never carries it.',
  link: LINK,
}

const KINDS = ['environment-file', 'data-directory', 'version-control', 'link'] as const

/** One line per kind of thing left out; none when nothing was. */
const notices = (leftOut: readonly LeftOutEntry[], reasons: Reasons): readonly string[] =>
  KINDS.flatMap((kind) => {
    const paths = [
      ...new Set(leftOut.filter((entry) => entry.kind === kind).map((entry) => entry.path)),
    ]
    return paths.length === 0
      ? []
      : [`Left out ${terminalPathList(paths)}: ${reasons[kind](paths.length > 1)}`]
  })

/** What a project just made from a source did not get from it. */
export const leftOutNotices = (leftOut: readonly LeftOutEntry[]): readonly string[] =>
  notices(leftOut, RECEIVED)

/** What an archive just made does not carry. */
export const notCarriedNotices = (leftOut: readonly LeftOutEntry[]): readonly string[] =>
  notices(leftOut, SHARED)
