#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Type-Only Allowance Truth — an allowance in `eslint/boundaries.config.ts`
 * whose comment says "type-only" is one the plugin holds to type imports.
 *
 * ## Why this check exists
 *
 * A comment that says "type-only" reads as a narrow, already-spent permission, while
 * an allowance with no `kind` admits any import.
 *
 * The plugin CAN hold the claim: an allowance with `dependency: { kind: 'type'
 * }` refuses a value import. So the contract is that the comment and the
 * mechanism agree: a comment that says "type-only" sits on an allowance whose
 * rule says `kind: 'type'`, and a mixed allowance says what it is instead.
 *
 * ## The contract
 *
 * On the AST of `eslint/boundaries.config.ts`, for every entry of an
 * `allow.to` array (a `t('…')` / `fileType('…')` call or a spread):
 *
 *   - its CLAIM is the token `type-only` (any case, hyphen or space) in a
 *     comment attached to that entry: the comment block directly above it,
 *     or a `//` comment after it on the same line;
 *   - an entry with a claim must sit in an `allow` object whose `dependency`
 *     is `{ kind: 'type' }`.
 *
 * ENFORCING, no ignore list and no baseline. **Fix**: move the allowance to a
 * rule of its own with `dependency: { kind: 'type' }` (the plugin then refuses
 * a value import), or say in the comment which sites import by value.
 *
 * Not covered: a comment on a whole RULE object (the long notes above a
 * `{ from, allow }` block discuss type-only edges in prose, often to say why a
 * rule is NOT one), and whether a `kind: 'type'` allowance is used at all.
 * Skip flag: `--skip-type-only-allowances`.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import { parseModule, visitAll } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

const TAG = 'Type-Only Allowance Truth'
const CHECK = 'check-type-only-allowances'

/** The config the check reads, repo-relative. */
export const CONFIG_PATH = 'eslint/boundaries.config.ts'

const CLAIM = /\btype[- ]only\b/i

export interface AllowanceScan {
  /** `allow.to` entries visited. */
  readonly entries: number
  /** Entries carrying a claim. */
  readonly claims: number
  /** One line per claim the mechanism does not hold. */
  readonly failures: readonly string[]
}

