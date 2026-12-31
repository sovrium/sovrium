/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `@regression` call sites of a spec file, and the ids a regression test
 * carries in its STEP titles — the one reader both `bun run progress` checks
 * built on the one-regression-per-file rule share:
 *
 *   - AC-id resolution (`resolvableSpecIds`): folding a sibling regression into the file's one regression test
 *     keeps its old id ALIVE as a step title (`test.step('APP-X-CARD-REGRESSION:
 *     …')`), and no user-story row is deleted or re-pointed. A row's
 *     regression id therefore resolves through a test title OR a step title.
 *   - `Regression Split Census` (`regression-split-census.ts`): a second
 *     regression call site needs a `// REGRESSION-SPLIT:` marker.
 *
 * Plain text scanning, by the same conventions the checker already enforces:
 * a test title is the first string literal of a line-anchored `test(` /
 * `test.fixme(` / `test.skip(` call, its tags are the `tag: [...]` array
 * before the callback, and a step's ids open its title ON THE SAME LINE as
 * `test.step(` (the skill's rule: "a title wrapped onto the next line … covers
 * nothing").
 *
 * A call is a DECLARATION only when its first argument is a title literal
 * (comments before it allowed). `test.skip()` and `test.skip(cond, 'reason')`
 * inside a test body are runtime annotations with the same line-anchored
 * spelling: read as declarations, the bare `test.skip()` had no callback of its
 * own, so its "header" ran on into the NEXT test and took that test's
 * `@regression` tag — a phantom second regression call site, and a false
 * `Regression Split Census` finding. For the same reason a header never runs
 * past the next call site.
 */

/** A spec id: numbered, base regression, or an ordinal split regression. */
export const SPEC_ID = /^[A-Z]+-[A-Z0-9-]+-(?:\d{3}|REGRESSION(?:-\d+)?)$/

/** Whether an id names a regression (base, named family, or ordinal). */
export const isRegressionId = (id: string): boolean => /-REGRESSION(?:-\d+)?$/.test(id)

export interface TestCallSite {
  /** 1-based line of the `test(` token. */
  readonly line: number
  /** Offset of the `test(` token in the file. */
  readonly index: number
  readonly kind: 'test' | 'fixme' | 'skip'
  /** The title literal, or '' when the first argument is not a literal. */
  readonly title: string
  /** Its leading spec id, when the title opens with one. */
  readonly id: string | undefined
  readonly regression: boolean
}

const CALL = /^[ \t]*test(?:\.(fixme|skip))?\s*\(/gm
/** A string literal at one position, one alternative per quote. */
const LITERAL = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\\n]|\\.)*)`/y
/** How far after `test(` the options object may sit; a callback ends the header. */
const HEADER_LIMIT = 1200

/**
 * Where the first argument starts: past the whitespace and the comments. A
 * comment is skipped whole and never re-read, so a quote inside one opens no
 * title, and the walk takes linear time on long text.
 */
const firstArgumentAt = (text: string): number => {
  let at = 0
  while (at < text.length) {
    if (/\s/.test(text.charAt(at))) {
      at += 1
    } else if (text.startsWith('//', at)) {
      const newline = text.indexOf('\n', at)
      at = newline === -1 ? text.length : newline
    } else if (text.startsWith('/*', at)) {
      const close = text.indexOf('*/', at + 2)
      if (close === -1) return at
      at = close + 2
    } else {
      return at
    }
  }
  return at
}

/** The title literal opening the arguments, and the offset just after it. */
const readTitle = (text: string): { readonly title: string; readonly end: number } | undefined => {
  LITERAL.lastIndex = firstArgumentAt(text)
  const literal = LITERAL.exec(text)
  if (literal === null) return undefined
  return { title: literal[1] ?? literal[2] ?? literal[3] ?? '', end: LITERAL.lastIndex }
}

const leadingId = (title: string): string | undefined => {
  const m = /^([A-Z]+-[A-Z0-9-]+-(?:\d{3}|REGRESSION(?:-\d+)?))(?=[:\s]|$)/.exec(title)
  return m?.[1]
}

const lineOf = (content: string, index: number): number => {
  let line = 1
  for (let i = 0; i < index; i++) if (content.charCodeAt(i) === 10) line++
  return line
}

/** Every `test(` / `test.fixme(` / `test.skip(` call, in file order. @public */
export const findTestCallSites = (content: string): readonly TestCallSite[] => {
  const sites: TestCallSite[] = []
  const calls = [...content.matchAll(CALL)]
  calls.forEach((m, n) => {
    const afterParen = m.index + m[0].length
    const read = readTitle(content.slice(afterParen, afterParen + 1200))
    // No title literal: an in-body annotation (`test.skip()`), not a test.
    if (read === undefined) return
    const callStart = m.index + m[0].indexOf('test')
    const { title } = read
    // The header: from the end of the title to the callback (`async`/`=>`),
    // bounded — starting AFTER the title, so a title saying "async" or "=>"
    // cannot cut the header before its tag array — and never past the next
    // call site, which owns its own tags.
    const headerStart = afterParen + read.end
    const nextCall = calls[n + 1]?.index ?? content.length
    const rest = content.slice(headerStart, Math.min(headerStart + HEADER_LIMIT, nextCall))
    const callback = rest.search(/\basync\b|=>/)
    const header = callback >= 0 ? rest.slice(0, callback) : rest
    const kindToken = m[1]
    sites.push({
      line: lineOf(content, callStart),
      index: callStart,
      kind: kindToken === 'fixme' ? 'fixme' : kindToken === 'skip' ? 'skip' : 'test',
      title,
      id: leadingId(title),
      regression: /(['"`])@regression\1/.test(header),
    })
  })
  return sites
}

