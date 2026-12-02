/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A write refused because the records its table's `dateDependencies` would
 * move are more than one write may move. Raised before any move, inside the
 * write's transaction, so the write itself is rolled back with it: nothing is
 * saved. The boundary answers `422 VALIDATION_ERROR` with its sentence, which
 * names no record.
 */
export class DateDependencyLimitError extends Error {
  readonly _tag = 'DateDependencyLimitError'

  constructor(message: string) {
    super(message)
    // eslint-disable-next-line functional/no-expression-statements -- Required for Error subclass
    this.name = 'DateDependencyLimitError'
  }
}
