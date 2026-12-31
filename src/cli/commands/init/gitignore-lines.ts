/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What git must ignore in every project, whatever `.gitignore` a template or a
 * bundle brings: the server's own data, and the files that hold its secrets.
 * The source's lines are kept as they are; what is missing goes after them.
 */

import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** The line git reads, and the name at the project root it must keep ignored. */
const IGNORED = [
  { line: '.sovrium/', name: '.sovrium' },
  { line: '.env', name: '.env' },
  { line: '.env.local', name: '.env.local' },
] as const

const ADDED = "# The server's own data and settings, never committed"

/**
 * The patterns of a `.gitignore`, as git reads them: one byte-order mark at the
 * start, one carriage return and any spaces at the end of a line are dropped. A
 * tab or any other blank is a part of the name.
 */
const patternsOf = (text: string): readonly string[] =>
  text
    .replace(/^\uFEFF/, '')
    .split('\n')
    .map((line) => line.replace(/\r$/, '').replace(/ +$/, ''))

/** What a pattern is made of when its last step is a name, with at most `*`, `?` and `[…]` in it. */
const READABLE_STEP = /^([\w.-]*)(?:[*?[](?:.*[*?\]])?)?([\w.-]*)$/

/**
 * Whether a `!` line may bring `name` back. Only a line that plainly names
 * something else does not: its last step is ordinary characters that begin or
 * end in another way, in any letter case. Every other line counts as one that does.
 */
const bringsBack = (pattern: string, name: string): boolean => {
  if (!pattern.startsWith('!')) return false
  const step = pattern.replace(/\/+$/, '').split(/[!/]/).at(-1) ?? ''
  const parts = READABLE_STEP.exec(step.toLowerCase())
  if (parts === null) return true
  const [whole = '', head = '', tail = ''] = parts
  if (whole === head + tail) return whole === name
  return name.startsWith(head) && name.endsWith(tail)
}

/** The lines `text` needs so git ignores each name: absent, or undone by a later `!` line. */
export const missingIgnoreLines = (text: string): readonly string[] => {
  const patterns = patternsOf(text)
  return IGNORED.filter(({ line, name }) => {
    const ignoredAt = Math.max(patterns.lastIndexOf(line), patterns.lastIndexOf(name))
    return (
      ignoredAt === -1 || patterns.slice(ignoredAt + 1).some((pattern) => bringsBack(pattern, name))
    )
  }).map(({ line }) => line)
}

/** Add to the project's `.gitignore` the lines it is missing, after its own bytes. */
export const completeGitignore = async (projectDir: string): Promise<void> => {
  const path = join(projectDir, '.gitignore')
  const own = await readFile(path)
  const missing = missingIgnoreLines(new TextDecoder('utf-8', { ignoreBOM: true }).decode(own))
  if (missing.length === 0) return
  const separator = own.length === 0 || own.at(-1) === 0x0a ? '' : '\n'
  const added = `${separator}\n${[ADDED, ...missing].join('\n')}\n`
  await writeFile(path, Buffer.concat([own, Buffer.from(added)]))
}
