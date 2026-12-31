/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `rawProps` survey of Island Props Forwarding
 * (`check-island-props-forwarding.ts`): how much of the renderer registry's
 * read side that check cannot attribute to a declared key. Split out of the
 * check so the check stays under its frozen length; it is the check's own
 * honesty column, imported by it and by nothing else.
 */

import { readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { walkSync } from '../lib/drift/walk'
import { parseModule, visitAll } from '../lib/ts-ast-reader'

const REPO_ROOT = join(import.meta.dir, '..', '..')

/** The renderer registry, a DIRECTORY, whose `rawProps` reads are surveyed. */
const REGISTRY_DIR = join(REPO_ROOT, 'src/presentation/render/registry')

/** The three shapes in which the registry reads a component's open props bag. */
export interface RawPropsSurvey {
  /** `rawProps?.foo` / `rawProps?.['foo']` — statically readable. */
  readonly direct: number
  /** `rawProps` handed whole to a function — resolvable only interprocedurally. */
  readonly passedWhole: number
  /** `rawProps?.[expr]` with a non-literal key — never resolvable. */
  readonly dynamic: number
  /** Every distinct helper the bag is passed whole into. */
  readonly builders: readonly string[]
}

/** `rawProps`, through any parenthesis / non-null wrapper. Pure. */
const isRawPropsExpression = (node: ts.Expression): boolean => {
  const inner =
    ts.isNonNullExpression(node) || ts.isParenthesizedExpression(node) ? node.expression : node
  return ts.isIdentifier(inner) && inner.text === 'rawProps'
}

/** The readable name of a call target, for the pass-whole helper roster. Pure. */
const calleeName = (callee: ts.Expression): string =>
  ts.isIdentifier(callee)
    ? callee.text
    : ts.isPropertyAccessExpression(callee)
      ? callee.name.text
      : '<anonymous>'

/**
 * Count the three shapes in which the registry reads a component's open props
 * bag, so the report can say how much of the read side is unresolvable.
 *
 * This is not used to produce findings — it is the honesty column. A `rawProps`
 * handed whole into a builder is a read this check cannot attribute to a key,
 * and one indexed by a variable is a read nothing can. Pure.
 */
export const surveyRawPropsAccess = (
  files: readonly { readonly path: string; readonly source: string }[]
): RawPropsSurvey => {
  let direct = 0
  let passedWhole = 0
  let dynamic = 0
  const builders = new Set<string>()

  for (const file of files) {
    const sourceFile = parseModule(file.path, file.source)

    visitAll(sourceFile, (node) => {
      if (ts.isPropertyAccessExpression(node) && isRawPropsExpression(node.expression)) {
        direct += 1
      } else if (ts.isElementAccessExpression(node) && isRawPropsExpression(node.expression)) {
        const argument = node.argumentExpression
        if (ts.isStringLiteral(argument) || ts.isNumericLiteral(argument)) direct += 1
        else dynamic += 1
      } else if (ts.isCallExpression(node)) {
        for (const argument of node.arguments) {
          if (!isRawPropsExpression(argument)) continue
          passedWhole += 1
          builders.add(calleeName(node.expression))
        }
      }
    })
  }

  return { direct, passedWhole, dynamic, builders: [...builders].sort() }
}

/** Read every non-test source file of the renderer registry. */
export const loadRegistrySources = async (): Promise<
  readonly { readonly path: string; readonly source: string }[]
> => {
  const paths = walkSync({ root: REGISTRY_DIR, extensions: ['.ts', '.tsx'], excludeTests: true })
  return Promise.all(
    paths.map(async (path) => ({
      path: relative(REPO_ROOT, path),
      source: await readFile(path, 'utf8'),
    }))
  )
}
