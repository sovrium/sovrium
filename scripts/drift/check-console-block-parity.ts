#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Console Block Parity — gate 10 of the shadcn parity migration (ADR-045),
 * on Chart Palette Drift's "held copies" model.
 *
 * The operator console installs library blocks as literal copies (it may not
 * import `src/library/**`). Each copy registered in
 * `scripts/lib/drift/console-block-copies.ts` is held to its block:
 *
 *   (a) MARKER  — one of the copy's file's marker lines (a file holding several
 *       copies carries one per copy) is
 *       `// sovrium-library: block/<slug>@<version>#<sha256-12>` matching its
 *       row. The `sovrium-library:` prefix is the one `library-wire.ts` writes
 *       as `# sovrium-library: …` into installed YAML, so {@link MARKER} reads
 *       both trees.
 *   (b) LITERAL — the registered export is an object literal throughout; a
 *       spread, a call or an identifier THROWS (a copy the reader cannot read
 *       was never compared).
 *   (c) SHAPE   — the copy and the block's build (or the subtree a row's
 *       `at` names, for a copy of PART of a block) are decoded to trees and
 *       compared with the row's binding paths DROPPED on both sides (a key at
 *       a binding path may sit on one side only; see {@link maskBindings}).
 *   (d) CURRENT — the block's masked build still hashes to the row's hash; a
 *       difference means the block moved upstream: re-install with
 *       `sovrium library add --update` and re-register.
 *
 * FLOOR: an empty registry THROWS (≥ 1 copy); the gate never passes on a
 * registry that holds nothing.
 *
 * `--list` prints the registry. Skip flag: `--skip-console-block-parity`.
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import ts from 'typescript'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { loadCatalogue } from '@/library/manifest/catalogue'
import { CONSOLE_BLOCK_COPIES, type ConsoleBlockCopy } from '../lib/drift/console-block-copies'
import { REPO_ROOT } from '../lib/drift/walk'
import { fail, findConstInitializer, parseModule, unwrapExpression } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'
import type { LibraryEntry, LibraryParam, LibraryParamValue } from '@/library/manifest/define'

/** One regex for both trees: `// …` in a console TS copy, `# …` in installed YAML. */
export const MARKER =
  /^(?:\/\/|#) sovrium-library: block\/([a-z0-9-]+)@([0-9A-Za-z.+-]+)(?:#([0-9a-f]{12}))?$/m

export type Tree =
  string | number | boolean | null | readonly Tree[] | { readonly [k: string]: Tree }

/** Read an object/array literal into a tree; anything else throws. */
export const literalToTree = (node: ts.Expression, where: string): Tree => {
  const n = unwrapExpression(node)
  if (ts.isStringLiteralLike(n)) return n.text
  if (ts.isNumericLiteral(n)) return Number(n.text)
  if (n.kind === ts.SyntaxKind.TrueKeyword) return true
  if (n.kind === ts.SyntaxKind.FalseKeyword) return false
  if (n.kind === ts.SyntaxKind.NullKeyword) return null
  if (ts.isPrefixUnaryExpression(n) && ts.isNumericLiteral(n.operand))
    return -Number(n.operand.text)
  if (ts.isArrayLiteralExpression(n)) {
    return n.elements.map((element, i) =>
      ts.isSpreadElement(element)
        ? fail(`${where}[${i}] is a spread, not a literal`)
        : literalToTree(element, `${where}[${i}]`)
    )
  }
  if (ts.isObjectLiteralExpression(n)) {
    const out: Record<string, Tree> = {}
    for (const property of n.properties) {
      if (!ts.isPropertyAssignment(property))
        return fail(`${where}: a member is not \`key: value\``)
      const { name } = property
      const key =
        ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)
          ? name.text
          : fail(`${where}: a computed key`)
      out[key] = literalToTree(property.initializer, `${where}.${key}`)
    }
    return out
  }
  return fail(`${where} is not a literal (${ts.SyntaxKind[n.kind]})`)
}

/**
 * The `.json` module a default import binds to `name` in `source`, as a
 * repo-relative path, or `undefined` when `name` is not such an import.
 */
