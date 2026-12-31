/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-effect-swallow-without-log`
 *
 * Pins the first sentence of standing rule **E6**: a swallowed failure is
 * logged with its cause and carries a written reason.
 *
 * WHY THIS RULE EXISTS
 * -------------------------------------------------------
 * `Effect.ignore` and friends do exactly what they say, and that is the problem:
 * the failure stops existing. Nothing is logged, no metric moves, and the
 * success path continues on a value that was never produced. An outage then
 * reads as an ordinary answer: a dashboard of zeros is indistinguishable from a
 * quiet day.
 *
 * Swallowing is often the RIGHT call — an audit write should not fail a request.
 * What is never right is swallowing without a trace. So the rule does not ban
 * the combinators; it requires that the failure was either logged or explained.
 *
 * WHAT MAKES A SITE ACCEPTABLE (either is enough)
 * ----------------------------------------------
 *   1. An `Effect.tapError` / `tapCause` / `tapDefect` EARLIER IN THE SAME
 *      pipe. Earlier matters: a tap after the swallow sees nothing, because the
 *      failure is already gone. That ordering is the single most common way this
 *      pattern is got wrong, and it is exactly what a reviewer skims past.
 *   2. A `// effect-swallow: <reason>` line above the site. The reason is
 *      REQUIRED and reported separately when missing: nobody can review an
 *      exemption without one.
 *
 * WHAT IT MATCHES (purely syntactic — no type information)
 * -------------------------------------------------------
 * Unconditionally: `Effect.ignore`, `Effect.ignoreCause`, `Effect.orElseSucceed`
 * and `Effect.option`. Conditionally: `Effect.catch` / `Effect.catchCause` /
 * `Effect.catchDefect` when the handler (their LAST argument, so the data-first
 * `Effect.catch(self, h)` spelling is read too) either returns exactly
 * `Effect.void`, or takes no parameter (or only `_`-prefixed ones) and returns a
 * constant success — `Effect.succeed(x)`, `Effect.succeedNone`,
 * `Effect.succeedSome(x)`, which is `orElseSucceed` written as a `catch`. Both
 * the piped reference form (`p.pipe(Effect.ignore)`) and the call form
 * (`Effect.ignore(p)`) are matched; the reference form is the common one and a
 * rule that only saw calls would miss most of the corpus.
 *
 * `Effect.option` discards the typed failure as completely as
 * `orElseSucceed(() => Option.none())` does. `Effect.result` and `Effect.exit`
 * KEEP it as a value, so the call alone is not a swallow — see the next section.
 *
 * KEPT, THEN THROWN AWAY — `Effect.result` / `Effect.exit` (option: `keptFailures`)
 * ---------------------------------------------------------------------------------
 * In `const r = yield* Effect.result(lookup); if (r._tag === 'Failure') return []` the failure
 * is kept as a value and then answered with a constant, which loses it as completely as
 * `orElseSucceed`. With `{ keptFailures: true }` the rule follows the kept value to where it is
 * read — a generator binding (`const r = yield* Effect.result(x)`), a data-first
 * `Effect.map(Effect.result(x), (r) => …)`, a `Effect.result(x).pipe(Effect.map((r) => …))`, or
 * the reference stage `x.pipe(Effect.result, Effect.map((r) => …))` — and reports the call
 * when:
 *
 *   - an `if` / `?:` tests the binding for a Failure (`r._tag === 'Failure'`,
 *     `Result.isFailure(r)`, `Exit.isFailure(e)`, either inside an `||`; or the
 *     Success test, whose ELSE is then the Failure arm) and that arm never reads
 *     the binding, neither throws nor fails/dies, and — as a statement — leaves
 *     the block (`return` / `continue` / `break`); or
 *   - `Result.match(r, …)` / `Exit.match(e, …)` has an `onFailure` taking no
 *     parameter (or only `_`-prefixed ones).
 *
 * A Failure arm that USES the failure (returns, maps or logs `r.failure` /
 * `e.cause`) or converts it into another failure is ordinary handling and is
 * left alone. The same two escapes apply: an observer (`tapCause` / `tapError`
 * / …) on the effect handed to `Effect.result` — or earlier in the pipe for the
 * reference stage — or a `// effect-swallow: <reason>` above the statement, the
 * call, or the `Effect.map` that reads the value.
 *
 * WHY AN OPTION: the live config (`eslint/effect-invariants.config.ts`) turns it
 * on for both `src/` and `scripts/`. It is an option so the rule's own default
 * is unchanged for any other config that names it.
 *
 * NOT matched: a handler that names the error (it may derive the fallback from
 * it — ordinary handling), `catchTag` / `catchIf` / `catchFilter` / `catchReason`
 * (narrowing to a NAMED failure is itself the written decision), and
 * `catchNoSuchElement` (absence-as-`Option` is its contract). This rule cannot
 * see the E channel (that needs types), so it errs toward the shapes that are
 * unambiguously a swallow.
 */

