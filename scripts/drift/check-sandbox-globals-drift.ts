/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Sandbox Globals Drift Checker (standalone)
 *
 * Binds the two independently-editable declarations of the `runTypescript`
 * sandbox's global surface, which have no mechanical link between them:
 *
 *   1. RUNTIME  — the `sandbox` object literal passed to `vm.createContext`
 *      in `src/application/use-cases/automations/action-handlers/code-step-worker.ts`,
 *      the Bun Worker that runs code steps off the event loop (ADR-050).
 *      This is what user code can actually *reach* at execution time.
 *   2. COMPILE-TIME — `CODE_CONTEXT_PRELUDE` (its text asset
 *      `code-context-prelude.d.ts.txt` when present, else the inline binding;
 *      `scripts/lib/drift/code-context-prelude.ts` resolves which) in
 *      `src/infrastructure/automations/typescript-validator/layer.ts`, the
 *      ambient source every code action is type-checked against at server
 *      startup.
 *
 * Why this exists
 * ---------------
 * When they drift, the cost is a TOTAL BOOT FAILURE. A global such as
 * `Buffer`, granted by the runtime but declared nowhere the validator can see
 * (it lives in `@types/node`, which the in-process compiler never resolves),
 * makes `sovrium start` die with
 * `TSValidationError: Cannot find name 'Buffer'` on any config whose code
 * action touches it. The diagnostic names a language builtin and suggests
 * `npm i --save-dev @types/node` — useless advice, since the compiler runs
 * in-process at startup, not in the operator's IDE.
 *
 * WHY IT PROBES INSTEAD OF COMPARING TWO LISTS
 * --------------------------------------------
 * A naive "the two lists must be equal" check would be WRONG, and noisily so.
 * Most runtime globals (`URL`, `Map`, `Symbol`, `setTimeout`, …) need no
 * prelude declaration at all — they are in TypeScript's default lib, which the
 * validator already loads from the embedded corpus. Only globals absent from
 * the default lib (such as `Buffer`) need a hand-written one. Equality would
 * demand a maintained "these are fine without a declaration" allowlist, i.e. a
 * THIRD list that goes stale silently.
 *
 * So the check asserts the real invariant — RESOLVABILITY — by running each
 * runtime global through the REAL validator inside a synthetic code action. If
 * it compiles, the operator can use it; if it does not, boot breaks. No
 * default-lib allowlist to maintain, and the check exercises the actual
 * prelude, the actual compiler options and the actual embedded lib corpus
 * rather than a reimplementation of them.
 *
 * What it asserts
 * ---------------
 * A. RUNTIME → COMPILE-TIME: every global in the `sandbox` literal compiles
 *    inside a synthetic `execute()` body. A global granted at runtime but
 *    unresolvable at compile time is the boot-failure bug above.
 * B. COMPILE-TIME → RUNTIME: every ambient VALUE the prelude declares
 *    (`declare const` / `declare function` / `declare var` / `declare class`;
 *    `interface` and `type` are type-only and excluded) is present in the
 *    runtime literal. This is the mirror failure and is arguably worse: user
 *    code type-checks at boot, ships, and then dies with a `ReferenceError` in
 *    production, where nothing catches it.
 * C. The `SANDBOX_GLOBAL_NAMES` list the validator quotes in its
 *    operator-facing "not available inside a code action" hint matches the
 *    runtime literal — a hint that lies is worse than no hint.
 * D. HOST-SURFACE HONESTY: for a curated list of dangerous host names, each
 *    one either type-checks AND resolves at runtime, or fails to type-check.
 *    The forbidden middle — type-checks but is not bound — is exactly the
 *    production `ReferenceError`. See `HOST_PROBE_NAMES` for why this list is
 *    curated rather than enumerated.
 *
 * What it CANNOT see
 * ------------------
 * Only NAME resolution, never SHAPE. The prelude's hand-written `Buffer`
 * declares a subset of the real Node `Buffer` API (`from`, `alloc`, `concat`,
 * `byteLength`, `isBuffer`, and a handful of instance methods). A body calling
 * a real method the declaration omits still fails at boot, and this check stays
 * green — it proves the name resolves, not that every member does.
 *
 * Assertion D is also NOT a proof. It samples a hand-picked list, so a host
 * global nobody thought of can still slip through. Its value is that pinning
 * `lib` to `lib.es2020.d.ts` (see `compilerOptions()` in the validator) makes the
 * reachable-but-undeclared set small and stable, so a regression shows up as a
 * name crossing columns rather than as a list that needs constant curation.
 * Enumerating the runtime side is deliberately NOT attempted: `vm.createContext`
 * supplies the whole V8 intrinsic set (`Reflect`, `Proxy`, `BigInt`,
 * `globalThis`, `parseInt`, …), and no hand-written enumeration of that survives
 * a Bun/V8 bump — it would be the third-list-that-goes-stale failure this file
 * rejects everywhere else.
 *
 * Pattern doc: `docs/architecture/patterns/code-action-sandbox-surface.md`.
 *
 * Exit codes: 0 clean, 1 drift detected, 2 the check itself failed.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import vm from 'node:vm'