const jsonDefaultImport = (source: ts.SourceFile, file: string, name: string): string | undefined =>
  source.statements
    .filter(ts.isImportDeclaration)
    .filter((d) => d.importClause?.name?.text === name && ts.isStringLiteral(d.moduleSpecifier))
    .map((d) => (d.moduleSpecifier as ts.StringLiteral).text)
    .filter((specifier) => specifier.startsWith('.') && specifier.endsWith('.json'))
    .map((specifier) => join(dirname(file), specifier))[0]

/** A JSON value read as a tree: JSON holds nothing a literal could not. */
const jsonToTree = (value: unknown): Tree => value as Tree

/**
 * Read the registered export of a console copy as a tree. Throws on any
 * non-literal — with ONE exception: an export whose value is a default import
 * of a sibling `.json` module (`import template from './x.template.json'`,
 * then `export const x = template as unknown as Template`) is read from that
 * JSON file, which is a literal by construction. A template too large to hold
 * as TypeScript is kept as JSON, and a copy the reader skipped would be a copy
 * nobody compared.
 */
export const readCopyTree = (
  file: string,
  text: string,
  exportName: string,
  readRepoFile: (path: string) => string = (path) => readFileSync(join(REPO_ROOT, path), 'utf8')
): Tree => {
  const source = parseModule(file, text)
  const initializer = findConstInitializer(source, exportName)
  if (initializer === undefined) return fail(`const '${exportName}' not found in ${file}`)
  const bare = unwrapExpression(initializer)
  if (ts.isIdentifier(bare)) {
    const json = jsonDefaultImport(source, file, bare.text)
    if (json !== undefined) return jsonToTree(JSON.parse(readRepoFile(json)))
  }
  return literalToTree(initializer, `${file} ${exportName}`)
}

const MASK = '<binding>'

/** True when some binding path has been consumed to its last segment here. */
const ends = (segments: readonly (readonly string[])[]): boolean =>
  segments.some((s) => s.length === 0)

/**
 * Take every binding path out of the compare. Pure. Paths are dotted; `*`
 * matches any key or any index.
 *
 * DROP semantics: a binding path that ends on an object KEY removes that key,
 * so a key present on one side only is not a finding (a copy adds a
 * `data-testid`, an `id`, a `session` in place of `content`, a
 * `trackNavigation`; a block carries demo keys such as `groups` the copy
 * drops). A path that ends on an array INDEX replaces the element with a mask
 * instead, so array LENGTH still compares: dropping an element would shift its
 * siblings onto each other's positions. A path matching the root masks it.
 */
export const maskBindings = (tree: Tree, paths: readonly string[]): Tree => {
  const walk = (node: Tree, segments: readonly (readonly string[])[]): Tree => {
    if (node === null || typeof node !== 'object' || segments.length === 0) return node
    const next = (key: string): readonly (readonly string[])[] =>
      segments.filter((s) => s[0] === '*' || s[0] === key).map((s) => s.slice(1))
    if (Array.isArray(node)) {
      return node.map((child, i) => {
        const rest = next(String(i))
        return ends(rest) ? MASK : walk(child, rest)
      })
    }
    const out: Record<string, Tree> = {}
    for (const [key, child] of Object.entries(node)) {
      const rest = next(key)
      if (!ends(rest)) out[key] = walk(child, rest)
    }
    return out
  }
  const segments = paths.map((p) => p.split('.'))
  return ends(segments) ? MASK : walk(tree, segments)
}

/** Stable JSON: keys sorted at every level. Pure. */
export const canonical = (tree: unknown): string =>
  JSON.stringify(tree, (_key, value: unknown) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value
  )

export const hash12 = (tree: Tree): string =>
  createHash('sha256').update(canonical(tree)).digest('hex').slice(0, 12)

