/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  literalsOf,
  matchedLineRuleIds,
  matchedRuleIds,
  violationsInSource,
} from './check-cli-voice'

/**
 * Canaries for the rules `runCliVoiceDrift` cannot exercise. That function
 * scans the real repository, so a green run proves only that the tree is
 * clean — never that a rule would fire on a violation, nor that it stays
 * silent on the legal shape it sits next to. Each rule below therefore gets
 * both directions.
 */

/** Whether `text` trips the rule whose id starts with `id`. */
const trips = (id: string, text: string): boolean =>
  matchedRuleIds(text).some((rule) => rule.startsWith(id))

describe('the harness itself', () => {
  test('an established rule still fires — silence below is not vacuous', () => {
    expect(trips('T35#1', 'Server ready!')).toBe(true)
  })

  test('a clean line trips nothing at all', () => {
    expect(matchedRuleIds('Server ready in 320ms')).toEqual([])
  })
})

describe('T13 — two blank lines in one literal', () => {
  test('fires on the tripled newline, which is two blank lines outright', () => {
    expect(trips('T13', 'Error: nothing was written.\\n\\n\\nRun sovrium init.')).toBe(true)
  })

  test('stays silent on ONE blank line — that is the required T16 separator', () => {
    expect(trips('T13', 'Error: nothing was written.\\n\\nRun sovrium init.')).toBe(false)
  })

  test('stays silent on a trailing pair — a concatenated fragment, not a pad', () => {
    // `'Error: … .\n\n' + 'Guidance…'` renders exactly one blank line. Anchoring
    // the pair to the tail flagged 15 legal literals and was reverted; this
    // test is what stops it coming back.
    expect(trips('T13', 'Error: no password provided.\\n\\n')).toBe(false)
  })
})

describe('T35#11 — whitespace before a newline', () => {
  test('fires on a trailing space', () => {
    expect(trips('T35#11', 'Server ready in 320ms \\n')).toBe(true)
  })

  test('fires on a trailing tab', () => {
    expect(trips('T35#11', 'Server ready in 320ms\\t\\n')).toBe(true)
  })

  test('stays silent when the newline follows the last word', () => {
    expect(trips('T35#11', 'Server ready in 320ms\\n')).toBe(false)
  })
})

describe('T39 — a journal literal must not pad itself with a newline', () => {
  test('fires on a leading newline', () => {
    expect(trips('T39', '\\n  [watch] Config changed — reloading…')).toBe(true)
  })

  test('fires on a trailing newline', () => {
    expect(trips('T39', '  [watch] Server reloaded in 247ms\\n')).toBe(true)
  })

  test('fires on a hyphenated tag', () => {
    expect(trips('T39', '[search-index] Rebuild failed\\n')).toBe(true)
  })

  test('stays silent on the journal line the standard specifies', () => {
    expect(trips('T39', '[watch] Server reloaded in 247ms')).toBe(false)
  })

  test('stays silent on an untagged literal that pads itself', () => {
    // Out of scope by design: only a tag identifies a line as the journal's,
    // and a banner literal legitimately carries its own blank lines.
    expect(trips('T39', '\\nSovrium v0.24.0\\n')).toBe(false)
  })

  test('stays silent on a bracket that is a placeholder, not a source tag', () => {
    // `sovrium [config]` in the help document — the bracket is not at the head.
    expect(trips('T39', '  sovrium start [config]        Start the server\\n')).toBe(false)
  })
})

describe('T8 — the blind spot that let ✅ and ❌ through', () => {
  test('fires on the check-mark emoji, which is NOT the legal glyph', () => {
    // U+2705, not U+2713: it is below the emoji plane, so the rule names its
    // range.
    expect(trips('T8', '✅ All quality checks passed')).toBe(true)
  })

  test('fires on the cross-mark emoji', () => {
    expect(trips('T8', '❌ Quality checks failed: ESLint')).toBe(true)
  })

  test('fires on the emoji presentation of the warning sign', () => {
    // `⚠️` is U+26A0 U+FE0F. The BARE U+26A0 is the legal glyph, so the
    // variation selector is the whole difference.
    expect(trips('T8', '⚠️  Stopping checks due to Prettier failure')).toBe(true)
  })

  test('stays silent on the bare warning sign, which is legal', () => {
    expect(trips('T8', '⚠ Email sending disabled — SMTP not configured')).toBe(false)
  })

  test('stays silent on the legal check mark, mid-range though it sits', () => {
    // U+2713 is inside U+2700-U+27BF, so the range has to be written around it.
    expect(trips('T8', '✓ Database: SQLite (./.sovrium/database.db)')).toBe(false)
  })

  test('stays silent on the legal locator arrow', () => {
    expect(trips('T8', '→ http://localhost:3000')).toBe(false)
  })

  test('fires on a block element rendered into a literal', () => {
    // The line rule below catches `'█'.repeat(n)`; this catches a bar that was
    // written out rather than built.
    expect(trips('T8', '  [████████░░░░░░░░░░░░] 40%')).toBe(true)
  })
})

describe('T14 — rule and frame runs', () => {
  test('fires on an ASCII banner underline', () => {
    expect(trips('T14 rule or frame run', '======================')).toBe(true)
  })

  test('fires on a hard-coded box-drawing run', () => {
    expect(trips('T14 rule or frame run', '────────────────')).toBe(true)
  })

  test('fires on a delimiter wrapping a name', () => {
    expect(trips('T14 rule or frame run', '──── Design Token Drift ────')).toBe(true)
  })

  test('stays silent on a YAML front-matter fence', () => {
    expect(trips('T14 rule or frame run', '---')).toBe(false)
  })

  test('stays silent on an ordinary long flag', () => {
    expect(trips('T14 rule or frame run', 'Run bun run quality --skip-e2e')).toBe(false)
  })
})