const STEP = /test\.step\(\s*(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g

/** The ids a step title opens with: `ID: …` or `ID + ID: …`. */
const stepTitleIds = (title: string): readonly string[] => {
  const colon = title.indexOf(':')
  if (colon <= 0) return []
  const ids = title
    .slice(0, colon)
    .split('+')
    .map((s) => s.trim())
  return ids.every((id) => SPEC_ID.test(id)) ? ids : []
}

/**
 * Ids opening a `test.step(` title inside an `@regression` test. A step
 * belongs to the nearest `test(` call above it.
 * @public
 */
export const regressionStepIds = (
  content: string,
  sites: readonly TestCallSite[] = findTestCallSites(content)
): ReadonlySet<string> => {
  const ids = new Set<string>()
  STEP.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = STEP.exec(content)) !== null) {
    const at = m.index
    // A commented-out step resolves nothing (as in `extractRegressionStepTitles`).
    const lineStart = content.lastIndexOf('\n', at) + 1
    if (content.slice(lineStart, at).includes('//')) continue
    let owner: TestCallSite | undefined
    for (const site of sites) {
      if (site.index < at) owner = site
      else break
    }
    if (owner?.regression !== true) continue
    for (const id of stepTitleIds(m[2] ?? '')) ids.add(id)
  }
  return ids
}

/**
 * Regression id -> the first spec file (in the given order) that answers for
 * it. Read only when a row fails in its own file, to tell "moved" from "gone".
 * @public
 */
export const buildRegressionIdIndex = async (
  specPaths: readonly string[],
  read: (path: string) => Promise<string>
): Promise<ReadonlyMap<string, string>> => {
  const index = new Map<string, string>()
  for (const path of specPaths) {
    let content: string
    try {
      content = await read(path)
    } catch {
      continue
    }
    for (const id of resolvableSpecIds(content)) {
      if (isRegressionId(id) && !index.has(id)) index.set(id, path)
    }
  }
  return index
}

/**
 * Whether a regression's step titles cover an implemented `@spec` id — the
 * `REGRESSION_MISSING_STEPS` rule. Containment, deliberately: a fold writes
 * the old regression id FIRST and the spec id after ` — ` when the story's
 * first step already boots (`'APP-X-REGRESSION-5: … — APP-X-029: …'`, the
 * skill's Form 2), and `ID + ID:` titles cover two ids. Measured on the
 * 17-into-1 kanban fold: 46 implemented ids, 8 Form-2 titles, 0 uncovered.
 * @public
 */
export const stepTitlesCoverSpecId = (titles: readonly string[], id: string): boolean =>
  titles.some((title) => title.includes(id))

/**
 * Every id a spec file answers for: the leading id of each test title, plus
 * the ids opening a step title inside a regression test.
 * @public
 */
export const resolvableSpecIds = (content: string): ReadonlySet<string> => {
  const sites = findTestCallSites(content)
  const ids = new Set<string>(regressionStepIds(content, sites))
  for (const site of sites) if (site.id !== undefined) ids.add(site.id)
  return ids
}
