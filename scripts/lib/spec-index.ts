/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which spec ids are GREEN: the index of every `specs/**\/*.spec.ts` test title, read by
 * `bun run coverage:figures --check`, which holds a coverage record's `Evidence` to it.
 *
 * GREEN means the id opens a `test(` title. `test.fixme(` and `test.skip(` are not, and a
 * `describe.fixme(` or `describe.skip(` caps its whole FILE, which errs towards RED.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REPO_ROOT, walkSync } from './drift/walk'

export type TestKind = 'green' | 'fixme' | 'skip'

export interface SpecIndex {
  /** Every id a test title opens with, and the strongest kind among its titles. */
  readonly titled: ReadonlyMap<string, TestKind>
  /** Every id-shaped token written anywhere in a spec file. */
  readonly mentioned: ReadonlySet<string>
}

/**
 * The floor the reader holds the walk to, in titled tests
 * (check-spec-id-uniqueness.ts).
 */
export const MIN_TITLED_TESTS = 10_000

const TEST_TITLE =
  /\btest(?:\.(fixme|skip|only|fail))?\(\s*['"`]([A-Z]+-[A-Z0-9-]+-(?:\d{3}|REGRESSION(?:-\d+)?))\b/g
const ID_TOKEN = /\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-(?:\d{3}|REGRESSION(?:-\d+)?)\b/g

const KIND_RANK: Record<TestKind, number> = { skip: 0, fixme: 1, green: 2 }

/**
 * A `describe.fixme(` / `describe.skip(` anywhere in a file caps every title in that file.
 * The cap is FILE-wide, not scoped to the block: matching the block's braces would have to
 * see through string and template literals, and a file-wide cap errs towards RED, which
 * the check reports, never towards a silent GREEN.
 */
const DESCRIBE_DEMOTION = /\bdescribe\.(fixme|skip)\(/g

const fileCeiling = (source: string): TestKind => {
  const modifiers = new Set([...source.matchAll(DESCRIBE_DEMOTION)].map((match) => match[1]))
  return modifiers.has('skip') ? 'skip' : modifiers.has('fixme') ? 'fixme' : 'green'
}

const capKind = (kind: TestKind, ceiling: TestKind): TestKind =>
  KIND_RANK[kind] <= KIND_RANK[ceiling] ? kind : ceiling

/** Index the test titles and the id mentions of a set of spec sources. Pure. */
export const indexSpecs = (sources: readonly string[]): SpecIndex => {
  const titled = new Map<string, TestKind>()
  const mentioned = new Set<string>()
  for (const source of sources) {
    const ceiling = fileCeiling(source)
    for (const match of source.matchAll(TEST_TITLE)) {
      const modifier = match[1]
      const id = match[2] ?? ''
      const kind: TestKind = capKind(
        modifier === 'fixme' ? 'fixme' : modifier === 'skip' ? 'skip' : 'green',
        ceiling
      )
      const previous = titled.get(id)
      if (previous === undefined || KIND_RANK[kind] > KIND_RANK[previous]) titled.set(id, kind)
    }
    for (const match of source.matchAll(ID_TOKEN)) mentioned.add(match[0])
  }
  return { titled, mentioned }
}

/** The index of this repository's spec tree. */
export const readSpecIndex = (): SpecIndex =>
  indexSpecs(
    walkSync({ root: join(REPO_ROOT, 'specs') })
      .filter((absolute) => absolute.endsWith('.spec.ts'))
      .map((absolute) => readFileSync(absolute, 'utf8'))
  )