import type { Rule } from 'eslint'

/** Any ESTree node, typed structurally (see `no-vendor-import` for why). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** The marker that exempts a single site. */
const MARKER = 'effect-swallow:'

/** Combinators that discard a failure outright. */
export const SWALLOW_MEMBERS: ReadonlySet<string> = new Set([
  'ignore',
  'ignoreCause',
  'orElseSucceed',
  'option',
])

/**
 * Combinators that swallow only when their handler discards the failure — see
 * `discardsFailure`. The handler is read off the LAST argument, which is where
 * it sits in both the data-last (`Effect.catch(h)`) and the data-first
 * (`Effect.catch(self, h)`) spelling.
 */
export const CONDITIONAL_SWALLOW_MEMBERS: ReadonlySet<string> = new Set([
  'catch',
  'catchCause',
  'catchDefect',
])

/**
 * Combinators that observe a failure before it is discarded. `tapDefect` is
 * included beyond the ones the convention names: it observes a cause just as
 * usefully, and a rule that reported a site which already logs would be talking
 * nonsense at the author.
 *
 * `tapErrorCause` IS NOT AN EFFECT 4 COMBINATOR and is kept here deliberately.
 * The v4 name is `tapCause` — `grep -o 'declare const tap[A-Za-z]*'
 * node_modules/effect/dist/Effect.d.ts` returns `tap`, `tapCause`, `tapCauseFilter`,
 * `tapCauseIf`, `tapDefect`, `tapError`, `tapErrorTag`, and no `tapErrorCause`. It
 * stays in this SET because the set only decides whether a site is already observed,
 * and a stale v3 spelling surviving somewhere must not make this rule report a swallow
 * that is in fact logged — a matcher errs safe by being generous. It must NOT appear in
 * the rule's ADVICE, which is the opposite kind of error: telling an author to write a
 * combinator that does not exist.
 */
export const OBSERVER_MEMBERS: ReadonlySet<string> = new Set([
  'tapError',
  'tapErrorCause',
  'tapCause',
  'tapDefect',
])

/**
 * Parse an exemption comment: `undefined` when it is not a marker, `'no-reason'`
 * when the reason is missing, `'ok'` otherwise. Exported for direct unit
 * testing — the reason requirement is what separates this rule from a
 * rubber stamp.
 */
export const classifySwallowComment = (text: string): 'ok' | 'no-reason' | undefined => {
  const trimmed = text.trim()
  if (!trimmed.startsWith(MARKER)) return undefined
  return trimmed.slice(MARKER.length).trim().length > 0 ? 'ok' : 'no-reason'
}

/** `Effect.<member>`, read off the AST. */
const effectMember = (node: AnyNode | undefined): string | undefined => {
  if (!node || node.type !== 'MemberExpression' || node['computed'] === true) return undefined
  const object = node['object'] as AnyNode | undefined
  const property = node['property'] as AnyNode | undefined
  if (object?.['name'] !== 'Effect') return undefined
  const name = property?.['name']
  return typeof name === 'string' ? name : undefined
}