import { Effect } from 'effect'
import ts from 'typescript'
import { TypeScriptValidatorLive } from '@/infrastructure/automations/typescript-validator/layer'
import { TypeScriptValidator } from '@/infrastructure/automations/typescript-validator/service'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  extractPreludeBinding,
  PRELUDE_ASSET,
  PRELUDE_BINDING,
  resolvePrelude,
  VALIDATOR_SOURCE,
} from '../lib/drift/code-context-prelude'
import { assertFloor } from '../lib/drift/floors'
import { parseModule } from '../lib/ts-ast-reader'
import type { DriftOutcome } from '../lib/drift-types'

const REPO_ROOT = join(import.meta.dir, '..', '..')

const RUNTIME_SOURCE = 'src/application/use-cases/automations/action-handlers/code-step-worker.ts'

/** The `const sandbox: Record<string, unknown> = { … }` literal in `code-step-worker.ts`. */
const SANDBOX_BINDING = 'sandbox'
/** The name list the validator quotes back to the operator on an unknown name. */
const HINT_LIST_BINDING = 'SANDBOX_GLOBAL_NAMES'

/**
 * `context` is a shorthand property of the same object literal but is NOT an
 * ambient global — it is the value bound to `execute()`'s declared parameter,
 * typed by `CodeContext` in the prelude. Probing it would test nothing (the
 * synthetic body names its own parameter `context`), and requiring an ambient
 * declaration for it would be wrong.
 */
const NON_GLOBAL_SANDBOX_KEYS: ReadonlySet<string> = new Set(['context'])

/**
 * Curated host names for assertion D — capabilities an operator might plausibly
 * reach for, and which would type-check if `compilerOptions()` left `lib` unset
 * (a bare `target: ES2020` loads `lib.es2020.full.d.ts`, which chains in
 * `lib.dom.d.ts`), then throw `ReferenceError` at request time.
 *
 * This is a SAMPLE, not an enumeration, and deliberately so — see the "What it
 * CANNOT see" note in the file header. It is curated on two axes:
 *
 *  - DOM/host globals with real capability weight (network, storage, crypto,
 *    timers), i.e. the ones an operator reaches for and a reviewer worries
 *    about — not every name in `lib.dom.d.ts`.
 *  - Names a `lib` widening would drag in first.
 *
 * Adding a name here is cheap and always safe: a name that neither type-checks
 * nor resolves passes trivially.
 */
const HOST_PROBE_NAMES: readonly string[] = [
  'crypto',
  'fetch',
  'atob',
  'btoa',
  'document',
  'window',
  'navigator',
  'localStorage',
  'sessionStorage',
  'WebSocket',
  'XMLHttpRequest',
  'structuredClone',
  'queueMicrotask',
  'AbortController',
  'TextEncoder',
  'TextDecoder',
  'Blob',
  'File',
  'FormData',
  'Headers',
  'Request',
  'Response',
  'performance',
  'caches',
  'alert',
  'setInterval',
  'clearInterval',
  'process',
  'require',
]

