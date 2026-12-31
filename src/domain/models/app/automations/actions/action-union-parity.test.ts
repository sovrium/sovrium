/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `Schema.Union` ↔ `Action` TS type parity.
 *
 * `actions/action-union.ts` joins a `Schema.Union` of every `*ActionSchema`
 * (what the engine DECODES and what the published JSON Schema advertises) to
 * the `export type Action` union (what a `defineConfig`-typed config and the
 * config types `sovrium types` writes can EXPRESS) through
 *
 *     ) as Schema.Codec<Action, unknown>
 *
 * The cast cannot simply be deleted — inferring the union's real type makes
 * `tsc` exhaust the heap — and it is precisely what makes a drift silent:
 * TypeScript is told the union's type IS `Action`, so a mismatch raises
 * nothing.
 *
 * Every non-recursive family of `Action` is DERIVED from its schema
 * (`Schema.Schema.Type<typeof XActionSchema>`), so its props cannot drift. What
 * can still drift is guarded here:
 *
 * 1. FAMILIES — a schema added to the `Schema.Union` but not to the type (or
 *    the reverse) is a family the editor rejects (or the engine refuses).
 * 2. THE RECURSIVE ARMS — `path/branch` and `loop/each` contain actions, so
 *    their schemas reference `Action` and cannot be derived without making the
 *    alias circular. Those two arms stay hand-written, and their type/operator
 *    pairs and prop names/optionality are compared with the published JSON
 *    Schema.
 *
 * ── Why the source is read as TEXT ──────────────────────────────────────────
 *
 * A type has no runtime representation, so the assertion has to recover the
 * families and arms from the source. Parsing is narrow and self-checking: the
 * anti-vacuity tests pin the parsed counts and several known names, so a
 * regex that silently stops matching collapses a set to something the guard
 * rejects rather than passing an empty diff.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { generateAppJsonSchema } from '@/domain/models/app/app-json-schema'

type JsonNode = Record<string, unknown>

/** Literal values a JSON Schema node accepts, whether spelled `enum` or `const`. */
const literalsOf = (node: unknown): readonly string[] => {
  if (node === null || typeof node !== 'object') return []
  const obj = node as JsonNode
  if (Array.isArray(obj['enum']))
    return obj['enum'].filter((v): v is string => typeof v === 'string')
  return typeof obj['const'] === 'string' ? [obj['const']] : []
}

/**
 * Every `type/operator` pair the `AutomationAction` union can express, walked
 * out of the published JSON Schema (which is generated from the `Schema.Union`
 * — the decoder's own view). Cycles are cut by the visited set: `ActionRef` is
 * self-referential through `$vars`.
 *
 * Deliberately a second, independent copy of the walker in
 * `action-handlers/registry-schema-coverage.test.ts` rather than a shared
 * helper: that test asserts registry↔schema, this one asserts schema↔types,
 * and a helper they both consume would let one bug make both go quietly green.
 */
const schemaDeclarableKeys = (): ReadonlySet<string> => {
  const defs = generateAppJsonSchema()['$defs'] as Record<string, JsonNode>
  const visited = new Set<string>()
  const keys = new Set<string>()

  const walk = (node: unknown): void => {
    if (node === null || typeof node !== 'object') return
    const obj = node as JsonNode

    const ref = obj['$ref']
    if (typeof ref === 'string') {
      const name = ref.split('/').pop() ?? ''
      if (visited.has(name)) return
      visited.add(name)
      return walk(defs[name])
    }

    const properties = (obj['properties'] ?? {}) as JsonNode
    const types = literalsOf(properties['type'])
    const operators = literalsOf(properties['operator'])
    types.forEach((type) => {
      if (operators.length === 0) keys.add(type)
      else operators.forEach((operator) => keys.add(`${type}/${operator}`))
    })
    ;['anyOf', 'oneOf', 'allOf'].forEach((branch) => {
      const arm = obj[branch]
      if (Array.isArray(arm)) arm.forEach(walk)
    })
  }

  walk(defs['AutomationAction'])
  return keys
}

const unionSource = (): string => readFileSync(join(import.meta.dir, 'action-union.ts'), 'utf-8')

/** The `export type Action = …` body, sliced out of `action-union.ts`. */
const actionTypeSource = (): string => {
  const source = unionSource()
  const start = source.indexOf('export type Action =')
  const end = source.indexOf('// ─── Action Schema Union')
  expect(start).toBeGreaterThan(-1)
  expect(end).toBeGreaterThan(start)
  return source.slice(start, end)
}

