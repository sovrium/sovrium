#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * CLI Voice Drift — the mechanical half of
 * `docs/architecture/patterns/terminal-language.md`.
 *
 * ## What it reads, and why that matters
 *
 * String LITERALS only (read off the TypeScript AST), never whole files. `install.sh` writes its own section
 * dividers as `# ─── Configuration ───` comments, so a file-level scan for
 * box-drawing (T14) would fire on them forever and the check would be disabled
 * within a week. A rule that cannot be scoped precisely is worse than no rule.
 *
 * ## What it cannot catch — state this, do not discover it later
 *
 * Punctuation, glyph placement, character class and stream discipline are
 * mechanical. The standard's actual value is not:
 *
 * - whether the guidance line is TRUE — a grammatical sentence pointing at a
 *   flag that does not exist passes every pattern here;
 * - whether an omission was principled (T18) or lazy — identical to a machine;
 * - whether a single em dash is structural or rhetorical (T19) — only the second
 *   dash on a line is detectable;
 * - whether the FACT is correct. `Server stopped successfully` printed when
 *   `process.kill` threw ESRCH passed every regex in this file for the whole
 *   life of that bug. It took reading the code around the string.
 *
 * Those stay human review, and the table in the standard says so.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Glob } from 'bun'
import ts from 'typescript'
import { parseModule, visitAll } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

const PROJECT_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..')

/**
 * TypeScript surfaces that write to a terminal.
 *
 * One glob per tree, never a list of directories: one glob cannot be re-scoped
 * by a rename. {@link scanScope} still prints what is left unbound.
 */
const TS_GLOBS = [
  'src/cli/**/*.ts',
  'src/infrastructure/logging/**/*.ts',
  'src/infrastructure/server/lifecycle.ts',
  'scripts/**/*.ts',
] as const

/**
 * Files under the globs whose literals are FILE CONTENT, not terminal output.
 * The standard binds every byte Sovrium writes to a TERMINAL; a file it writes
 * to disk is not one.
 *
 * - `init/scaffold-content.ts` holds the markdown Sovrium writes into a
 *   scaffolded project — prose bound for a CLAUDE.md.
 * - `env-example-template.ts` is one constant, `ENV_EXAMPLE_CONTENT`: the
 *   `.env.example` that `sovrium init` writes. Its `# ── Core ──…` section rules are `.env` comments, the
 *   same convention `install.sh`'s own `# ───` dividers follow. `sovrium docs
 *   env <NAME>` quotes only the lines naming the variable, never a rule.
 * - `console-prototype/logic.ts` returns the SOURCE of a JavaScript class for a
 *   design board (`!isOpen`, `!q` are code, not exclamations).
 * - `progress/compile-priorities.ts` returns the source of a generated
 *   TypeScript module, JSDoc bullets included; it prints nothing.
 *
 * Each is a whole file that writes no terminal byte; a file that mixes the two
 * sinks belongs in {@link MARKDOWN_GENERATORS}-style admission instead, with
 * its cost stated.
 */
const CONTENT_ONLY = new Set([
  'src/cli/commands/init/scaffold-content.ts',
  'src/cli/commands/env-example-template.ts',
  'scripts/lib/console-prototype/logic.ts',
  'scripts/progress/compile-priorities.ts',
  'scripts/lib/markdown-table.ts',
])

/**
 * Files whose literals NAME the banned tokens rather than emitting them.
 *
 * This file is the whole set, and it is unavoidable: a rule id has to spell the
 * thing it forbids, so `'T35#7 "Please"'` trips the `Please` rule, `'T20 use …
 * not ...'` trips the ellipsis rule, and `const GLYPHS = '✓⚠→'` trips the
 * trailing-glyph rule. All three sit on code lines, so {@link isComment} does
 * not reach them. They surface the moment the scan is widened to `scripts/`.
 *
 * The cost is real and worth stating: the `import.meta.main` shim at the foot
 * of this file is therefore NOT scanned by itself. Review and the canaries
 * beside it cover that instead.
 */
const SELF_DESCRIBING = new Set(['scripts/drift/check-cli-voice.ts'])