/**
 * Anti-vacuity floor for assertion D. If the probe list is ever gutted — or a
 * refactor leaves it empty — "no forbidden-middle names found" would be
 * technically true and completely meaningless. Guards that read `undefined` and
 * report green are a live failure mode in this repo, so the floor fails LOUD.
 */
const MIN_HOST_PROBE_NAMES = 20

// =============================================================================
// Extraction — every input is read from the AST, never from a regex over text
// =============================================================================

const parse = (source: string, fileName: string): ts.SourceFile => parseModule(fileName, source)

/**
 * Find the initializer of a top-level-or-nested `const <name> = …` declaration.
 * Walks the whole tree because `sandbox` is declared inside a closure, not at
 * module scope.
 */
const findVariableInitializer = (
  sourceFile: ts.SourceFile,
  name: string
): ts.Expression | undefined => {
  const visit = (node: ts.Node): ts.Expression | undefined => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name &&
      node.initializer !== undefined
    ) {
      return node.initializer
    }
    return ts.forEachChild(node, visit)
  }
  return visit(sourceFile)
}

/**
 * Read the sandbox globals from the `vm.createContext` allowlist.
 *
 * Returns `[]` when the literal cannot be located — the caller treats that as a
 * HARD failure, not as "zero globals, all clean". A check that cannot parse its
 * source of truth must fail loud; silently reporting nothing to guard is how a
 * guard rots into decoration.
 */
export const extractSandboxGlobals = (source: string): readonly string[] => {
  const initializer = findVariableInitializer(parse(source, 'code-step-worker.ts'), SANDBOX_BINDING)
  if (initializer === undefined || !ts.isObjectLiteralExpression(initializer)) return []
  return initializer.properties
    .flatMap((property) => {
      // Shorthand (`JSON,`) forwards the host global under its own name.
      if (ts.isShorthandPropertyAssignment(property)) return [property.name.text]
      // `name: expr` (`console: consoleShim()`) grants a SHIM under that name:
      // the KEY is what user code reaches inside `vm.createContext`, whatever
      // the value. Every assertion here is about NAMES (does it resolve at
      // boot, is it bound at run time, is it in the hint list), so the key is
      // the honest unit. What this check cannot vouch for is the shim's SHAPE:
      // the default lib types `console` as the full `Console`, while a shim may
      // bind fewer methods. Computed keys and spreads name nothing statically
      // and are not recognised.
      if (
        ts.isPropertyAssignment(property) &&
        (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
      )
        return [property.name.text]
      return []
    })
    .filter((name) => !NON_GLOBAL_SANDBOX_KEYS.has(name))
}

/**
 * Read the prelude's cooked text out of an INLINE binding in the validator
 * layer. Kept under its historical name for the unit test; the run itself goes
 * through `resolvePrelude`, which prefers the text asset.
 */
export const extractPreludeSource = extractPreludeBinding

/**
 * Collect the names the prelude introduces as ambient VALUES.
 *
 * Only value declarations count. `interface Buffer` / `type BufferEncoding`
 * describe types and create no runtime binding, so they cannot promise the
 * operator something the sandbox fails to deliver.
 */
export const extractPreludeAmbientValues = (preludeSource: string): readonly string[] => {
  const sourceFile = parse(preludeSource, 'prelude.d.ts')
  return sourceFile.statements.flatMap((statement): readonly string[] => {
    const isDeclared =
      ts.canHaveModifiers(statement) &&
      (ts.getModifiers(statement) ?? []).some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)
    if (!isDeclared) return []
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.flatMap((declaration) =>
        ts.isIdentifier(declaration.name) ? [declaration.name.text] : []
      )
    }
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
      return statement.name === undefined ? [] : [statement.name.text]
    }
    return []
  })
}

/**
 * Read the `SANDBOX_GLOBAL_NAMES` string-literal array the validator quotes in
 * its operator-facing hint. Returns `undefined` when the binding is absent, so
 * the caller can distinguish "removed" from "empty".
 */
