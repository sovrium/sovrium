#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Temp Directory Prefix Drift: every temporary directory this repository
 * creates under the system temp root is named `sovrium-…`.
 *
 * A machine that is kept between runs (a laptop, a self-hosted runner) finds
 * Sovrium's leftovers by that prefix. A test that calls `mkdtemp(join(tmpdir(),
 * 'chart-palette-'))` and is killed before its cleanup runs leaves a directory
 * no sweep matches.
 *
 * ## The rule
 *
 * A `mkdtemp`/`mkdtempSync` call whose path is `join(tmpdir(), <name>)` (or
 * `path.join(os.tmpdir(), …)`, or a template literal beginning `${tmpdir()}/`)
 * must spell `<name>` as a string or template literal starting `sovrium-`. A
 * name the gate cannot read, such as a variable holding the prefix, fails too:
 * move the `sovrium-` into the literal at the call. A temp directory created
 * INSIDE another directory (`join(runDir, 'db-')`) is not under the temp root
 * and is not read.
 *
 * Read off the parsed file, so a call in a comment or a string is never one.
 * No ignore list and no baseline.
 *
 * Usage:
 *   bun run scripts/drift/check-tmp-prefix.ts
 *
 * Exit codes: 0 every call is prefixed, 1 otherwise.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, toRepoRelative, walkSync } from '../lib/drift/walk'
import { parseModule } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

/** The prefix the runner sweeps match. */
const TMP_PREFIX = 'sovrium-'

/** The trees the gate reads. */
const TREES = ['src', 'scripts', 'specs'] as const

interface Finding {
  readonly file: string
  readonly line: number
  readonly call: string
}

const calleeName = (callee: ts.Expression): string | undefined => {
  if (ts.isIdentifier(callee)) return callee.text
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text
  return undefined
}

const isMkdtemp = (call: ts.CallExpression): boolean => {
  const name = calleeName(call.expression)
  return name === 'mkdtemp' || name === 'mkdtempSync'
}

/** `tmpdir()` or `os.tmpdir()`. */
const isTmpdirCall = (node: ts.Expression): boolean =>
  ts.isCallExpression(node) && calleeName(node.expression) === 'tmpdir'

/** The literal head of a string or template literal; `undefined` when it has none. */
const literalHead = (node: ts.Expression): string | undefined => {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (ts.isTemplateExpression(node)) return node.head.text
  return undefined
}

/**
 * The verdict on one `mkdtemp` argument: `'ok'`, `'unprefixed'`, or
 * `'not-temp-root'` when the directory is created somewhere else.
 */
const classifyArgument = (arg: ts.Expression): 'ok' | 'unprefixed' | 'not-temp-root' => {
  // join(tmpdir(), name) / path.join(os.tmpdir(), name)
  if (ts.isCallExpression(arg) && calleeName(arg.expression) === 'join') {
    const [parent, name] = arg.arguments
    if (parent === undefined || !isTmpdirCall(parent)) return 'not-temp-root'
    if (arg.arguments.length !== 2 || name === undefined) return 'unprefixed'
    return literalHead(name)?.startsWith(TMP_PREFIX) === true ? 'ok' : 'unprefixed'
  }
  // `${tmpdir()}/name`
  if (ts.isTemplateExpression(arg) && arg.head.text === '') {
    const [first] = arg.templateSpans
    if (first === undefined || !isTmpdirCall(first.expression)) return 'not-temp-root'
    return first.literal.text.replace(/^[/\\]/, '').startsWith(TMP_PREFIX) &&
      arg.templateSpans.length === 1
      ? 'ok'
      : 'unprefixed'
  }
  // A bare string or an identifier: a relative path or a prefix the gate cannot
  // read. A literal is a path relative to the cwd, not the temp root.
  if (literalHead(arg) !== undefined) return 'not-temp-root'
  return 'unprefixed'
}

/** Every unprefixed temp-root `mkdtemp` in one file. */
export const findUnprefixed = (path: string, text: string): readonly Finding[] => {
  if (!text.includes('mkdtemp')) return []
  const sourceFile = parseModule(path, text)
  const findings: Finding[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && isMkdtemp(node)) {
      const [arg] = node.arguments
      if (arg === undefined || classifyArgument(arg) === 'unprefixed') {
        findings.push({
          file: path,
          line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
          call: node.getText(sourceFile).replace(/\s+/g, ' '),
        })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return findings
}

/** Every `.ts`/`.tsx` of the three trees, generated payloads excluded. */
const collectSources = (root: string = REPO_ROOT): readonly string[] =>
  TREES.flatMap((tree) =>
    walkSync({ root: join(root, tree), extensions: ['.ts', '.tsx'] }).filter(
      (absolute) => !absolute.endsWith('.generated.ts')
    )
  )

const CANARIES: readonly Canary<string>[] = [
  {
    name: 'an unprefixed name under tmpdir()',
    input: "mkdtempSync(join(tmpdir(), 'chart-palette-'))\n",
    expect: 'flag',
    why: 'the call shape stopped matching, so every unprefixed directory passes.',
  },
  {
    name: 'a prefix held in a variable',
    input: 'await mkdtemp(join(os.tmpdir(), prefix))\n',
    expect: 'flag',
    why: 'an unreadable name is passing as prefixed.',
  },
  {
    name: 'an unprefixed `${tmpdir()}/` template',
    input: 'mkdtempSync(`${tmpdir()}/sweep-`)\n',
    expect: 'flag',
    why: 'the template-literal form is no longer read.',
  },
  {
    name: 'a prefixed template with an interpolated id',
    input: 'await mkdtemp(join(tmpdir(), `sovrium-${id}-`))\n',
    expect: 'silent',
    why: 'a literal head is no longer recognised, so every prefixed template fails.',
  },
  {
    name: 'a directory nested under another one',
    input: "await mkdtemp(join(runDir, 'db-'))\n",
    expect: 'silent',
    why: 'a directory outside the temp root is being held to the temp-root prefix.',
  },
  {
    name: 'the call inside a string',
    input: 'export const a = "mkdtempSync(join(tmpdir(), \'x-\'))"\n',
    expect: 'silent',
    why: 'the scan is reading text, not calls.',
  },
]

/** A floor on the `.ts`/`.tsx` files of the three trees. */
const MIN_FILES = 5000

interface RunOptions {
  readonly files?: readonly string[]
}

export const runTmpPrefixDrift = (options: RunOptions = {}): DriftOutcome => {
  runCanaries(
    'check-tmp-prefix',
    CANARIES,
    (input) => findUnprefixed('canary.ts', input).length > 0
  )

  const files = options.files ?? collectSources()
  if (options.files === undefined) {
    assertFloor({
      check: 'check-tmp-prefix',
      name: '`.ts`/`.tsx` file(s) under src/, scripts/ and specs/',
      actual: files.length,
      min: MIN_FILES,
      why: 'the walk lost a tree, and an empty corpus has no call to refuse.',
    })
  }

  const findings = files.flatMap((absolute) =>
    findUnprefixed(toRepoRelative(absolute), readFileSync(absolute, 'utf8'))
  )

  censusLine('tmp-prefix', [
    `read ${files.length} file(s) under ${TREES.join('/, ')}/`,
    `${findings.length} unprefixed temp-root mkdtemp call(s)`,
    'not covered: Bun.$`mktemp`, a temp root other than tmpdir(), directories made with mkdir',
  ])

  if (findings.length === 0) return { ok: true, report: '' }
  return {
    ok: false,
    report: [
      `${findings.length} temp director(y/ies) created under the temp root without the \`${TMP_PREFIX}\` prefix:`,
      ...findings.map((f) => `  ${f.file}:${f.line}  ${f.call}`),
      '',
      `  The runner sweeps find leftovers by \`${TMP_PREFIX}*\`. Start the name with it, as a literal`,
      `  at the call: join(tmpdir(), '${TMP_PREFIX}<name>-'), or a template \`${TMP_PREFIX}\${id}-\`.`,
    ].join('\n'),
  }
}

if (import.meta.main) {
  const outcome = runTmpPrefixDrift()
  if (outcome.report !== '') printStderr(outcome.report)
  else console.log('Temp Directory Prefix Drift — every temp-root mkdtemp is named sovrium-*')
  process.exit(outcome.ok ? 0 : 1)
}