/** True when a function node's body is exactly `Effect.void`. */
export const returnsEffectVoid = (handler: AnyNode | undefined): boolean => {
  if (!handler) return false
  if (handler.type !== 'ArrowFunctionExpression' && handler.type !== 'FunctionExpression') {
    return false
  }
  const body = handler['body'] as AnyNode | undefined
  const expression =
    body?.type === 'BlockStatement'
      ? (() => {
          const statements = (body['body'] as readonly AnyNode[] | undefined) ?? []
          if (statements.length !== 1 || statements[0]?.type !== 'ReturnStatement') return undefined
          return statements[0]?.['argument'] as AnyNode | undefined
        })()
      : body
  return effectMember(expression) === 'void'
}

/** The single expression a function returns, or `undefined` when it does more. */
const returnedExpression = (handler: AnyNode): AnyNode | undefined => {
  const body = handler['body'] as AnyNode | undefined
  if (body?.type !== 'BlockStatement') return body
  const statements = (body['body'] as readonly AnyNode[] | undefined) ?? []
  if (statements.length !== 1 || statements[0]?.type !== 'ReturnStatement') return undefined
  return statements[0]?.['argument'] as AnyNode | undefined
}

/**
 * True when a handler that takes no parameter — or only `_`-prefixed ones, the
 * written way of saying "unused" — answers with a constant success:
 * `() => Effect.succeed(x)`, `() => Effect.succeedNone`, `() => Effect.succeedSome(x)`.
 * That is `Effect.orElseSucceed` spelled as a `catch`, and it loses the failure
 * just as completely. A handler that names its parameter is left alone — it may
 * well derive the fallback from the error, which is ordinary handling.
 */
export const returnsConstantSuccess = (handler: AnyNode | undefined): boolean => {
  if (!handler) return false
  if (handler.type !== 'ArrowFunctionExpression' && handler.type !== 'FunctionExpression') {
    return false
  }
  const params = (handler['params'] as readonly AnyNode[] | undefined) ?? []
  const ignoresError = params.every(
    (param) => param.type === 'Identifier' && String(param['name']).startsWith('_')
  )
  if (!ignoresError) return false
  const expression = returnedExpression(handler)
  if (!expression) return false
  if (effectMember(expression) === 'succeedNone') return true
  if (expression.type !== 'CallExpression') return false
  const member = effectMember(expression['callee'] as AnyNode | undefined)
  return member === 'succeed' || member === 'succeedSome'
}

/**
 * Combinators that KEEP the failure as a value. The call alone is not a swallow;
 * what the code then does with a Failure is — see `discardingCheckOn`.
 */
export const KEEPING_MEMBERS: ReadonlySet<string> = new Set(['result', 'exit'])

/** Combinators whose handler receives the kept `Result` / `Exit`. */
const MAPPING_MEMBERS: ReadonlySet<string> = new Set(['map', 'flatMap', 'andThen'])

/** Combinators whose presence in a Failure arm means the failure still propagates. */
const PROPAGATING_MEMBERS: ReadonlySet<string> = new Set([
  'fail',
  'failSync',
  'failCause',
  'failCauseSync',
  'die',
  'dieMessage',
  'interrupt',
])

const isFunctionNode = (node: AnyNode | undefined): boolean =>
  node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression'

/** `Result.<member>` / `Exit.<member>`, read off the AST. */
const resultModuleMember = (node: AnyNode | undefined): string | undefined => {
  if (!node || node.type !== 'MemberExpression' || node['computed'] === true) return undefined
  const object = node['object'] as AnyNode | undefined
  if (object?.['name'] !== 'Result' && object?.['name'] !== 'Exit') return undefined
  const name = (node['property'] as AnyNode | undefined)?.['name']
  return typeof name === 'string' ? name : undefined
}

const isFunctionNodeOrDeclaration = (node: AnyNode | undefined): boolean =>
  isFunctionNode(node) || node?.type === 'FunctionDeclaration'

