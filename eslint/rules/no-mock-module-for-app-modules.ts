/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Rule } from 'eslint'

type Node = Rule.Node

/**
 * Ban `mock.module()` for application modules.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * Bun's `mock.module()` replaces a module in a cache that is shared by every
 * test file in the process. A unit test that mocks `@/infrastructure/foo`
 * therefore changes what EVERY later test file sees when it imports that
 * module, and whether a given file is affected depends on load order — which
 * differs between macOS and the Linux CI runner.
 *
 * The fix is dependency injection: take the collaborator as a parameter, a
 * `Context.Tag`, or an `Effect.provideService` seam, and hand the test a fake.
 *
 * THE ONE EXCEPTION, AND WHERE IT LIVES
 * -------------------------------------
 * The `@/infrastructure/database` barrel, exactly that specifier (CLAUDE.md,
 * Coding Standards). Its callers reach a process-wide connection that has no
 * injection seam yet, so the few tests that need to fake it may — but ONLY
 * through `mockDatabaseBarrel(overrides)`, and the literal call is allowed only
 * inside that helper's own file (`HELPER_FILE`). Bun patches a mocked module in
 * place and writes re-exported bindings through to their source, so a
 * hand-rolled mock reaches every later file: a stand-in `DatabaseError` without
 * `_tag` replaces the leaf domain module's, and a restore taken from the mocked
 * `import * as` namespace re-installs the fake `db`. The helper snapshots the
 * genuine surface from the deep modules and restores from that snapshot in
 * `afterAll`, so it cannot do either. A deeper path under the barrel
 * (`@/infrastructure/database/drizzle/db`) is never the exception: it bypasses
 * the barrel and mocks one file beneath it.
 *
 * STATUS
 * ------
 * `error` on every `src/` unit-test file and on the helper file itself
 * (`eslint/testing.config.ts`). A file hand-rolling a barrel mock fails as
 * `barrelMockOutsideHelper`.
 *
 * WHAT COUNTS AS AN APPLICATION MODULE
 * ------------------------------------
 * Any specifier starting with `@/` (the `src/` alias), a relative specifier
 * (`./x`, `../x` — from a test under `src/` that is a source module), or one
 * naming `src/`. A bare package specifier (`nodemailer`) is a third-party
 * module and stays allowed: mocking it is still process-global, but that is a
 * judgement for the author rather than a repository law. A specifier that is
 * not a string literal is reported, since the exception cannot be verified.
 */

const EXCEPTION = '@/infrastructure/database'

/** The only file allowed to `mock.module()` the barrel by its literal specifier. */
const HELPER_FILE = 'src/infrastructure/database/drizzle/mock-database-barrel.ts'

const isHelperFile = (filename: string): boolean => {
  const normalized = filename.replaceAll('\\', '/')
  return normalized === HELPER_FILE || normalized.endsWith(`/${HELPER_FILE}`)
}

const isApplicationSpecifier = (specifier: string): boolean =>
  specifier.startsWith('@/') ||
  specifier.startsWith('./') ||
  specifier.startsWith('../') ||
  specifier.startsWith('src/') ||
  specifier.includes('/src/')

const MESSAGE =
  '`mock.module({{specifier}})` replaces an application module in the process-wide module cache, so every test file loaded after this one sees the mock — and which files those are depends on load order, which differs between macOS and the Linux CI runner. Inject the collaborator instead (a parameter, a `Context.Tag`, or `Effect.provideService`) and pass the test a fake. The only exception is the `@/infrastructure/database` barrel, and only through `mockDatabaseBarrel`.'

const BARREL_MESSAGE =
  'Mock the `@/infrastructure/database` barrel with `mockDatabaseBarrel(overrides)` from `@/infrastructure/database/drizzle/mock-database-barrel`, never a literal `mock.module()`. Bun patches the barrel in place and writes re-exported bindings through to their source, so a hand-rolled mock leaks a stand-in class to the leaf module and a restore from the mocked namespace re-installs the fake for every later file. The helper installs `{ ...real, ...overrides }` and restores the genuine surface in `afterAll`.'

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow `mock.module()` for application modules (`@/…`, relative, `src/…`); the `@/infrastructure/database` barrel only inside the `mockDatabaseBarrel` helper.',
    },
    schema: [],
    messages: { appModuleMock: MESSAGE, barrelMockOutsideHelper: BARREL_MESSAGE },
  },
  create(context) {
    return {
      CallExpression(node): void {
        const callee = node.callee
        if (
          callee.type !== 'MemberExpression' ||
          callee.computed ||
          callee.object.type !== 'Identifier' ||
          callee.object.name !== 'mock' ||
          callee.property.type !== 'Identifier' ||
          callee.property.name !== 'module'
        ) {
          return
        }
        const first = node.arguments[0]
        if (first === undefined) return
        const literal =
          first.type === 'Literal' && typeof first.value === 'string' ? first.value : undefined
        if (literal === EXCEPTION) {
          if (isHelperFile(context.filename)) return
          context.report({ node: node as Node, messageId: 'barrelMockOutsideHelper' })
          return
        }
        if (literal !== undefined && !isApplicationSpecifier(literal)) return
        context.report({
          node: node as Node,
          messageId: 'appModuleMock',
          data: { specifier: context.sourceCode.getText(first as Node) },
        })
      },
    }
  },
}

export default rule