/** The hand-written `type RecursiveAction = …` body. */
const recursiveArmsSource = (): string => {
  const source = unionSource()
  const start = source.indexOf('type RecursiveAction =')
  const end = source.indexOf('export type Action =')
  expect(start).toBeGreaterThan(-1)
  expect(end).toBeGreaterThan(start)
  return source.slice(start, end)
}

/** The schema families named in the `Schema.Union([…])` of `ActionSchema`. */
const unionFamilies = (): ReadonlySet<string> => {
  const source = unionSource()
  const start = source.indexOf('Schema.Union([', source.indexOf('// ─── Action Schema Union'))
  const end = source.indexOf('])', start)
  expect(start).toBeGreaterThan(-1)
  expect(end).toBeGreaterThan(start)
  return new Set([...source.slice(start, end).matchAll(/\b(\w+Schema)\b,/g)].map((m) => m[1] ?? ''))
}

/**
 * The schema families the `Action` type derives (`typeof XActionSchema`), plus
 * the families its hand-written `RecursiveAction` member stands for.
 */
const RECURSIVE_FAMILIES = ['PathActionSchema', 'LoopActionSchema'] as const

const typedFamilies = (): ReadonlySet<string> => {
  const body = actionTypeSource()
  const derived = [...body.matchAll(/Schema\.Schema\.Type<typeof (\w+)>/g)].map((m) => m[1] ?? '')
  return new Set([...derived, ...(body.includes('| RecursiveAction') ? RECURSIVE_FAMILIES : [])])
}

/**
 * Every `type/operator` pair the hand-written recursive arms can express.
 *
 * Each arm opens with `| (ActionBase & {` and declares `readonly type: 'x'`
 * plus `readonly operator: 'a'`. Only the FIRST `readonly type` /
 * `readonly operator` line of an arm is read, so the nested `Props<…>` body
 * cannot contribute a spurious key.
 */
const recursiveArmKeys = (): ReadonlySet<string> => {
  const keys = new Set<string>()

  recursiveArmsSource()
    .split('| (ActionBase & {')
    .slice(1)
    .forEach((arm) => {
      const type = /readonly type: '([^']+)'/.exec(arm)?.[1]
      if (type === undefined) return
      const operatorLine = /readonly operator: ([^\n]+)/.exec(arm)?.[1]
      const operators =
        operatorLine === undefined ? [] : [...operatorLine.matchAll(/'([^']+)'/g)].map((m) => m[1])
      if (operators.length === 0) keys.add(type)
      else operators.forEach((operator) => keys.add(`${type}/${operator}`))
    })

  return keys
}

/** The `type` values the hand-written arms own: every key of those types must be a hand-written arm. */
const RECURSIVE_TYPES = ['path', 'loop'] as const

/**
 * The props each side declares, keyed by `type/operator`.
 *
 * Type/operator parity is NOT enough: an arm whose props are named otherwise
 * than the schema's passes the pair-level assertions above, which compare names
 * only, while a `defineConfig` author following the editor writes config that
 * fails `sovrium validate`. So every action's props are compared.
 */
type PropShape = { readonly all: ReadonlySet<string>; readonly required: ReadonlySet<string> }

/** Follow a `$ref` to its `$def`, once. */
const resolve = (node: unknown, defs: Record<string, JsonNode>): JsonNode | undefined => {
  if (node === null || typeof node !== 'object') return undefined
  const obj = node as JsonNode
  const ref = obj['$ref']
  return typeof ref === 'string' ? defs[ref.split('/').pop() ?? ''] : obj
}

/**
 * A prop the schema declares only to REFUSE it (`Schema.Never`, published as
 * `{ not: {} }`, optionally next to `null`). `http/get` declares `body` this
 * way so a GET carrying a body fails at boot. It is not a prop a config can
 * set, so the TS arm rightly omits it.
 */
const isRefusal = (node: unknown): boolean => {
  if (node === null || typeof node !== 'object') return false
  const obj = node as JsonNode
  const not = obj['not']
  if (not !== undefined && typeof not === 'object' && Object.keys(not as object).length === 0)
    return true
  const anyOf = obj['anyOf']
  if (!Array.isArray(anyOf)) return false
  const branches = anyOf.filter((b) => (b as JsonNode)['type'] !== 'null')
  return branches.length > 0 && branches.every(isRefusal)
}

/**
 * The shape of one `props` node. A props node that is itself a union
 * (`pdf/pages` takes a different shape per `operation`) yields the union of
 * its arms' keys, and only the keys every arm requires.
 */