export const extractHintGlobals = (source: string): readonly string[] | undefined => {
  const initializer = findVariableInitializer(parse(source, 'layer.ts'), HINT_LIST_BINDING)
  const unwrapped =
    initializer !== undefined && ts.isAsExpression(initializer)
      ? initializer.expression
      : initializer
  if (unwrapped === undefined || !ts.isArrayLiteralExpression(unwrapped)) return undefined
  return unwrapped.elements.flatMap((element) =>
    ts.isStringLiteral(element) ? [element.text] : []
  )
}

// =============================================================================
// Probe — run the globals through the REAL validator
// =============================================================================

/**
 * A synthetic code action whose only job is to name `global` in value position.
 * A bare identifier reference is what produces TS2304/TS2580 when the name does
 * not resolve — exactly the diagnostic the boot failure surfaced.
 *
 * The body satisfies the validator's pre-tsc gate (`execute`'s first parameter
 * must be annotated `CodeContext`), so a failure here is always about the
 * global and never about the harness.
 */
const probeConfig = (globals: readonly string[]): unknown => ({
  automations: globals.map((global) => ({
    name: `sandbox-global-probe-${global}`,
    actions: [
      {
        type: 'code',
        props: {
          // The local is `__sovriumProbe`, not `probe`: a sandbox global whose
          // name collided with the local would fail with "used before its
          // declaration" instead of the unresolved-name error being tested.
          code: `async function execute(context: CodeContext) {\n  const __sovriumProbe = ${global}\n  return { ok: __sovriumProbe !== undefined, attempt: context.run.attempt }\n}\n`,
        },
      },
    ],
  })),
})

interface ProbeFailure {
  readonly global: string
  readonly message: string
}

/**
 * Keep only the leading sentence of a validator diagnostic.
 *
 * The validator now appends an operator-facing explanation of the whole sandbox
 * surface to every unresolved-name error. That is right for the operator and
 * pure noise here — this report is read by whoever just edited the allowlist,
 * and it supplies its own remediation below.
 */
export const firstSentence = (message: string): string => {
  const end = message.indexOf('. ')
  return end === -1 ? message : message.slice(0, end + 1)
}

/** Recover which global a validator failure belongs to from its automation id. */
const globalFromAutomationId = (automationId: string): string | undefined =>
  automationId.startsWith('sandbox-global-probe-')
    ? automationId.slice('sandbox-global-probe-'.length)
    : undefined

const validateProbe = async (
  globals: readonly string[]
): Promise<{ readonly automationId: string; readonly message: string } | undefined> => {
  const result = await Effect.runPromise(
    Effect.gen(function* () {
      const validator = yield* TypeScriptValidator
      yield* validator.validateAll(probeConfig(globals))
      // Effect 4: `either` -> `result`, and Either -> Result means the tags are
      // Success/Failure and the payloads are `.success`/`.failure`.
    }).pipe(Effect.provide(TypeScriptValidatorLive), Effect.result)
  )
  if (result._tag === 'Success') return undefined
  const { automationId, message } = result.failure
  return { automationId, message }
}

/**
 * Enumerate EVERY runtime global that fails to compile.
 *
 * `validateAll` short-circuits on the first failure, so a single pass would
 * report one name and hide the rest. The clean path stays one compile; on
 * failure we drop the offender and re-run, so the cost is (failures + 1)
 * compiles — ~200 ms each, and only paid when something is already broken.
 */
export const probeSandboxGlobals = async (
  globals: readonly string[]
): Promise<readonly ProbeFailure[]> => {
  const failures: ProbeFailure[] = []
  let remaining = [...globals]
  // Bounded by construction: each iteration removes at least one global.
  while (remaining.length > 0) {
    const failure = await validateProbe(remaining)
    if (failure === undefined) break
    const offender = globalFromAutomationId(failure.automationId)
    if (offender === undefined) {
      // The validator failed on something that is not one of our probes. Report
      // it rather than looping forever on an unattributable diagnostic.
      failures.push({ global: '<unattributable>', message: failure.message })
      break
    }
    failures.push({ global: offender, message: failure.message })
    remaining = remaining.filter((name) => name !== offender)
  }
  return failures
}

