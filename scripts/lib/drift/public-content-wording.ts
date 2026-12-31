/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `Public Content` rules about what a text SAYS, where the ones in
 * `public-content-rules.ts` are about a value it holds: a link only its author
 * can open, a sentence that says part of the tree is elsewhere, the label of a
 * plan, a path into a folder that left, a note of an assistant's memory given as
 * a source. With them, the French company numbers,
 * which need a checksum rather than a pattern.
 *
 * Pure, and read by the gate it feeds, so no pattern below spells what it
 * refuses as a literal. As in `public-content-rules.ts`, none names something
 * only an insider knows.
 */

import type { PathAllowance, RuleSpec } from './public-content-rules'

/** Between two words of a phrase: a space, or a line break with its comment leader. */
const GAP = String.raw`[\s*/#>]{1,12}`

/** Numbered waves and rounds that are the text's own subject, not a plan of ours. */
export const PROGRAMME_LABEL_ALLOWANCES: readonly PathAllowance[] = [
  {
    prefix: 'docs/user-stories/decisions.md',
    reason: 'the decision log, a dated record by design',
  },
  {
    prefix: 'scripts/baselines/config-corpus/',
    reason: 'a template that invited people in waves, frozen as past releases shipped it',
  },
  {
    prefix: '.claude/skills/impeccable/',
    reason: 'a vendored skill whose interview has numbered rounds',
  },
]

export const WORDING_RULES = {
  'private-link': {
    refuses: 'a link to a claude.ai artifact, conversation or session',
    fix: 'only its author can open it: say what it showed, or cut the sentence.',
    allows: ['any other claude.ai address (sign-in, OAuth client ids, documentation)'],
  },
  'mirror-wording': {
    refuses: 'a sentence that says this tree is a copy, or that part of it is kept elsewhere',
    fix: 'say what is here. A contributor cannot see or follow the rest, so cut it.',
    allows: ['the same words about something other than this repository'],
  },
  'company-number': {
    refuses:
      'a French company number (SIREN, SIRET) or VAT number whose check digits are right, so it may be a real company',
    fix: 'change one digit, so the checksum fails; assert the format, not the number.',
    allows: ['a number that fails its checksum', 'digits no word near them calls a company number'],
  },
  'programme-label': {
    refuses: 'a numbered wave or round, the label of a plan the reader does not have',
    fix: 'state what is true today; the commit says when it became true.',
    allows: PROGRAMME_LABEL_ALLOWANCES.map((row) => `${row.prefix} (${row.reason})`),
  },
  'departed-folder': {
    refuses: 'a path into a folder that left this repository',
    fix: 'point at what replaced it, or cut the sentence; for an example, use an invented app.',
    allows: ['an invented app in an example (`apps/crm/`)'],
  },
  'memory-citation': {
    refuses: "a note of an assistant's memory given as a source, by its id or as a memory",
    fix: 'nobody else can open the note: state the fact, or point at the rule, record or page that holds it.',
    allows: [
      'a sentence about the memory itself (an agent keeps none; how a tool loads it)',
      "the product's own agent memory, and memory in the sense of RAM",
    ],
  },
} as const satisfies Readonly<Record<string, RuleSpec>>

export type WordingRuleId = keyof typeof WORDING_RULES
export interface WordingMatch {
  readonly rule: WordingRuleId
  readonly index: number
}

const all = (rule: WordingRuleId, text: string, pattern: RegExp): readonly WordingMatch[] =>
  [...text.matchAll(pattern)].map((match) => ({ rule, index: match.index }))

const allowed = (path: string, rows: readonly PathAllowance[]): boolean =>
  rows.some((row) => path.startsWith(row.prefix))

const PRIVATE_LINK =
  /claude\.ai\/(?:(?:code\/|public\/)?artifacts?|code\/session|code|chat|share|project)[/_][\w-]{8,}/g

const MIRROR_WORDING = new RegExp(
  String.raw`(?:filtered|public)${GAP}mirror|not${GAP}present${GAP}here|(?:kept|held|maintained)${GAP}outside${GAP}this${GAP}repository|never${GAP}leaves${GAP}(?:this|the)${GAP}(?:mono)?repo(?:sitory)?\b|maintained${GAP}privately`,
  'gi'
)

/**
 * `{{round 2.5 1}}` is a template helper, `rounds 10 to 59 seconds` a verb and
 * `round > 0` a loop counter: none is a label.
 */
const PROGRAMME_LABEL = new RegExp(
  String.raw`(?<!\{\{ {0,2})\b(?:waves?|round)(?!\s*[<>=])${GAP}\d+[a-z]?\b`,
  'gi'
)

