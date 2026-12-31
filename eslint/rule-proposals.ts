/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Rule PROPOSALS — `sovrium/*` rules that exist, are tested, and are enabled by
 * no lint config yet. They report in one place: `bun run lint:proposals`
 * (`scripts/harness/rule-proposals.ts`), which lints their scopes with these
 * rules alone and prints a census. They fail nothing.
 *
 * ## Why not `warn` in the real config
 *
 * `bun run lint` runs with `--max-warnings 0`, so a `warn` IS a failure — a rule added
 * at `warn` over a tree with 400 standing findings turns lint red on the commit that
 * adds it. And `eslint-suppressions.json` freezes ERRORS only, so a baseline cannot
 * hold a warning either. A proposal therefore lives outside `eslint.config.ts` until
 * its scope is clean, and the flip is mechanical: move the row's
 * `files`/`ignores`/`rules` into the owning config named in `flipInto`, at `error`,
 * and delete the row. `eslint/rule-proposals.test.ts` fails a row whose rule is
 * already enabled by the real config, so a flip that forgets the deletion is visible.
 *
 * ## Why one module, not a comment per rule
 *
 * A proposal is a SCOPE as much as a rule: `no-raw-db-transaction` means nothing
 * without "except `transaction.ts`", and the census must lint exactly what the
 * flip will. Writing the scope once here is what makes the census an honest
 * preview of the flip.
 */

/**
 * One proposed rule, with the scope it will be enabled over and the change that
 * flips it. */
export interface RuleProposal {
  /** The fully-qualified rule id. */
  readonly rule: string
  readonly files: readonly string[]
  readonly ignores: readonly string[]
  /** Rule options, if any (severity is supplied by the reader). */
  readonly options?: readonly unknown[]
  /** What the rule is for. */
  readonly finding: string
  /** What drains it and enables it at `error`, read after "flips with". */
  readonly flipWith: string
  /** The config module the flip moves the row into. */
  readonly flipInto: string
  /** What the census counts on the day the row lands, for the reader's scale — re-measure, never quote. */
  readonly measuredAtLanding: string
}

export const RULE_PROPOSALS: readonly RuleProposal[] = []