/**
 * Is `name` reachable inside a `vm.createContext` built from the AST-extracted
 * allowlist?
 *
 * Only the KEYS matter for a reachability question, so each is bound to an inert
 * placeholder rather than the real value. That keeps this derived from the same
 * single source of truth as every other assertion — reimplementing the sandbox
 * literal here would be the third-list problem again.
 *
 * The probe is a BARE REFERENCE, never `typeof`: `typeof undeclared` is defined
 * to return `'undefined'` without throwing, so a `typeof` probe would report
 * every unbound name as reachable and assertion D would pass vacuously.
 */
const isReachableAtRuntime = (name: string, allowlist: readonly string[]): boolean => {
  const sandbox: Record<string, unknown> = Object.fromEntries(allowlist.map((key) => [key, {}]))
  const context = vm.createContext(sandbox)
  try {
    new vm.Script(`(function () { return ${name} })()`).runInContext(context)
    return true
  } catch {
    // ReferenceError — the name is not bound. Any other throw would also mean
    // the reference could not be evaluated, which is the same answer here.
    return false
  }
}

interface HostSurfaceLie {
  readonly name: string
}

/**
 * Assertion D: find names in the forbidden middle — they type-check (so a
 * config using them boots clean) but are not bound (so they die at request
 * time).
 */
const findHostSurfaceLies = async (
  allowlist: readonly string[]
): Promise<readonly HostSurfaceLie[]> => {
  const failures = await probeSandboxGlobals(HOST_PROBE_NAMES)
  const rejectedByTypeCheck = new Set(failures.map((f) => f.global))
  return HOST_PROBE_NAMES.filter(
    (name) => !rejectedByTypeCheck.has(name) && !isReachableAtRuntime(name, allowlist)
  ).map((name) => ({ name }))
}

const hostSurfaceReport = (lies: readonly HostSurfaceLie[]): string =>
  [
    `Sandbox Globals Drift: ${lies.length} host name(s) type-check but are NOT bound at runtime`,
    '',
    ...lies.map(({ name }) => `    ${name}`),
    '',
    `  A code action naming one of these passes the startup validator, so the`,
    `  config BOOTS CLEAN and ships — and then throws`,
    `    ReferenceError: <name> is not defined`,
    `  at request time, in production, where no gate catches it.`,
    '',
    `  The usual cause is a widened \`lib\` in \`compilerOptions()\` in`,
    `    ${VALIDATOR_SOURCE}`,
    `  Leaving \`lib\` unset makes \`target: ES2020\` load \`lib.es2020.full.d.ts\`,`,
    `  which chains in \`lib.dom.d.ts\` and declares the entire DOM to code that`,
    `  cannot reach any of it. It is pinned to \`lib.es2020.d.ts\` for that reason.`,
    '',
    `  Fix by EITHER:`,
    `    1. Narrowing \`lib\` back, so the name stops resolving. OR`,
    `    2. Granting the capability for real — add it to the \`${SANDBOX_BINDING}\``,
    `       allowlist in ${RUNTIME_SOURCE}`,
    `       and to \`${HINT_LIST_BINDING}\`, following the 3-step procedure in`,
    `       docs/architecture/patterns/code-action-sandbox-surface.md.`,
  ].join('\n')

// =============================================================================
// Report
// =============================================================================

const unparseableReport = (what: string, where: string, binding: string): DriftOutcome => ({
  ok: false,
  report: [
    `Sandbox Globals Drift: could not parse the ${what}.`,
    '',
    `    expected a \`${binding}\` declaration in ${where}`,
    '',
    `  It was probably renamed or restructured. A source of truth this check`,
    `  cannot read is a surface it cannot guard, so this fails LOUD rather than`,
    `  reporting nothing to check and passing.`,
    '',
    `  Update the binding name in scripts/drift/check-sandbox-globals-drift.ts to match.`,
  ].join('\n'),
})