/**
 * Files inside the glob that do not follow the standard yet.
 *
 * EXIT CONDITION: each entry is deleted by the change that migrates the file.
 * This is not a baseline — it names whole files rather than findings, it holds
 * no counts to drift against, and an empty set is the end state rather than a
 * disabled gate.
 *
 * `check-progress.ts` is the Tier-2 pipeline: a second full vocabulary
 * (`📊 Content Quality Summary`, `🔄 User Stories...`, its own `─` widths) and
 * its own `console.log` sites.
 */
/**
 * Files that compose GENERATED MARKDOWN alongside their terminal output, where
 * a literal scan cannot tell the two apart.
 *
 * `check-progress.ts` is one 10,000-line module that both reports to a terminal
 * and writes `SPEC-PROGRESS.md`, `README.md`, `SPEC-WARNINGS.md` and the
 * user-story files. Its Markdown legitimately carries `### 🚨 Priority 1`,
 * `| 🟢 Specified & Implemented |`, `[![badge](…)]` and `- **Bold** - text` —
 * every one of which a terminal rule correctly rejects and a Markdown reader
 * correctly expects. Nothing in a string tells a scanner which sink it is bound
 * for.
 *
 * STATE THE COST rather than let it be discovered: its TERMINAL half is
 * therefore unscanned by these rules. What still covers it is
 * `sovrium/no-coloured-stderr-sink`, which is an AST rule and reads the sink
 * rather than the string, plus review. The terminal half was migrated by hand
 * in the same change-set that added this entry — rules deleted, emoji dropped,
 * elisions moved to `…` — so the entry records a gap in the GATE, not a
 * backlog in the file.
 *
 * EXIT CONDITION: split the Markdown builders out of the module, and delete
 * this entry with them.
 */
const MARKDOWN_GENERATORS = new Set(['scripts/progress/check-progress.ts'])

/**
 * Exact literals that are NEEDLES, not output — a string the code searches FOR,
 * or a query it sends to another program.
 *
 * Kept as a list of whole literals rather than a per-file exemption so each one
 * is auditable on its own, and so a file carrying a needle still has the rest
 * of its output scanned.
 */
const SEARCH_NEEDLES = new Set<string>([
  // GraphQL's non-null `!`, in the query `check-ready-issue.ts` sends to GitHub.
  'query($owner: String!, $name: String!, $number: Int!) {',
])

/**
 * Trees the standard deliberately does not bind (terminal-language.md §13).
 *
 * `scripts/harness/**` and `scripts/test/**` are ad-hoc measurement harnesses whose output is read once,
 * by the person who just ran them.
 * An exemption is written against one directory, so it dies with it.
 */
const UNBOUND_PREFIXES = ['scripts/harness/', 'scripts/test/'] as const

export interface Violation {
  readonly file: string
  readonly line: number
  readonly rule: string
  readonly text: string
}

/**
 * Every string and template literal in a module, one entry per PHYSICAL LINE
 * of each literal, with that line's number.
 *
 * Read off the TypeScript AST (`parseModule`, syntactic only), so a template
 * literal is ONE literal however many lines it spans. The per-line regex this
 * replaced could not see past a line break: a banned phrase on the third line
 * of a multi-line template (an `.env` scaffold's ruled `# ─── … ───` header)
 * was simply never a literal to it. The AST also cannot mistake a comment for a
 * string, which is why no comment filter is applied to literals any more.
 *
 * The text handed to the rules is the RAW source between the delimiters, as
 * before: escape sequences stay two characters (`\n`, `\x1b[`), which several
 * rules match on, and a template keeps its `${…}` interpolations verbatim.
 * A multi-line literal is split on its real line breaks before the rules run,
 * so "on one line" still means one rendered line. A literal nested inside an
 * interpolation is visited on its own as well; the caller de-duplicates.
 */