const isIdentifierNamed = (node: AnyNode | undefined, name: string): boolean =>
  node?.type === 'Identifier' && node['name'] === name

/**
 * Which way a test reads the binding: `'failure'` when it is true on a Failure
 * (`r._tag === 'Failure'`, `Result.isFailure(r)`, `Exit.isFailure(e)`, and
 * either of those inside an `||`), `'success'` when it is true only on a
 * Success (`=== 'Success'`, `isSuccess`, and either inside an `&&`), and
 * `undefined` when it says nothing about the binding.
 */
export const failurePolarity = (
  test: AnyNode | undefined,
  name: string
): 'failure' | 'success' | undefined => {
  if (!test) return undefined
  const invert = (p: 'failure' | 'success' | undefined) =>
    p === 'failure' ? 'success' : p === 'success' ? 'failure' : undefined
  if (test.type === 'UnaryExpression' && test['operator'] === '!') {
    return invert(failurePolarity(test['argument'] as AnyNode, name))
  }
  if (test.type === 'LogicalExpression') {
    const sides = [test['left'], test['right']].map((side) =>
      failurePolarity(side as AnyNode, name)
    )
    if (test['operator'] === '||' && sides.includes('failure')) return 'failure'
    if (test['operator'] === '&&' && sides.includes('success')) return 'success'
    return undefined
  }
  if (test.type === 'CallExpression') {
    const member = resultModuleMember(test['callee'] as AnyNode)
    const [subject] = (test['arguments'] as readonly AnyNode[] | undefined) ?? []
    if (!isIdentifierNamed(subject, name)) return undefined
    return member === 'isFailure' ? 'failure' : member === 'isSuccess' ? 'success' : undefined
  }
  if (test.type === 'BinaryExpression') {
    const operator = test['operator']
    const sides = [test['left'], test['right']] as readonly AnyNode[]
    const readsTag = sides.some(
      (side) =>
        side?.type === 'MemberExpression' &&
        side['computed'] !== true &&
        isIdentifierNamed(side['object'] as AnyNode, name) &&
        (side['property'] as AnyNode | undefined)?.['name'] === '_tag'
    )
    const tag = sides.find((side) => side?.type === 'Literal')?.['value']
    if (!readsTag || (tag !== 'Failure' && tag !== 'Success')) return undefined
    const direct = tag === 'Failure' ? 'failure' : 'success'
    if (operator === '===' || operator === '==') return direct
    if (operator === '!==' || operator === '!=') return invert(direct)
  }
  return undefined
}

/** True when a handler takes no parameter, or only `_`-prefixed ones. */
const ignoresItsArgument = (handler: AnyNode | undefined): boolean =>
  isFunctionNode(handler) &&
  ((handler?.['params'] as readonly AnyNode[] | undefined) ?? []).every(
    (param) => param.type === 'Identifier' && String(param['name']).startsWith('_')
  )

