/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Marks answers whose files were judged. Never a value: it exists in the types alone. */
declare const filesJudged: unique symbol

/**
 * A form's answers, once every file they name was found to be one their sender
 * may name. The submissions list keeps nothing else, so no road can file an
 * answer without asking; `use-cases/forms/judge-form-files.ts` alone gives it.
 */
export type JudgedAnswers = Readonly<Record<string, unknown>> & {
  readonly [filesJudged]: true
}