const probeFailureReport = (failures: readonly ProbeFailure[]): string =>
  [
    `Sandbox Globals Drift: ${failures.length} sandbox global(s) the runtime grants but the`,
    `startup validator cannot resolve`,
    '',
    ...failures.map(({ global, message }) => `    ${global}  →  ${firstSentence(message)}`),
    '',
    `  These are in the \`${SANDBOX_BINDING}\` allowlist in`,
    `    ${RUNTIME_SOURCE}`,
    `  so user code can reach them at execution time — but the startup validator`,
    `  type-checks every code action against \`${PRELUDE_BINDING}\` in`,
    `    ${VALIDATOR_SOURCE}`,
    `  and cannot see them there. Any config whose code action names one of these`,
    `  will FAIL TO BOOT with \`TSValidationError: Cannot find name '<X>'\` — a hard`,
    `  startup failure, not a degraded feature.`,
    '',
    `  Fix by EITHER:`,
    `    1. Declaring the global in ${PRELUDE_BINDING} (an ambient \`declare const\`/`,
    `       \`declare function\`, plus whatever interface its shape needs). Only do`,
    `       this for globals the TypeScript standard library does NOT already`,
    `       declare — duplicating a lib type can conflict with it. OR`,
    `    2. Removing it from the \`${SANDBOX_BINDING}\` allowlist, if the capability was`,
    `       not meant to be exposed.`,
  ].join('\n')

const undeliveredReport = (names: readonly string[]): string =>
  [
    `Sandbox Globals Drift: ${names.length} prelude-declared value(s) the runtime does NOT provide`,
    '',
    ...names.map((name) => `    ${name}`),
    '',
    `  ${PRELUDE_BINDING} in`,
    `    ${VALIDATOR_SOURCE}`,
    `  declares these as ambient VALUES, so a code action naming one type-checks`,
    `  cleanly at startup. But they are absent from the \`${SANDBOX_BINDING}\` allowlist in`,
    `    ${RUNTIME_SOURCE}`,
    `  so the binding does not exist inside \`vm.createContext\`.`,
    '',
    `  This is the boot-failure bug's mirror, and it is worse: the config boots, the`,
    `  action ships, and it dies with a \`ReferenceError\` at request time — in`,
    `  production, where no gate catches it.`,
    '',
    `  Fix by EITHER adding the global to the \`${SANDBOX_BINDING}\` allowlist, OR removing`,
    `  its declaration from ${PRELUDE_BINDING}. Type-only declarations`,
    `  (\`interface\` / \`type\`) are exempt — they create no runtime binding.`,
  ].join('\n')

const hintMismatchReport = (
  missingFromHint: readonly string[],
  staleInHint: readonly string[]
): string =>
  [
    `Sandbox Globals Drift: the operator-facing hint list is out of sync with the runtime`,
    '',
    ...(missingFromHint.length > 0
      ? [`    granted but not listed: ${missingFromHint.join(', ')}`]
      : []),
    ...(staleInHint.length > 0 ? [`    listed but not granted: ${staleInHint.join(', ')}`] : []),
    '',
    `  \`${HINT_LIST_BINDING}\` in`,
    `    ${VALIDATOR_SOURCE}`,
    `  is quoted verbatim to the operator when a code action names something the`,
    `  sandbox does not provide ("the sandbox provides only: …"). A hint that`,
    `  misreports the available surface sends the operator down exactly the kind of`,
    `  dead end this check exists to end.`,
    '',
    `  Fix: make ${HINT_LIST_BINDING} match the \`${SANDBOX_BINDING}\` allowlist in`,
    `    ${RUNTIME_SOURCE}`,
  ].join('\n')