/** True when a conditional combinator's handler discards the failure. */
export const discardsFailure = (handler: AnyNode | undefined): boolean =>
  returnsEffectVoid(handler) || returnsConstantSuccess(handler)

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Pins invariant I15 and standing rule E6: a swallowed failure (`Effect.ignore`, `ignoreCause`, `orElseSucceed`, `option`, `catch`/`catchCause`/`catchDefect` with a handler returning `Effect.void` or a constant success) is preceded in the same pipe by a `tapError*`/`tapCause`, or carries an `// effect-swallow: <reason>` line.',
      recommended: true,
      url: 'https://github.com/sovrium/sovrium/blob/main/docs/architecture/patterns/effect-conventions.md',
    },
    schema: [
      {
        type: 'object',
        properties: { keptFailures: { type: 'boolean' } },
        additionalProperties: false,
      },
    ],
    messages: {
      unloggedSwallow:
        '`Effect.{{member}}` discards a failure with no trace: nothing is logged, no metric ' +
        'moves, and the success path continues on a value that was never produced. Six live ' +
        'defects had exactly this shape — a storage outage substituting an empty buffer that ' +
        'then passed `maxFileSize`, dropped audit rows, a DB error rendered as "not yet ' +
        'authorized", a dashboard of zeros indistinguishable from a quiet day. Put an ' +
        '`Effect.tapCause(logError)` EARLIER in this pipe (a tap after the swallow sees ' +
        'nothing — the failure is already gone), or write `// effect-swallow: <reason>` above ' +
        'this site. Standing rule E6, see docs/architecture/patterns/effect-conventions.md.',
      unloggedResultSwallow:
        '`Effect.{{member}}` keeps the failure as a value, and the Failure arm below then ' +
        'answers without reading it: the failure is discarded exactly as `orElseSucceed` ' +
        'would discard it, with no trace. Three recipient lookups fell back to naming nobody ' +
        'this way. Put an `Effect.tapCause(logError)` on the effect BEFORE `Effect.{{member}}`, ' +
        'or use the failure in that arm (return, map or log `.failure` / `.cause`), or write ' +
        '`// effect-swallow: <reason>` above this site. Standing rule E6, see ' +
        'docs/architecture/patterns/effect-conventions.md.',
      markerWithoutReason:
        'An `effect-swallow:` marker with no reason exempts this site while explaining nothing. ' +
        'Write `// effect-swallow: <why losing this failure is correct>`. The written reason is ' +
        'the deliverable — roughly 60 swallows accumulated in `src/` precisely because nothing ' +
        'ever asked for one.',
    },
  },

  create(context) {
    const sourceCode = context.sourceCode
    /** The kept-failure check is opt-in until the `src/` sites it reports are drained. */
    const keptFailures =
      (context.options[0] as { readonly keptFailures?: boolean } | undefined)?.keptFailures === true

    /** Marker verdicts indexed by the line the comment ends on. */
    const markerByEndLine = new Map<number, 'ok' | 'no-reason'>()
    for (const comment of sourceCode.getAllComments()) {
      const verdict = classifySwallowComment(comment.value)
      const line = comment.loc?.end.line
      if (verdict === undefined || line === undefined) continue
      if (verdict === 'ok' || !markerByEndLine.has(line)) markerByEndLine.set(line, verdict)
    }

    const isStatementLike = (node: AnyNode): boolean =>
      node.type.endsWith('Statement') ||
      node.type === 'VariableDeclaration' ||
      node.type === 'ExportNamedDeclaration' ||
      node.type === 'ExportDefaultDeclaration' ||
      node.type === 'PropertyDefinition' ||
      node.type === 'Property'

    /** Every node in the subtree rooted at `node`. */
    const subtree = (node: AnyNode): readonly AnyNode[] => {
      const keys = sourceCode.visitorKeys[node.type] ?? []
      return [
        node,
        ...keys.flatMap((key) => {
          const value = node[key]
          const children = Array.isArray(value) ? value : [value]
          return children
            .filter((child): child is AnyNode => Boolean(child) && typeof child?.type === 'string')
            .flatMap(subtree)
        }),
      ]
    }

    /**
     * True when an observer appears in the SAME pipe, strictly before the
     * swallow. Both pipe spellings are handled: `p.pipe(a, b)` and the standalone
     * `pipe(p, a, b)` — the latter is how `effect`'s function form reads, and
     * missing it would silently exempt nothing and report everything.
     */
    const observedEarlierInPipe = (ancestors: readonly AnyNode[]): boolean => {
      for (let i = ancestors.length - 1; i >= 0; i -= 1) {
        const candidate = ancestors[i]
        if (!candidate || candidate.type !== 'CallExpression') continue
        const callee = candidate['callee'] as AnyNode | undefined
        const isMethodPipe =
          callee?.type === 'MemberExpression' &&
          callee['computed'] !== true &&
          (callee['property'] as AnyNode | undefined)?.['name'] === 'pipe'
        const isFunctionPipe = callee?.type === 'Identifier' && callee['name'] === 'pipe'
        if (!isMethodPipe && !isFunctionPipe) continue

        const args = (candidate['arguments'] as readonly AnyNode[] | undefined) ?? []
        // The pipe stage that contains the swallow is the one on the path down.
        const childOnPath = ancestors[i + 1]
        const index = args.findIndex((a) => a === childOnPath)
        if (index < 0) continue
        return args
          .slice(0, index)
          .some((earlier) =>
            subtree(earlier).some((n) => OBSERVER_MEMBERS.has(effectMember(n) ?? ''))
          )
      }
      return false
    }

    /** True when an exemption comment sits directly above the site. */
    const exemptionAbove = (
      node: AnyNode,
      ancestors: readonly AnyNode[],
      extraAnchors: readonly AnyNode[] = []
    ): 'ok' | 'no-reason' | undefined => {
      const statement = [...ancestors].reverse().find(isStatementLike)
      const anchors = [node, ...extraAnchors, ...(statement ? [statement] : [])]
        .map(
          (n) => (n['loc'] as { readonly start: { readonly line: number } } | undefined)?.start.line
        )
        .filter((l): l is number => typeof l === 'number')
      const verdicts = anchors
        .map((line) => markerByEndLine.get(line - 1))
        .filter((v): v is 'ok' | 'no-reason' => v !== undefined)
      if (verdicts.includes('ok')) return 'ok'
      return verdicts.includes('no-reason') ? 'no-reason' : undefined
    }

    /**
     * True when `name` is READ anywhere under `node` — a property key or a
     * non-computed member name merely spelling the same word does not count.
     */
    const references = (node: AnyNode, name: string): boolean => {
      if (isIdentifierNamed(node, name)) return true
      const keys = sourceCode.visitorKeys[node.type] ?? []
      return keys.some((key) => {
        if (key === 'property' && node.type === 'MemberExpression' && node['computed'] !== true) {
          return false
        }
        if (
          key === 'key' &&
          node.type === 'Property' &&
          node['computed'] !== true &&
          node['shorthand'] !== true
        ) {
          return false
        }
        const value = node[key]
        const children = Array.isArray(value) ? value : [value]
        return children
          .filter((child): child is AnyNode => Boolean(child) && typeof child?.type === 'string')
          .some((child) => references(child, name))
      })
    }

    /**
     * True when a Failure arm answers without the failure: it never reads the
     * binding, and it neither throws nor fails/dies (a failure converted into
     * another failure still propagates — that is not a swallow). A statement
     * arm must also leave the block (`return`/`continue`/`break`), so an arm
     * that merely records something and falls through is left alone.
     */
    const armDiscards = (arm: AnyNode | undefined, name: string): boolean => {
      if (!arm || references(arm, name)) return false
      const nodes = subtree(arm)
      if (nodes.some((n) => n.type === 'ThrowStatement')) return false
      if (nodes.some((n) => PROPAGATING_MEMBERS.has(effectMember(n) ?? ''))) return false
      if (!arm.type.endsWith('Statement')) return true
      const last =
        arm.type === 'BlockStatement'
          ? ((arm['body'] as readonly AnyNode[] | undefined) ?? []).at(-1)
          : arm
      return (
        last?.type === 'ReturnStatement' ||
        last?.type === 'ContinueStatement' ||
        last?.type === 'BreakStatement'
      )
    }

    /** True when somewhere under `scope` the kept failure `name` is discarded. */
    const discardingCheckOn = (scope: AnyNode, name: string): boolean =>
      subtree(scope).some((n) => {
        if (n.type === 'IfStatement' || n.type === 'ConditionalExpression') {
          const polarity = failurePolarity(n['test'] as AnyNode, name)
          if (polarity === 'failure') return armDiscards(n['consequent'] as AnyNode, name)
          if (polarity === 'success') return armDiscards(n['alternate'] as AnyNode, name)
          return false
        }
        if (n.type === 'CallExpression' && resultModuleMember(n['callee'] as AnyNode) === 'match') {
          const [subject, cases] = (n['arguments'] as readonly AnyNode[] | undefined) ?? []
          if (!isIdentifierNamed(subject, name) || cases?.type !== 'ObjectExpression') return false
          const onFailure = ((cases['properties'] as readonly AnyNode[] | undefined) ?? []).find(
            (prop) =>
              prop.type === 'Property' &&
              (prop['key'] as AnyNode | undefined)?.['name'] === 'onFailure'
          )
          return ignoresItsArgument(onFailure?.['value'] as AnyNode | undefined)
        }
        return false
      })

    /** A handler `(r) => …` with a single named parameter: its name and body. */
    const handlerBinding = (
      handler: AnyNode | undefined
    ): { readonly name: string; readonly scope: AnyNode } | undefined => {
      if (!isFunctionNode(handler)) return undefined
      const [param] = (handler?.['params'] as readonly AnyNode[] | undefined) ?? []
      if (param?.type !== 'Identifier') return undefined
      return { name: String(param['name']), scope: handler?.['body'] as AnyNode }
    }

    /** `Effect.map(fn)` / `flatMap` / `andThen` as a pipe stage: its handler. */
    const mappingStageHandler = (stage: AnyNode | undefined): AnyNode | undefined => {
      if (stage?.type !== 'CallExpression') return undefined
      if (!MAPPING_MEMBERS.has(effectMember(stage['callee'] as AnyNode) ?? '')) return undefined
      const args = (stage['arguments'] as readonly AnyNode[] | undefined) ?? []
      return args.length === 1 ? args[0] : undefined
    }

    const isPipeCall = (node: AnyNode | undefined): boolean => {
      if (node?.type !== 'CallExpression') return false
      const callee = node['callee'] as AnyNode | undefined
      return (
        (callee?.type === 'MemberExpression' &&
          callee['computed'] !== true &&
          (callee['property'] as AnyNode | undefined)?.['name'] === 'pipe') ||
        (callee?.type === 'Identifier' && callee['name'] === 'pipe')
      )
    }

    /**
     * Where the kept `Result`/`Exit` of the CALL `call` (`Effect.result(x)`) is
     * read: a generator binding, a data-first `Effect.map(call, fn)`, or a
     * `call.pipe(Effect.map(fn))`. Returns the binding and an extra anchor for
     * the exemption comment (the mapping call, which is where an author puts it).
     */
    const bindingOfCall = (
      call: AnyNode,
      ancestors: readonly AnyNode[]
    ):
      { readonly name: string; readonly scope: AnyNode; readonly anchor?: AnyNode } | undefined => {
      const parent = ancestors.at(-1)
      if (parent?.type === 'YieldExpression' && parent['delegate'] === true) {
        const declarator = ancestors.at(-2)
        const id = declarator?.['id'] as AnyNode | undefined
        if (declarator?.type !== 'VariableDeclarator' || id?.type !== 'Identifier') return undefined
        const fn = [...ancestors].reverse().find(isFunctionNodeOrDeclaration)
        return fn ? { name: String(id['name']), scope: fn['body'] as AnyNode } : undefined
      }
      if (
        parent?.type === 'CallExpression' &&
        MAPPING_MEMBERS.has(effectMember(parent['callee'] as AnyNode) ?? '')
      ) {
        const args = (parent['arguments'] as readonly AnyNode[] | undefined) ?? []
        if (args[0] !== call) return undefined
        const binding = handlerBinding(args[1])
        return binding ? { ...binding, anchor: parent } : undefined
      }
      if (
        parent?.type === 'MemberExpression' &&
        parent['object'] === call &&
        isPipeCall(ancestors.at(-2))
      ) {
        const pipeCall = ancestors.at(-2) as AnyNode
        const [first] = (pipeCall['arguments'] as readonly AnyNode[] | undefined) ?? []
        const binding = handlerBinding(mappingStageHandler(first))
        return binding ? { ...binding, anchor: pipeCall } : undefined
      }
      return undefined
    }

    /** The REFERENCE form `x.pipe(Effect.result, Effect.map(fn))`: the next stage's handler. */
    const bindingOfReference = (
      node: AnyNode,
      ancestors: readonly AnyNode[]
    ): { readonly name: string; readonly scope: AnyNode } | undefined => {
      const parent = ancestors.at(-1)
      if (!isPipeCall(parent)) return undefined
      const args = (parent?.['arguments'] as readonly AnyNode[] | undefined) ?? []
      const index = args.indexOf(node)
      if (index < 0) return undefined
      return handlerBinding(mappingStageHandler(args[index + 1]))
    }

    /** Report a kept-then-discarded failure unless observed or explained. */
    const checkKeptFailure = (
      member: string,
      node: AnyNode,
      ancestors: readonly AnyNode[]
    ): void => {
      const parent = ancestors.at(-1)
      const isCallee = parent?.type === 'CallExpression' && parent['callee'] === node
      const site = isCallee && parent ? parent : node
      const siteAncestors = isCallee ? ancestors.slice(0, -1) : ancestors
      const binding = isCallee
        ? bindingOfCall(site, siteAncestors)
        : bindingOfReference(node, ancestors)
      if (!binding || !discardingCheckOn(binding.scope, binding.name)) return
      const observed = isCallee
        ? ((site['arguments'] as readonly AnyNode[] | undefined) ?? []).some((arg) =>
            subtree(arg).some((n) => OBSERVER_MEMBERS.has(effectMember(n) ?? ''))
          )
        : observedEarlierInPipe([...ancestors, node])
      if (observed) return
      const anchor = 'anchor' in binding ? binding.anchor : undefined
      const verdict = exemptionAbove(site, siteAncestors, anchor ? [anchor] : [])
      if (verdict === 'ok') return
      context.report({
        node: site as never,
        messageId: verdict === 'no-reason' ? 'markerWithoutReason' : 'unloggedResultSwallow',
        data: { member },
      })
    }

    return {
      'Program:exit'(program) {
        const walk = (node: AnyNode, ancestors: readonly AnyNode[]): void => {
          const member = effectMember(node)
          if (keptFailures && member !== undefined && KEEPING_MEMBERS.has(member)) {
            checkKeptFailure(member, node, ancestors)
          }
          if (member !== undefined) {
            const parent = ancestors.at(-1)
            const isCallee = parent?.type === 'CallExpression' && parent['callee'] === node
            const swallows =
              SWALLOW_MEMBERS.has(member) ||
              (CONDITIONAL_SWALLOW_MEMBERS.has(member) &&
                isCallee &&
                discardsFailure(
                  ((parent['arguments'] as readonly AnyNode[] | undefined) ?? []).at(-1)
                ))
            if (swallows) {
              // Report at the whole call when there is one, so the disable
              // comment and the suppression entry land on the visible site.
              const site = isCallee && parent ? parent : node
              const siteAncestors = isCallee ? ancestors.slice(0, -1) : ancestors
              const verdict = exemptionAbove(site, siteAncestors)
              if (verdict === 'no-reason') {
                context.report({ node: site as never, messageId: 'markerWithoutReason' })
              } else if (verdict === undefined && !observedEarlierInPipe([...ancestors, node])) {
                context.report({
                  node: site as never,
                  messageId: 'unloggedSwallow',
                  data: { member },
                })
              }
            }
          }
          const keys = sourceCode.visitorKeys[node.type] ?? []
          for (const key of keys) {
            const value = node[key]
            const children = Array.isArray(value) ? value : [value]
            for (const child of children) {
              if (child && typeof (child as AnyNode).type === 'string') {
                walk(child as AnyNode, [...ancestors, node])
              }
            }
          }
        }
        walk(program as unknown as AnyNode, [])
      },
    }
  },
}

export default rule