const shapeOfProps = (node: unknown, defs: Record<string, JsonNode>): PropShape => {
  const props = resolve(node, defs) ?? {}
  const arms = (props['anyOf'] ?? props['oneOf']) as readonly unknown[] | undefined
  if (Array.isArray(arms)) {
    const shapes = arms
      .map((arm) => resolve(arm, defs))
      .filter((arm): arm is JsonNode => arm !== undefined && arm['type'] !== 'null')
      .map((arm) => shapeOfProps(arm, defs))
    const all = new Set(shapes.flatMap((shape) => [...shape.all]))
    const required = new Set(
      [...all].filter((key) => shapes.every((shape) => shape.required.has(key)))
    )
    return { all, required }
  }
  const properties = (props['properties'] ?? {}) as JsonNode
  const all = new Set(Object.keys(properties).filter((key) => !isRefusal(properties[key])))
  const required = new Set(
    Array.isArray(props['required'])
      ? props['required'].filter((v): v is string => typeof v === 'string' && all.has(v))
      : []
  )
  return { all, required }
}

const propShapesFromSchema = (): ReadonlyMap<string, PropShape> => {
  const defs = generateAppJsonSchema()['$defs'] as Record<string, JsonNode>
  const visited = new Set<string>()
  const shapes = new Map<string, PropShape>()

  const walk = (node: unknown): void => {
    if (node === null || typeof node !== 'object') return
    const obj = node as JsonNode

    const ref = obj['$ref']
    if (typeof ref === 'string') {
      const name = ref.split('/').pop() ?? ''
      if (visited.has(name)) return
      visited.add(name)
      return walk(defs[name])
    }

    const properties = (obj['properties'] ?? {}) as JsonNode
    const types = literalsOf(properties['type'])
    const operators = literalsOf(properties['operator'])
    const props = properties['props']

    if (types.length > 0 && props !== undefined) {
      const shape = shapeOfProps(props, defs)
      types.forEach((type) => {
        if (operators.length === 0) shapes.set(type, shape)
        else operators.forEach((operator) => shapes.set(`${type}/${operator}`, shape))
      })
    }
    ;['anyOf', 'oneOf', 'allOf'].forEach((branch) => {
      const arm = obj[branch]
      if (Array.isArray(arm)) arm.forEach(walk)
    })
  }

  walk(defs['AutomationAction'])
  return shapes
}

/**
 * The top-level `readonly name?:` members of each object literal in a
 * `Props<…>` body, one entry per literal — so a union-shaped body
 * (`Props<{ … } | { … }>`) yields one entry per arm.
 *
 * Reads by brace depth rather than by indentation, so a one-line body
 * (`Props<{ readonly slug: string; readonly purge: boolean }>`) parses like a
 * multi-line one, and a nested object literal (`record/list`'s
 * `sort: { field, direction }`) sits one level too deep to contribute a key.
 * Line comments are stripped first: some carry braces in prose.
 */
const objectLiteralsOf = (body: string): readonly PropShape[] => {
  const code = body.replace(/(^|\s)\/\/.*$/gm, '$1')
  const literals: { all: Set<string>; required: Set<string> }[] = []
  const member = /readonly (\$?\w+)(\??):/y
  let depth = 0
  for (let i = 0; i < code.length; i += 1) {
    const char = code[i]
    if (char === '{') {
      depth += 1
      if (depth === 1) literals.push({ all: new Set(), required: new Set() })
      continue
    }
    if (char === '}') {
      depth -= 1
      continue
    }
    if (depth !== 1 || char !== 'r') continue
    member.lastIndex = i
    const match = member.exec(code)
    if (match === null) continue
    const current = literals[literals.length - 1]
    const name = match[1] as string
    current?.all.add(name)
    if (match[2] === '') current?.required.add(name)
  }
  return literals
}

/** The same map, recovered from the `Props<…>` body of each hand-written recursive arm. */
const propShapesFromRecursiveArms = (): ReadonlyMap<string, PropShape> => {
  const shapes = new Map<string, PropShape>()

  recursiveArmsSource()
    .split('| (ActionBase & {')
    .slice(1)
    .forEach((arm) => {
      const type = /readonly type: '([^']+)'/.exec(arm)?.[1]
      const propsAt = arm.indexOf('Props<')
      if (type === undefined || propsAt === -1) return

      const literals = objectLiteralsOf(arm.slice(propsAt + 'Props<'.length))
      const all = new Set(literals.flatMap((literal) => [...literal.all]))
      const required = new Set(
        [...all].filter((key) => literals.every((literal) => literal.required.has(key)))
      )

      const operatorLine = /readonly operator: ([^\n]+)/.exec(arm)?.[1]
      const operators =
        operatorLine === undefined ? [] : [...operatorLine.matchAll(/'([^']+)'/g)].map((m) => m[1])
      if (operators.length === 0) shapes.set(type, { all, required })
      else operators.forEach((operator) => shapes.set(`${type}/${operator}`, { all, required }))
    })

  return shapes
}