describe('T14 — a repeated rule character, which no literal rule can see', () => {
  test('fires on a repeated box-drawing character', () => {
    // `literalsOf` drops every 1-character literal, so `'─'` never reaches a
    // literal rule. Only the source LINE shows the violation.
    expect(matchedLineRuleIds("  const sep = '─'.repeat(50)")).toContain(
      'T14 repeated rule character'
    )
  })

  test('fires on a repeated ASCII equals', () => {
    expect(matchedLineRuleIds("      yield* Effect.log('='.repeat(50))")).toContain(
      'T14 repeated rule character'
    )
  })

  test('fires on a defaulted separator parameter', () => {
    expect(
      matchedLineRuleIds(
        "      separator: (char = '─', length = 80) => Effect.log(char.repeat(length)),"
      )
    ).toContain('T14 repeated rule character')
  })

  test('FIRES on a progress bar — T20 bans one outright', () => {
    // `check-progress.ts` builds a bar into its generated Markdown; T20 bans a
    // progress bar by its WORDING, and a static bar that redraws nothing is
    // still a bar, so the character class covers U+2580-U+259F and the
    // Markdown case is carried by the file-level MARKDOWN_GENERATORS
    // exemption instead — one recorded gap rather than two.
    expect(matchedLineRuleIds("  const bar = '█'.repeat(filled) + '░'.repeat(rest)")).toContain(
      'T20 progress bar'
    )
  })

  test('fires on a partial block, not only the full one', () => {
    expect(matchedLineRuleIds("  const bar = '▉'.repeat(filled)")).toContain('T20 progress bar')
  })

  test('a bar is not reported as a RULE — the two ids stay distinct', () => {
    // `─` is a rule (T14) and `█` is a bar (T20). Conflating them would make a
    // failure report name the wrong rule and send the reader to the wrong
    // paragraph of the standard.
    expect(matchedLineRuleIds("  const bar = '█'.repeat(filled)")).not.toContain(
      'T14 repeated rule character'
    )
    expect(matchedLineRuleIds("  const sep = '─'.repeat(50)")).not.toContain('T20 progress bar')
  })

  test('stays silent on an ordinary repeat of a word', () => {
    expect(matchedLineRuleIds("  const pad = ' '.repeat(indent)")).toEqual([])
  })
})

describe('§13 — a journal sentence must not repeat its own tag', () => {
  test('fires when the tag expression opens the sentence', () => {
    // The exact shape that printed `[prettier] Prettier passed in 54.9s`.
    expect(
      matchedLineRuleIds('      yield* journal(tagOf(name), `${name} passed in ${d}`)')
    ).toContain('§13 sentence must not repeat its own tag')
  })

  test('fires on the raw printer too', () => {
    expect(
      matchedLineRuleIds('        printJournalError(tag, `${tag} failed in ${d}.`)')
    ).toContain('§13 sentence must not repeat its own tag')
  })

  test('stays silent once the sentence names the WORK instead', () => {
    expect(matchedLineRuleIds('      yield* journal(tagOf(name), `Passed in ${d}`)')).toEqual([])
    expect(matchedLineRuleIds('      yield* journal(tagOf(name), `${gateWork(name)}…`)')).toEqual(
      []
    )
  })

  test('stays silent when the sentence merely interpolates something else', () => {
    // `[watch] Server reloaded in 247ms` is the product's own legal shape: the
    // tag is the actor, the subject is the object it acted on.
    expect(
      matchedLineRuleIds("  printJournal('watch', `Server reloaded in ${formatDuration(ms)}`)")
    ).toEqual([])
  })
})

describe('literals are read off the AST — a multi-line template is one literal', () => {
  // A banned rule on the THIRD line of a backtick literal. The per-line regex
  // this reader replaced split the source first, so this literal never reached
  // a rule at all.
  const multiLine = [
    'export const banner = `Sovrium',
    'ready in ${ms}ms',
    '──────────── Section ────────────',
    'done`',
  ].join('\n')

  test('a box-drawing run on line 3 of a template literal is reported on line 3', () => {
    const found = violationsInSource('src/cli/probe.ts', multiLine)
    expect(found.map((v) => [v.line, v.rule])).toContainEqual([3, 'T14 box drawing'])
    expect(found.every((v) => v.line === 3)).toBe(true)
  })

  test('a filler adverb inside a multi-line template is reported', () => {
    const source = 'const m = `Line one\nThe server stopped successfully.\n`'
    expect(violationsInSource('src/cli/probe.ts', source).map((v) => v.rule)).toEqual([
      'T35#6 filler adverb',
    ])
  })

  test('each physical line of the literal is its own text, with its own line number', () => {
    expect(literalsOf(multiLine).map((l) => l.line)).toEqual([1, 2, 3, 4])
  })

  test('a comment is never a literal, even when it quotes a banned string', () => {
    const source = "// prints 'Done successfully!'\n/* `──── rule ────` */\nconst ok = 'clean'"
    expect(violationsInSource('src/cli/probe.ts', source)).toEqual([])
  })

  test('a literal inside an interpolation is reported once, not twice', () => {
    const source = "const m = `Status: ${flag ? 'Saved successfully' : 'Kept'}`"
    expect(violationsInSource('src/cli/probe.ts', source)).toHaveLength(1)
  })

  test('a single-glyph literal stays the vocabulary definition, not a finding', () => {
    expect(violationsInSource('src/cli/probe.ts', "const GLYPH = { ok: '✓' }")).toEqual([])
  })
})