/** The paths where two trees differ, first 20. Pure. */
export const treeDiff = (a: Tree, b: Tree, path = '$'): readonly string[] => {
  if (canonical(a) === canonical(b)) return []
  const isObj = (x: Tree): x is { readonly [k: string]: Tree } =>
    x !== null && typeof x === 'object' && !Array.isArray(x)
  if (Array.isArray(a) && Array.isArray(b)) {
    const length = Math.max(a.length, b.length)
    return Array.from({ length }, (_, i) => treeDiff(a[i] ?? null, b[i] ?? null, `${path}[${i}]`))
      .flat()
      .slice(0, 20)
  }
  if (isObj(a) && isObj(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()
    return keys.flatMap((k) => treeDiff(a[k] ?? null, b[k] ?? null, `${path}.${k}`)).slice(0, 20)
  }
  return [path]
}

export interface Marker {
  readonly block: string
  readonly version: string
  readonly hash?: string
}

/**
 * Every marker line of a file, in order. A file holding several copies (parts
 * of one block) carries one marker per copy. Pure.
 */
export const readMarkers = (text: string): readonly Marker[] =>
  [...text.matchAll(new RegExp(MARKER.source, 'gm'))].map((m) => ({
    block: m[1] ?? '',
    version: m[2] ?? '',
    hash: m[3],
  }))

export interface CopyReading {
  readonly copy: ConsoleBlockCopy
  /** Every marker line in the copy's file; (a) passes when ANY matches the row. */
  readonly markers: readonly Marker[]
  readonly copyTree: Tree
  /** The block's build, `undefined` when the library has no such block. */
  readonly blockTree: Tree | undefined
}

export const evaluateCopies = (readings: readonly CopyReading[]): DriftOutcome => {
  const findings: string[] = []
  for (const { copy, markers, copyTree, blockTree } of readings) {
    const at = `${copy.file} ${copy.exportName}`
    const expected = `block/${copy.block}@${copy.version}#${copy.hash}`
    if (markers.length === 0)
      findings.push(`  (a) MARKER: ${at} has no sovrium-library line (${expected}).`)
    else if (
      !markers.some(
        (m) => m.block === copy.block && m.version === copy.version && m.hash === copy.hash
      )
    ) {
      const found = markers.map((m) => `block/${m.block}@${m.version}#${m.hash ?? '?'}`).join(', ')
      findings.push(
        `  (a) MARKER: no marker line in ${copy.file} matches ${copy.exportName}: the file says ` +
          `${found}; the registry says ${expected}.`
      )
    }
    if (blockTree === undefined) {
      findings.push(
        `  (c) SHAPE: ${at} copies block/${copy.block}, which the library does not ship.`
      )
      continue
    }
    const masked = maskBindings(blockTree, copy.bindingPaths)
    const diff = treeDiff(maskBindings(copyTree, copy.bindingPaths), masked)
    if (diff.length > 0) {
      findings.push(`  (c) SHAPE: ${at} differs from block/${copy.block} at ${diff.join(', ')}.`)
    }
    const current = hash12(masked)
    if (current !== copy.hash) {
      findings.push(
        `  (d) CURRENT: block/${copy.block} now hashes ${current}, not ${copy.hash} — it moved ` +
          'upstream. Re-install with `sovrium library add --update` and re-register the copy.'
      )
    }
  }
  if (findings.length === 0) {
    return { ok: true, report: `Console block parity: ${readings.length} copy(ies) agree.` }
  }
  return {
    ok: false,
    report: [`Console block parity: ${findings.length} finding(s).`, '', ...findings].join('\n'),
  }
}

/**
 * The parameters a copy's block is built with. A row WITHOUT `params` builds
 * with `{}` (no declared default applied), which is what every row registered
 * before parametrised copies hashed. A row WITH `params` builds the way
 * `library add` resolves them: each declared parameter's `default`, overlaid by
 * the row's value, read by the parameter's `type`. An undeclared key, a missing
 * required parameter or a non-number for a `number` parameter THROWS.
 *
 * A minimal replica of `resolveParams` in `src/cli/commands/library/add-params.ts`:
 * that resolver exits the process through `refuse`, which a gate may not do,
 * and its `defaultFromConfig` layer reads the target app's config, which a row
 * replaces by recording the resolved value from the `# sovrium-library-params:`
 * line. Pure.
 */
export const copyParams = (
  declared: readonly LibraryParam[],
  given: Readonly<Record<string, string>> | undefined,
  where: string
): Readonly<Record<string, LibraryParamValue | undefined>> => {
  if (given === undefined) return {}
  const unknown = Object.keys(given).find((key) => !declared.some((p) => p.name === key))
  if (unknown !== undefined) return fail(`${where}: the block declares no parameter "${unknown}"`)
  return Object.fromEntries(
    declared.map((param) => {
      const raw = given[param.name]
      if (raw === undefined) {
        return param.required === true
          ? fail(`${where}: the required parameter "${param.name}" has no value`)
          : [param.name, param.default]
      }
      if (param.type === 'string') return [param.name, raw]
      const value = Number(raw)
      return Number.isFinite(value) && raw.trim() !== ''
        ? [param.name, value]
        : fail(`${where}: "${param.name}" expects a number, got "${raw}"`)
    })
  )
}

/**
 * The subtree of `tree` at a dotted path (`children.0.children.1`; no
 * wildcards). A segment that does not resolve THROWS: a copy of a part the
 * block no longer has was never compared. Pure.
 */
export const subtreeAt = (tree: Tree, path: string, where: string): Tree =>
  path.split('.').reduce<Tree>((node, segment, i, segments) => {
    const at = segments.slice(0, i + 1).join('.')
    if (segment === '' || segment === '*')
      return fail(`${where}: \`at\` "${path}" has an empty or wildcard segment`)
    const child =
      node !== null && typeof node === 'object'
        ? Array.isArray(node)
          ? /^\d+$/.test(segment)
            ? node[Number(segment)]
            : undefined
          : Object.hasOwn(node, segment)
            ? (node as { readonly [k: string]: Tree })[segment]
            : undefined
        : undefined
    return child === undefined ? fail(`${where}: "${path}" does not resolve (at "${at}")`) : child
  }, tree)

/**
 * The block's build for one copy, as a plain tree — or, when the row sets
 * `at`, the subtree of that build the copy installs.
 */
export const buildBlockTree = (entry: LibraryEntry, copy: ConsoleBlockCopy): Tree => {
  const where = `${copy.file} ${copy.exportName}`
  const built = JSON.parse(
    JSON.stringify(
      entry.build({ name: copy.block, params: copyParams(entry.params, copy.params, where) })
    )
  ) as Tree
  return copy.at === undefined ? built : subtreeAt(built, copy.at, where)
}

export const runConsoleBlockParity = async (
  copies: readonly ConsoleBlockCopy[] = CONSOLE_BLOCK_COPIES
): Promise<DriftOutcome> => {
  if (copies.length === 0) {
    return fail(
      'Console Block Parity: the CONSOLE_BLOCK_COPIES registry is empty. The console ' +
        'installs library blocks, so an empty registry means every copy went ' +
        'unregistered — the floor is ≥ 1 copy.'
    )
  }
  const catalogue = await loadCatalogue()
  const readings = copies.map((copy): CopyReading => {
    const text = readFileSync(join(REPO_ROOT, copy.file), 'utf8')
    const entry = catalogue.find((e) => e.kind === 'block' && e.slug === copy.block)
    const exported = readCopyTree(copy.file, text, copy.exportName)
    return {
      copy,
      markers: readMarkers(text),
      copyTree:
        copy.copyAt === undefined
          ? exported
          : subtreeAt(exported, copy.copyAt, `${copy.file} ${copy.exportName} (copyAt)`),
      blockTree: entry === undefined ? undefined : buildBlockTree(entry, copy),
    }
  })
  return evaluateCopies(readings)
}

if (import.meta.main) {
  if (process.argv.includes('--list')) {
    console.log(`Console block copies (${CONSOLE_BLOCK_COPIES.length}):`)
    for (const c of CONSOLE_BLOCK_COPIES) {
      console.log(`  ${c.file} ${c.exportName} ← block/${c.block}@${c.version}#${c.hash}`)
    }
  } else {
    const outcome = await runConsoleBlockParity()
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log(outcome.report)
  }
}