const DEPARTED_FOLDER = /(?<![\w/.~@-])(?:apps\/(?:admin|docs|website)(?![\w-])|docs\/archive\/)/g

/**
 * The four ways a note was cited: a wiki link to its id, its id beside the word
 * memory, a memory of ours named as where a statement comes from, and the bare
 * id. A bare id needs four words or more and no quote or slash before it, so a
 * column or a schema key is not one. Case counts: an id is in lower case, a
 * `REFERENCE_…` constant is not.
 */
const NOTE_KIND = '(?:feedback|project|reference|user)'
const MEMORY_CITATION = new RegExp(
  String.raw`\[\[${NOTE_KIND}[_-][\w-]+\]\]` +
    String.raw`|\b[Mm]emor(?:y|ies)(?:${GAP}(?:entry|note))?:?${GAP}\x60?${NOTE_KIND}[_-][a-z0-9]` +
    String.raw`|\b(?:[Ss]ee|[Pp]er|(?:[Dd]ocumented|[Rr]ecorded|[Nn]oted)${GAP}in)${GAP}(?:project|private|auto)[ -]memory\b(?:${GAP}\x60${NOTE_KIND}[\w-]*)?` +
    String.raw`|\((?:project|user)${GAP}memory[:)]|\bin${GAP}user${GAP}memory\)` +
    String.raw`|(?<![\w/"'])(?:feedback|reference)_[a-z0-9]+(?:_[a-z0-9]+){2,}`,
  'g'
)

// ---------------------------------------------------------------------------
// French company numbers
// ---------------------------------------------------------------------------

const DIGIT_GAP = String.raw`[ .\u00a0\u202f]?`
/** Nine digits (SIREN), or fourteen (SIRET), grouped or not, and no digit on either side. */
const COMPANY_NUMBER = new RegExp(
  String.raw`(?<!\d|\d[ .,-])\d{3}${DIGIT_GAP}\d{3}${DIGIT_GAP}\d{3}(?:${DIGIT_GAP}\d{5})?(?!\d|${DIGIT_GAP}\d)`,
  'g'
)
const VAT_NUMBER = /\bFR ?(\d{2}) ?(\d{3} ?\d{3} ?\d{3})(?! ?\d)/g
/** What says that nine digits are a company and not an amount or a row id. */
const COMPANY_WORD = /siren|siret|\brcs\b|company[ _-]?number|immatricul/i
const COMPANY_WORD_REACH = 80

const digitsOf = (value: string): string => value.replace(/\D/g, '')

/** The check digit of a SIREN and of a SIRET. Pure. */
export const passesLuhn = (digits: string): boolean =>
  [...digits].toReversed().reduce((sum, digit, index) => {
    const value = Number(digit) * (index % 2 === 0 ? 1 : 2)
    return sum + (value > 9 ? value - 9 : value)
  }, 0) %
    10 ===
  0

const isCompanyNumber = (digits: string): boolean =>
  !/^(\d)\1+$/.test(digits.slice(0, 9)) &&
  passesLuhn(digits.slice(0, 9)) &&
  (digits.length === 9 || passesLuhn(digits))

const companyMatches = (text: string): readonly WordingMatch[] => {
  const numbers = COMPANY_WORD.test(text)
    ? [...text.matchAll(COMPANY_NUMBER)].filter(
        (match) =>
          isCompanyNumber(digitsOf(match[0])) &&
          COMPANY_WORD.test(text.slice(Math.max(0, match.index - COMPANY_WORD_REACH), match.index))
      )
    : []
  const vat = [...text.matchAll(VAT_NUMBER)].filter(
    (match) => (12 + 3 * (Number(digitsOf(match[2] ?? '')) % 97)) % 97 === Number(match[1])
  )
  return [...numbers, ...vat].map((match) => ({ rule: 'company-number', index: match.index }))
}

/** Every finding of these rules in one text. Pure. */
export const wordingMatches = (path: string, text: string): readonly WordingMatch[] => [
  ...(text.includes('claude.ai/') ? all('private-link', text, PRIVATE_LINK) : []),
  ...all('mirror-wording', text, MIRROR_WORDING),
  ...companyMatches(text),
  ...(allowed(path, PROGRAMME_LABEL_ALLOWANCES)
    ? []
    : all('programme-label', text, PROGRAMME_LABEL)),
  ...all('departed-folder', text, DEPARTED_FOLDER),
  ...all('memory-citation', text, MEMORY_CITATION),
]