export const runSandboxGlobalsDrift = async (root: string = REPO_ROOT): Promise<DriftOutcome> => {
  const [runtimeSource, validatorSource, preludeAsset] = await Promise.all([
    readFile(join(root, RUNTIME_SOURCE), 'utf-8'),
    readFile(join(root, VALIDATOR_SOURCE), 'utf-8'),
    // Absent is a legitimate state (the prelude is still inline); any other
    // read error propagates.
    readFile(join(root, PRELUDE_ASSET), 'utf-8').catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw error
    }),
  ])

  // Unparseable inputs fail-fast: every assertion below is derived from them,
  // so continuing would report absence of drift rather than absence of data.
  const globals = extractSandboxGlobals(runtimeSource)
  if (globals.length === 0) {
    return unparseableReport('runtime sandbox globals allowlist', RUNTIME_SOURCE, SANDBOX_BINDING)
  }
  const preludeReading = resolvePrelude(validatorSource, preludeAsset)
  if (!preludeReading.ok) {
    return {
      ok: false,
      report: [
        'Sandbox Globals Drift: could not read the validator prelude.',
        '',
        `    ${preludeReading.reason}`,
        '',
        '  A source of truth this check cannot read is a surface it cannot guard, so',
        '  this fails LOUD rather than reporting nothing to check and passing.',
      ].join('\n'),
    }
  }
  const prelude = preludeReading.text
  const hintGlobals = extractHintGlobals(validatorSource)
  if (hintGlobals === undefined) {
    return unparseableReport('operator hint globals list', VALIDATOR_SOURCE, HINT_LIST_BINDING)
  }
  // Anti-vacuity: assertion D reports "no lies found" over whatever list it is
  // handed, so an emptied list would pass silently and forever.
  assertFloor({
    check: 'check-sandbox-globals-drift',
    name: 'entr(y|ies) in HOST_PROBE_NAMES',
    actual: HOST_PROBE_NAMES.length,
    min: MIN_HOST_PROBE_NAMES,
    why:
      'Assertion D samples this list. A shrunken list still reports "no host-surface lies ' +
      'found" — technically true, and meaningless.',
  })

  const runtimeSet = new Set(globals)
  const hintSet = new Set(hintGlobals)

  // (A) Runtime → compile-time. Granted but unresolvable.
  const probeFailures = await probeSandboxGlobals(globals)
  // (B) Compile-time → runtime. The mirror: declared but never bound.
  const undelivered = extractPreludeAmbientValues(prelude).filter((name) => !runtimeSet.has(name))
  // (C) The operator-facing hint list must not misreport the surface.
  const missingFromHint = globals.filter((name) => !hintSet.has(name))
  const staleInHint = hintGlobals.filter((name) => !runtimeSet.has(name))
  // (D) Host-surface honesty: names that type-check but are never bound.
  const hostSurfaceLies = await findHostSurfaceLies(globals)

  // All three are reported TOGETHER. Adding one global to the worker alone trips
  // A and C at once; short-circuiting would surface the cosmetic hint mismatch,
  // get it fixed, and only THEN reveal the boot failure — two remediation rounds
  // for one edit. Ordered by consequence: boot failure, then production
  // ReferenceError, then misleading hint.
  const sections = [
    probeFailures.length > 0 ? probeFailureReport(probeFailures) : '',
    undelivered.length > 0 ? undeliveredReport(undelivered) : '',
    hostSurfaceLies.length > 0 ? hostSurfaceReport(hostSurfaceLies) : '',
    missingFromHint.length > 0 || staleInHint.length > 0
      ? hintMismatchReport(missingFromHint, staleInHint)
      : '',
  ].filter((section) => section !== '')

  if (sections.length > 0) {
    return {
      ok: false,
      report: `${sections.join('\n\n')}\n\n  Re-run: bun run scripts/drift/check-sandbox-globals-drift.ts`,
    }
  }

  return {
    ok: true,
    report:
      `Sandbox Globals Drift: all ${globals.length} runtime sandbox global(s) resolve in the ` +
      `startup validator (${globals.join(', ')}); ${HOST_PROBE_NAMES.length} probed host ` +
      `name(s) are consistent between type-check and runtime`,
  }
}

// =============================================================================
// Standalone CLI shim
// =============================================================================

const main = async (): Promise<void> => {
  const quiet = process.argv.includes('--quiet')
  const outcome = await runSandboxGlobalsDrift()

  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }

  if (!quiet) {
    console.log(outcome.report)
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    printStderr(`check-sandbox-globals-drift failed: ${message}`)
    process.exit(2)
  })
}