const sorted = (set: ReadonlySet<string>): readonly string[] => [...set].sort()

describe('automation action Schema.Union ↔ Action TS type: families', () => {
  test('every family the Schema.Union decodes is a member of the Action type, and the reverse', () => {
    const union = unionFamilies()
    const typed = typedFamilies()

    // A family only the union names decodes and runs, but a typed config cannot
    // name it; a family only the type names typechecks and fails at boot.
    expect(sorted(union)).toEqual(sorted(typed))
  })

  test('both family lists actually resolved (guards against a silent zero)', () => {
    const union = unionFamilies()
    const typed = typedFamilies()

    expect(union.size).toBeGreaterThan(30)
    expect(typed.size).toBeGreaterThan(30)
    expect(union.has('HttpActionSchema')).toBe(true)
    expect(union.has('ActionRefSchema')).toBe(true)
    expect(typed.has('RecordActionSchema')).toBe(true)
    expect(typed.has('ActionRefSchema')).toBe(true)
    // The hand-written member is counted, not skipped.
    expect(typed.has('PathActionSchema')).toBe(true)
    expect(typed.has('LoopActionSchema')).toBe(true)
  })
})

describe('automation action Schema.Union ↔ Action TS type: hand-written recursive arms', () => {
  test('every path/loop action the schema decodes has a hand-written arm, and the reverse', () => {
    const declarable = [...schemaDeclarableKeys()].filter((key) =>
      RECURSIVE_TYPES.some((type) => key === type || key.startsWith(`${type}/`))
    )
    const handWritten = recursiveArmKeys()

    // A new `loop/*` or `path/*` operator would decode while the cast hides
    // that the type cannot express it.
    expect(sorted(new Set(declarable))).toEqual(sorted(handWritten))
  })

  test('every hand-written arm declares the same prop NAMES as the schema', () => {
    const schema = propShapesFromSchema()

    const mismatches = [...propShapesFromRecursiveArms()].flatMap(([key, tsShape]) => {
      const schemaShape = schema.get(key)
      if (schemaShape === undefined) return [`${key}: absent from the schema`]
      const schemaAll = sorted(schemaShape.all)
      const tsAll = sorted(tsShape.all)
      return schemaAll.join(',') === tsAll.join(',')
        ? []
        : [`${key}: schema [${schemaAll.join(', ')}] vs types [${tsAll.join(', ')}]`]
    })

    expect(mismatches).toEqual([])
  })

  test('every hand-written arm agrees with the schema on which props are REQUIRED', () => {
    const schema = propShapesFromSchema()

    const mismatches = [...propShapesFromRecursiveArms()].flatMap(([key, tsShape]) => {
      const schemaShape = schema.get(key)
      if (schemaShape === undefined) return []
      const schemaReq = sorted(schemaShape.required)
      const tsReq = sorted(tsShape.required)
      return schemaReq.join(',') === tsReq.join(',')
        ? []
        : [`${key}: schema requires [${schemaReq.join(', ')}] vs types [${tsReq.join(', ')}]`]
    })

    expect(mismatches).toEqual([])
  })

  test('both sides actually resolved (guards against a silent zero)', () => {
    const declarable = schemaDeclarableKeys()
    const schema = propShapesFromSchema()
    const ts = propShapesFromRecursiveArms()

    // If the `AutomationAction` `$def` is erased by an identifier collision, or
    // an arm regex stops matching, the sets collapse and the assertions above
    // pass vacuously.
    expect(declarable.size).toBeGreaterThan(50)
    expect(schema.size).toBeGreaterThan(100)
    expect(sorted(recursiveArmKeys())).toEqual(['loop/each', 'loop/repeat', 'path/branch'])

    expect(sorted((schema.get('path/branch') as PropShape).all)).toEqual(['mode', 'paths'])
    expect(sorted((ts.get('path/branch') as PropShape).all)).toEqual(['mode', 'paths'])
    expect(sorted((ts.get('loop/each') as PropShape).required)).toEqual(['actions', 'items'])

    // The extractor itself, on the shapes it has to handle: a union-shaped
    // props node yields the union of names and the intersection of required
    // ones, and a refused prop is not a prop (`http/get` declares `body` as never).
    expect(sorted((schema.get('pdf/pages') as PropShape).required)).toEqual([
      'file',
      'operation',
      'output',
    ])
    expect((schema.get('http/get') as PropShape).all.has('body')).toBe(false)
  })
})
