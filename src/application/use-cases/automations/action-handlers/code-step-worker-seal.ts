/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The worker a read model's code runs on, emptied before the code runs.
 *
 * The sealed realm (`code-step-sealed-realm.ts`) holds no host object, so the
 * code cannot reach the worker's own globals. This is the wall behind that
 * one: if a way out of the realm were ever found, nothing that reaches the
 * network, the filesystem, a process, a timer or a module would be there to
 * reach. Every such global is deleted from the worker's scope, or replaced
 * with a stub that throws when one cannot be deleted; the worker's
 * environment is already empty (`code-step-session.ts`).
 *
 * A dynamic `import()` is syntax, not a global: it can only be written by
 * code that is compiled, so every way to compile text into code in the
 * worker's realm (`eval`, and the constructors of every kind of function,
 * which a host function's `constructor` leads to) is replaced by a refusing
 * stub too. What stays is the message channel to the server (`postMessage`
 * and the message listener) and the language's own built-ins.
 *
 * Applied ONLY to a worker started for a read model: a code step keeps its
 * worker as it is.
 */

/** The globals a sealed run's worker loses: network, files, processes, timers and modules. */
export const SEALED_WORKER_REMOVED_GLOBALS: readonly string[] = [
  'fetch',
  'Bun',
  'process',
  'require',
  'module',
  'exports',
  'Buffer',
  'WebSocket',
  'EventSource',
  'XMLHttpRequest',
  'Worker',
  'SharedWorker',
  'BroadcastChannel',
  'MessageChannel',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'clearTimeout',
  'clearInterval',
  'clearImmediate',
  'eval',
  'Function',
  'ShadowRealm',
  'navigator',
  'Request',
  'Response',
  'Headers',
  'Blob',
  'File',
  'FormData',
]

const REFUSAL = 'a read model only reads records: this is not available to it'

/** A stub that throws whatever it is called or built with. */
const refusing = function refused(): never {
  // eslint-disable-next-line functional/no-throw-statements -- the stub's whole purpose is to refuse
  throw new Error(REFUSAL)
}

/** Whether `object` still holds `key` as its own property. */
const holds = (object: object, key: PropertyKey): boolean => Object.hasOwn(object, key)

/**
 * Remove `key` from `object`, or replace it with the refusing stub when it
 * cannot be removed; `false` when it can be neither (a read-only member the
 * runtime will not let go).
 */
// eslint-disable-next-line functional/prefer-immutable-types -- the worker's scope, emptied in place
const removeMember = (object: Record<PropertyKey, unknown>, key: PropertyKey): boolean => {
  try {
    // eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- emptying the worker's scope is the point
    delete object[key]
  } catch {
    // A non-configurable member: replaced below when it is writable.
  }
  if (!holds(object, key)) return true
  try {
    // eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- a member that would not go is made to refuse
    object[key] = refusing
    return object[key] === refusing
  } catch {
    return false
  }
}

/**
 * Remove one global. `Bun` is the one the runtime will not let go (it is
 * read-only on every thread), so each of its members is removed or made to
 * refuse instead; the members it will not let go either are answered.
 */
// eslint-disable-next-line functional/prefer-immutable-types -- the worker's scope, emptied in place
const removeGlobal = (scope: Record<PropertyKey, unknown>, name: string): readonly string[] => {
  if (!(name in scope)) return []
  if (removeMember(scope, name)) return []
  const kept = scope[name]
  if (kept === null || (typeof kept !== 'object' && typeof kept !== 'function')) return [name]
  const members = kept as Record<PropertyKey, unknown>
  return Reflect.ownKeys(members)
    .filter((key) => typeof key === 'string' && !removeMember(members, key))
    .map((key) => `${name}.${String(key)}`)
}

/** The prototypes of every kind of function: their `constructor` compiles text into code. */
const functionPrototypes = (): readonly object[] => [
  Object.getPrototypeOf(function plain() {}) as object,
  Object.getPrototypeOf(async function asyncKind() {}) as object,
  Object.getPrototypeOf(function* generatorKind() {}) as object,
  Object.getPrototypeOf(async function* asyncGeneratorKind() {}) as object,
]

/**
 * Empty `scope` (the worker's `globalThis`) before a sealed run: every global
 * of {@link SEALED_WORKER_REMOVED_GLOBALS} absent or refusing, and every
 * function kind's `constructor` refusing. Answers what the runtime would not
 * let go: members of `Bun` it holds read-only (in Bun 1.4.5, `Bun.fetch`,
 * `Bun.plugin`, `Bun.dns`, `Bun.env` among them), reachable only from the
 * worker's own scope, which the sealed realm gives no road to.
 */
// eslint-disable-next-line functional/prefer-immutable-types -- the worker's scope, emptied in place
export const sealWorkerScope = (scope: Record<PropertyKey, unknown>): readonly string[] => {
  const kept = SEALED_WORKER_REMOVED_GLOBALS.flatMap((name) => removeGlobal(scope, name))
  functionPrototypes().forEach((prototype) => {
    // eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- replacing the compiler a host function leads to
    Object.defineProperty(prototype, 'constructor', {
      value: refusing,
      writable: false,
      configurable: false,
    })
  })
  return kept
}
