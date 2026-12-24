/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The needs a template can answer, in the order a gallery shows them.
 *
 * The one list: the catalogue schema decodes each entry's `jobs.need` against
 * it, and the catalogue generator refuses a source that names anything else.
 * It lives apart from the catalogue reader so the generator can import it
 * without loading the embedded assets the reader depends on.
 */
export const TEMPLATE_NEEDS = [
  'sell',
  'hire',
  'plan',
  'collect-answers',
  'keep-track',
  'automate',
  'publish',
] as const