const propertyNamed = (
  object: ts.ObjectLiteralExpression,
  name: string
): ts.PropertyAssignment | undefined =>
  object.properties.find(
    (property): property is ts.PropertyAssignment =>
      ts.isPropertyAssignment(property) &&
      (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
      property.name.text === name
  )

/** Whether an `allow` object carries `dependency: { kind: 'type' }`. */
const holdsTypeKind = (allow: ts.ObjectLiteralExpression): boolean => {
  const dependency = propertyNamed(allow, 'dependency')?.initializer
  if (dependency === undefined || !ts.isObjectLiteralExpression(dependency)) return false
  const kind = propertyNamed(dependency, 'kind')?.initializer
  return kind !== undefined && ts.isStringLiteralLike(kind) && kind.text === 'type'
}

/** The comments attached to one array entry: the block above it and the rest of its line. */
const attachedComments = (text: string, entry: ts.Node, nextStart: number): string => {
  const fullStart = entry.getFullStart()
  // A comment on the line the previous entry ends is THAT entry's, not this one's.
  const leading = (ts.getLeadingCommentRanges(text, fullStart) ?? []).filter((range) =>
    text.slice(fullStart, range.pos).includes('\n')
  )
  const lineEnd = text.indexOf('\n', entry.end)
  const tailEnd = Math.min(lineEnd === -1 ? text.length : lineEnd, nextStart)
  const trailing = text.slice(entry.end, tailEnd)
  return [...leading.map((range) => text.slice(range.pos, range.end)), trailing].join('\n')
}

const entryLabel = (sf: ts.SourceFile, entry: ts.Node): string => {
  const line = sf.getLineAndCharacterOfPosition(entry.getStart(sf)).line + 1
  return `${CONFIG_PATH}:${line} ${entry.getText(sf).replaceAll(/\s+/g, ' ')}`
}

/** Scan one config text. Pure: the canaries call it on inline sources. */
export const scanAllowances = (text: string, path = CONFIG_PATH): AllowanceScan => {
  const sf = parseModule(path, text)
  let entries = 0
  let claims = 0
  const failures: string[] = []
  visitAll(sf, (node) => {
    if (!ts.isObjectLiteralExpression(node)) return
    const allow = propertyNamed(node, 'allow')?.initializer
    if (allow === undefined || !ts.isObjectLiteralExpression(allow)) return
    const to = propertyNamed(allow, 'to')?.initializer
    if (to === undefined || !ts.isArrayLiteralExpression(to)) return
    const typeKind = holdsTypeKind(allow)
    to.elements.forEach((entry, index) => {
      entries += 1
      const next = to.elements[index + 1]
      const comments = attachedComments(text, entry, next?.getStart(sf) ?? to.end)
      if (!CLAIM.test(comments)) return
      claims += 1
      if (!typeKind) {
        failures.push(
          `${entryLabel(sf, entry)}: its comment says type-only, but its rule admits value imports — ` +
            "move it to a rule with `dependency: { kind: 'type' }`, or name the value sites in the comment"
        )
      }
    })
  })
  return { entries, claims, failures }
}

const probe = (allow: string): string =>
  `export default [{ rules: { 'boundaries/dependencies': ['error', { rules: [\n  { from: [t('a')], allow: ${allow} },\n] }] } }]\n`

export const CANARIES: readonly Canary<string>[] = [
  {
    name: 'a trailing type-only comment on a value allowance',
    input: probe("{ to: [t('b'), // type-only: names a parameter\n t('c')] }"),
    expect: 'flag',
    why: 'A same-line claim is no longer read, which is how two of the three false claims were written.',
  },
  {
    name: 'a comment block above a value allowance',
    input: probe("{ to: [\n // MEASURED, and TYPE-ONLY at every site\n t('b')] }"),
    expect: 'flag',
    why: 'A leading block is no longer attached to its entry, which is how the third false claim was written.',
  },
  {
    name: 'a claim on an allowance held to type imports',
    input: probe("{ to: [t('b')], // type-only\n dependency: { kind: 'type' } }"),
    expect: 'silent',
    why: 'The mechanism is no longer recognised, so every true claim fails and the check gets switched off.',
  },
  {
    name: 'a comment that names value sites without the claim',
    input: probe("{ to: [t('b'), // value imports at x.ts:1\n] }"),
    expect: 'silent',
    why: 'The claim matcher reads any comment as a claim, so an honest note fails.',
  },
]

const flags = (text: string): boolean => scanAllowances(text, 'probe.ts').failures.length > 0

export const evaluate = (scan: AllowanceScan): DriftOutcome => {
  const summary = `${TAG}: ${scan.claims} type-only claim(s) over ${scan.entries} allowance(s), all held by \`dependency: { kind: 'type' }\`.`
  return scan.failures.length === 0
    ? { ok: true, report: summary }
    : {
        ok: false,
        report: [
          `${TAG}: ${scan.failures.length} claim(s) the plugin does not hold:`,
          '',
          ...scan.failures.map((failure) => `  ${failure}`),
          '',
          '  A comment that says type-only must be true by construction: the plugin refuses a',
          '  value import only under `dependency: { kind: "type" }` (docs/architecture/quality-gates.md).',
        ].join('\n'),
      }
}

export const runTypeOnlyAllowances = (root = REPO_ROOT): DriftOutcome => {
  runCanaries(CHECK, CANARIES, flags)
  const scan = scanAllowances(readFileSync(join(root, CONFIG_PATH), 'utf8'))
  assertFloors([
    {
      check: CHECK,
      name: `allow.to entries in ${CONFIG_PATH}`,
      actual: scan.entries,
      // A floor.
      min: 150,
      why: 'The AST walk stopped finding the allowances, so "every claim is held" would hold over nothing.',
    },
  ])
  censusLine(TAG, [
    `${scan.entries} allowance(s) read, ${scan.claims} claim(s)`,
    canaryCensus(CANARIES),
    'not covered: comments on a whole rule object, and whether a type allowance is used',
  ])
  return evaluate(scan)
}

if (import.meta.main) {
  const outcome = runTypeOnlyAllowances()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