export const literalsOf = (
  source: string,
  filePath = 'probe.ts'
): readonly { line: number; text: string }[] => {
  const sf = parseModule(filePath, source)
  const found: { line: number; text: string }[] = []
  visitAll(sf, (node) => {
    if (
      !ts.isStringLiteral(node) &&
      !ts.isNoSubstitutionTemplateLiteral(node) &&
      !ts.isTemplateExpression(node)
    ) {
      return
    }
    const raw = node.getText(sf).slice(1, -1)
    const first = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
    raw.split('\n').forEach((text, offset) => {
      // A literal that IS a single glyph is the vocabulary's own definition
      // (`ok: '✓'`), not a line that renders one.
      if (text.trim().length > 1) found.push({ line: first + offset, text })
    })
  })
  return found
}

/** Lines a comment owns entirely — prose about the rules is not a violation. */
const isComment = (row: string): boolean => /^\s*(\/\/|\*|\/\*|#)/.test(row)

const GLYPHS = '✓⚠→'

const RULES: readonly {
  readonly id: string
  readonly test: (text: string) => boolean
}[] = [
  {
    // `!` in prose is T35 #1. The guards keep it off code that merely contains
    // the character: `!=`/`!==`, a negated call `!isFoo(`, a leading `!`, and
    // — added when the scan reached `scripts/` — a regex NEGATIVE LOOKAHEAD
    // `(?!…)` or `(?<!…)` which several spec-ID patterns use, and a git
    // pathspec negation `!/vendor`, and a shebang test (`content.startsWith('#!')`).
    id: 'T35#1 exclamation mark',
    test: (t) => t.includes('!') && !/[!=]=|!\w*\(|^!|\(\?<?!|<!--|!\/|^#!/.test(t),
  },
  {
    // T20 fixes the ellipsis CHARACTER, `…` (U+2026), for the trailing
    // ellipsis of a present participle: `Deploying...` is the violation.
    //
    // Anchored to "followed by whitespace or end" so a git revision RANGE does
    // not trip it. `git diff --name-only ${mergeBase}...HEAD` is a command
    // Sovrium runs, not a sentence it prints, and the three dots there are
    // git's syntax — flagging them would make the rule unusable in exactly the
    // files that shell out.
    id: 'T20 use … not ...',
    test: (t) => /\.\.\.(?:\s|$)/.test(t),
  },
  {
    // The banned shape is a TRAILING glyph — `Checksum verified ✓`. A `→` used
    // mid-sentence as "maps to" in help prose is not a line marker and must not
    // be flagged, or the check gets switched off within a week.
    id: 'T11 glyph must be a prefix, never a suffix',
    test: (t) => new RegExp(`[${GLYPHS}][\\s.]*$`).test(t),
  },
  {
    id: 'T35#6 filler adverb',
    test: (t) => /\b(successfully|properly|correctly|automatically)\b/i.test(t),
  },
  { id: 'T35#7 "Please"', test: (t) => /\bPlease\b/.test(t) },
  { id: 'T35#3 ANSI escape', test: (t) => /\\x1b\[|\\033\[|\\u001b\[/.test(t) },
  { id: 'T14 box drawing', test: (t) => /[\u2500-\u257F]/.test(t) },
  {
    // `\r` in OUTPUT is a redraw (T20). A literal that is nothing but a line
    // ending is line-ending HANDLING — `split('\r\n')`, `replace(/\r/g, '')` —
    // and several gates normalise CRLF before comparing bytes.
    id: 'T20 carriage return',
    // `\r?\n` is a regex alternation for a line ending, not a redraw. A
    // literal carrying `[` or `(?:` is a PATTERN, and several scrubbers embed
    // one as a string before compiling it.
    test: (t) => t.includes('\\r') && !/^\\r(\\n)?$/.test(t.trim()) && !/\\r\?|\[|\(\?:/.test(t),
  },
  { id: 'T19 two em dashes on one line', test: (t) => (t.match(/—/g) ?? []).length > 1 },
  {
    // A spaced hyphen is never a separator (T19) and never a bullet (T8).
    // Interpolations are stripped first: `${a.length - MAX}` is arithmetic, and
    // flagging it would make the rule unusable in any file that truncates a
    // list — which is most of the drift gates.
    id: 'T19 " - " as a separator',
    test: (t) => / - (?=[A-Z$])/.test(t.replace(/\$\{[^}]*\}/g, '\u0000')),
  },
  {
    // The closed set is `✓ ⚠ →` and nothing else (T8). Four families sit
    // outside it, and the range is written to EXCLUDE U+2713 `✓` rather than
    // to include everything else: dingbats run U+2700–U+27BF and the legal
    // check mark lives at U+2713, right in the middle of them.
    //
    // `✅` (U+2705) and `❌` (U+274C) are in that range: neither is in the named set
    // nor in the emoji plane below.
    //
    // U+2580-U+259F are the BLOCK ELEMENTS — `█ ▓ ░` and the partial bars.
    // They are a progress bar, which T20 bans outright; see the `T20 progress bar` line rule below for the
    // `'█'.repeat(n)` spelling a literal scan cannot see.
    //
    // `\u{FE0F}` is the variation selector: bare `⚠` (U+26A0) is the legal
    // glyph and `⚠️` (U+26A0 U+FE0F) is the emoji presentation of it, so the
    // selector is what separates the two.
    id: 'T8 glyph outside the closed set',
    test: (t) =>
      /[✗✔✖●○▶►★☑☒‼▼▲▸◂•※ℹ]|[\u{2580}-\u{259F}]|[\u{2700}-\u{2712}]|[\u{2714}-\u{27BF}]|[\u{23E9}-\u{23FA}]|[\u{2B00}-\u{2BFF}]|[\u{1F300}-\u{1FAFF}]|\u{FE0F}/u.test(
        t
      ),
  },
  {
    // A run of rule characters IS the frame T14 bans, whether it is drawn with
    // box-drawing or with ASCII. The box-drawing rule above catches a single
    // `─`, so this one earns its place on the ASCII forms: `======================`
    // (a literal banner underline) and `────────────────` alike.
    //
    // Four is the floor because `---` opens a YAML front-matter fence and `--`
    // is an ordinary CLI flag; neither is a rule.
    id: 'T14 rule or frame run',
    test: (t) => /[─━═]{2,}|={4,}/.test(t),
  },
  {
    // TWO blank lines, never one. A `\n\n` on its own is the T16 fact +
    // guidance separator and is REQUIRED, so only the tripled form is a
    // violation a single literal can prove.
    //
    // `\n\n` at the head or tail of a literal is NOT a violation. A CLI message is
    // assembled by `+`-concatenation, so the fragment
    // `'Error: … .\n\n' + 'Guidance…'` ends in `\n\n` while rendering exactly one
    // blank line, and nothing visible from one literal distinguishes it from a
    // real trailing pad. The journal's own pad case is decidable because its
    // literals are identified by a source tag — that is T39, below, and it is why
    // that rule is scoped the way it is rather than generalised here.
    id: 'T13 two blank lines in one literal',
    test: (t) => t.includes('\\n\\n\\n'),
  },
  {
    // Both spellings of the whitespace, because `literalsOf` hands back RAW
    // source text: a tab is usually the two-character escape `\t` and only
    // sometimes a real tab. Matching the character alone silently passed the
    // common case — caught by the canary beside this file, not by a run.
    id: 'T35#11 whitespace before a newline',
    test: (t) => /(?:[ \t]|\\t)\\n/.test(t),
  },
  {
    // The journal printer owns the newline (T40): `console.log` appends one, so
    // a literal that pads itself renders a blank line nothing asked for. Scoped
    // to literals HEADED by a source tag (T34) because those are the journal's;
    // a `[dry-run]` prefix mid-document or a `sovrium [config]` usage line is
    // not, and neither carries a pad today.
    id: 'T39 journal literal must not pad itself with a newline',
    test: (t) =>
      /^(?:\\n|\s)*\[[a-z][a-z-]*\]/.test(t) && (t.startsWith('\\n') || t.endsWith('\\n')),
  },
]

/**
 * Rules that read a SOURCE LINE rather than a string literal.
 *
 * One rule needs this, and it is invisible to every literal-level pattern:
 * `'─'.repeat(60)` renders a 60-character rule (T14), but {@link literalsOf}
 * drops every literal whose trimmed length is 1 — the filter that stops
 * `ok: '✓'`, the vocabulary's own definition, from reporting as a line that
 * renders one. So the `'─'` never reaches a test, and the violation is only
 * visible as the CO-OCCURRENCE of a quoted rule character and a `.repeat(`.
 *
 * Two rules live here. The second is the PROGRESS BAR, which T20 bans by its
 * wording: T20 bans a
 * progress bar by its wording, and Sovrium tooling never renders one — not
 * even a static bar that redraws nothing. So `█ ▓ ░` and the partial blocks
 * are banned outright rather than tolerated as "not a rule character".
 *
 * The one place a bar survives is `check-progress.ts`'s generated Markdown
 * (SPEC-PROGRESS.md tables, which no terminal ever sees). It survives because
 * that whole file is in {@link MARKDOWN_GENERATORS}, not because of an
 * exception here — and that is the honest shape: the exemption is already
 * recorded, with its cost, in one place.
 */
const LINE_RULES: readonly {
  readonly id: string
  readonly test: (row: string) => boolean
}[] = [
  {
    id: 'T14 repeated rule character',
    test: (row) => /\.repeat\(/.test(row) && /(['"`])[─━═\-=_*~#](\1)/.test(row),
  },
  {
    // A bar is built the same way a rule is — a one-character literal and a
    // `.repeat(` — so it is invisible to the literal scan for the same reason.
    id: 'T20 progress bar',
    test: (row) => /\.repeat\(/.test(row) && /(['"`])[\u2580-\u259F](\1)/.test(row),
  },
  {
    // §13's no-repeat rule, for the one shape a machine can decide: a journal
    // call whose TAG and whose first word are the same identifier.
    // `journal(tagOf(name), \`${name} passed…\`)` is the form that put
    // `[prettier] Prettier passed in 54.9s` on screen — the tag already named
    // the gate, so the sentence spent its first word saying nothing.
    //
    // Deliberately narrow. It matches only where the SAME expression is both
    // the tag argument and the head of the sentence, which is decidable from
    // one line; whether a hand-written literal repeats its own tag is prose and
    // stays REVIEW ONLY.
    id: '§13 sentence must not repeat its own tag',
    test: (row) =>
      // The tag is either a bare identifier (`tag`) or a one-argument call
      // (`tagOf(name)`); in the second case the SENTENCE interpolates the
      // ARGUMENT, so the backreference has to capture `name`, not `tagOf(name)`.
      /\b(?:journal|printJournal)(?:Error|Warning)?\(\s*(?:[\w$]+\()?\s*([A-Za-z_$][\w$]*)\s*\)?\s*,\s*`\$\{\s*\1\s*\}/.test(
        row
      ),
  },
]

/**
 * The rule ids a single literal trips. Exported for the canary tests beside
 * this file: `runCliVoiceDrift` scans the real repository, so it cannot assert
 * that a rule fires on a crafted violation or stays silent on a legal shape.
 */
export const matchedRuleIds = (text: string): readonly string[] =>
  RULES.filter((rule) => rule.test(text)).map((rule) => rule.id)

/**
 * The line-rule ids one source row trips. Exported for the same reason
 * {@link matchedRuleIds} is.
 */
export const matchedLineRuleIds = (row: string): readonly string[] =>
  LINE_RULES.filter((rule) => rule.test(row)).map((rule) => rule.id)

/** Whether a path is inside a tree the standard binds. */
const isBound = (rel: string): boolean =>
  !rel.endsWith('.test.ts') &&
  !CONTENT_ONLY.has(rel) &&
  !SELF_DESCRIBING.has(rel) &&
  !MARKDOWN_GENERATORS.has(rel) &&
  !UNBOUND_PREFIXES.some((prefix) => rel.startsWith(prefix))

/**
 * One report per file, line and rule. A literal inside a template's `${…}` is
 * read twice — on its own and as part of the template's text — and would
 * otherwise report the same finding twice.
 */
const dedupe = (violations: readonly Violation[]): readonly Violation[] => [
  ...new Map(violations.map((v) => [`${v.file}:${v.line}:${v.rule}`, v])).values(),
]

/**
 * Every violation in one module's source. Exported for the canary tests: the
 * scan over the real tree proves only that the tree is clean, never that a
 * literal shape is read at all.
 */
export const violationsInSource = (rel: string, source: string): readonly Violation[] => {
  const rows = source.split('\n')

  const fromLiterals = literalsOf(source, rel)
    .filter((literal) => !SEARCH_NEEDLES.has(literal.text))
    .flatMap((literal) =>
      RULES.filter((rule) => rule.test(literal.text)).map((rule) => ({
        file: rel,
        line: literal.line,
        rule: rule.id,
        text: literal.text,
      }))
    )

  const fromLines = rows.flatMap((row, index) =>
    isComment(row)
      ? []
      : LINE_RULES.filter((rule) => rule.test(row)).map((rule) => ({
          file: rel,
          line: index + 1,
          rule: rule.id,
          text: row.trim(),
        }))
  )

  return dedupe([...fromLiterals, ...fromLines])
}

const scanTypeScript = (): readonly Violation[] =>
  TS_GLOBS.flatMap((pattern) =>
    [...new Glob(pattern).scanSync(PROJECT_ROOT)]
      .filter(isBound)
      .flatMap((rel) => violationsInSource(rel, readFileSync(join(PROJECT_ROOT, rel), 'utf8')))
  )

/**
 * How much of the bound corpus this run actually looked at.
 *
 * Printed on every run, green or red: a silent green would otherwise be
 * indistinguishable from a glob ({@link TS_GLOBS}) that never reached the tree
 * it was supposed to cover.
 */
export const scanScope = (): string => {
  const scanned = new Set(
    TS_GLOBS.flatMap((pattern) => [...new Glob(pattern).scanSync(PROJECT_ROOT)]).filter(isBound)
  )
  const scripts = [...new Glob('scripts/**/*.ts').scanSync(PROJECT_ROOT)].filter(isBound)
  const pending = scripts.filter((rel) => !scanned.has(rel)).length

  return `${scanned.size} file(s) scanned, ${RULES.length + LINE_RULES.length} rule(s); scripts/ not yet bound: ${pending}`
}

/**
 * `install.sh` obeys the same standard (T36). One extra check it alone can
 * fail: an error that forgets `>&2`.
 *
 * NOT checked: `echo` versus `printf`. The script legitimately uses `echo` to
 * APPEND to a shell rc file, and nothing here can tell that from a terminal
 * write without parsing redirects. It flagged three true negatives on its first
 * run, which is exactly how a check earns a `--skip` flag it never loses.
 */
const scanInstallScript = (): readonly Violation[] => {
  const rel = 'install.sh'
  const rows = readFileSync(join(PROJECT_ROOT, rel), 'utf8').split('\n')

  return rows.flatMap((row, index) => {
    if (isComment(row)) return []
    const at = { file: rel, line: index + 1, text: row.trim() }

    const stream =
      /(printf|echo).*(Error:|Warning:)/.test(row) && !row.includes('>&2')
        ? [{ ...at, rule: 'T38 error/warning must redirect to stderr' }]
        : []

    const literal = row.includes('"') ? row.slice(row.indexOf('"') + 1, row.lastIndexOf('"')) : ''
    const prose = literal
      ? RULES.filter((rule) => rule.test(literal)).map((rule) => ({ ...at, rule: rule.id }))
      : []

    return [...stream, ...prose]
  })
}

export function runCliVoiceDrift(): DriftOutcome {
  const violations = [...scanTypeScript(), ...scanInstallScript()]
  if (violations.length === 0) return { ok: true, report: '' }

  const lines = violations.map((v) => `  ${v.file}:${v.line}  ${v.rule}\n      ${v.text}`)
  return {
    ok: false,
    report: [
      `CLI Voice Drift — ${violations.length} violation(s) of the terminal language:`,
      '',
      ...lines,
      '',
      `  Scope: ${scanScope()}`,
      '  See docs/architecture/patterns/terminal-language.md for each rule.',
    ].join('\n'),
  }
}

if (import.meta.main) {
  const outcome = runCliVoiceDrift()

  console.log(outcome.ok ? `✓ CLI Voice Drift — ${scanScope()}` : outcome.report)
  if (!outcome.ok) process.exit(1)
}
