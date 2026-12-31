/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An `ESLint` instance over the REAL config that builds no TypeScript program,
 * for unit tests that pin a config's verdicts.
 *
 * ## Why
 *
 * Under the real config, `parserOptions.project` (`tsconfig.eslint-typed.json`,
 * set by `functional.config.ts` and `total-dispatch.config.ts`) makes
 * typescript-eslint build the whole repository's type-aware program inside the
 * test process. That costs memory:
 *
 * - `boundaries.config.test.ts` alone would take more than 12 GB;
 * - `infrastructure.config.test.ts` alone would take 4 GB, and Bun's
 *   `--isolate` does not hand that heap back to the files after it in the same
 *   process.
 *
 * The `TypeCheck & Unit Tests` job runs them beside the declaration emit and
 * the Effect diagnostics (its MEMORY note in `.github/workflows/ci.yml`).
 *
 * ## What it keeps and drops
 *
 * The parser gets no project (`project: false`, `projectService: false`), and the
 * rules whose own metadata says they need type information
 * (`meta.docs.requiresTypeChecking`: `naming-convention`,
 * `switch-exhaustiveness-check` and several `functional/*` rules) are removed by
 * `ruleFilter`. Every other rule of the real config, its file scoping and its
 * import-resolver settings still apply. The type-aware rules are not lost: the
 * `Lint` gate runs every one of them over every file.
 *
 * `disallowAutomaticSingleRunInference` stays set: with no program it is inert,
 * and it keeps the `CI=true` single-run trap (`boundaries.config.test.ts`)
 * closed if a project ever comes back.
 */

import { ESLint } from 'eslint'

type PluginRules = Readonly<
  Record<
    string,
    {
      readonly rules?: Readonly<
        Record<
          string,
          { readonly meta?: { readonly docs?: { readonly requiresTypeChecking?: boolean } } }
        >
      >
    }
  >
>

/** A predicate over rule ids, read from the plugins the real config loads. */
export const typeCheckedRules = async (
  cwd: string,
  probeFile: string
): Promise<(ruleId: string) => boolean> => {
  const config = await new ESLint({ cwd }).calculateConfigForFile(probeFile)
  const plugins: PluginRules = config.plugins ?? {}
  return (ruleId) => {
    const slash = ruleId.lastIndexOf('/')
    if (slash < 0) return false
    const rule = plugins[ruleId.slice(0, slash)]?.rules?.[ruleId.slice(slash + 1)]
    return rule?.meta?.docs?.requiresTypeChecking === true
  }
}

/**
 * The real config, minus the TypeScript program and the rules that need it.
 * `probeFile` is any file the typed config applies to (its plugins are read
 * from there).
 */
export const untypedEslint = async (cwd: string, probeFile: string): Promise<ESLint> => {
  const requiresTypeChecking = await typeCheckedRules(cwd, probeFile)
  return new ESLint({
    cwd,
    overrideConfig: [
      {
        languageOptions: {
          parserOptions: {
            disallowAutomaticSingleRunInference: true,
            project: false,
            projectService: false,
          },
        },
      },
    ],
    ruleFilter: ({ ruleId }) => !requiresTypeChecking(ruleId),
  })
}
