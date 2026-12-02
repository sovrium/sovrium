/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every reference implementation of the catalogue, by entry name. An entry
 * whose name is missing here has no reference yet: the date and time family
 * (it waits for the ruling on Effect `DateTime` in the browser-loaded module)
 * and the entries the evaluator or the engine computes (the list functions
 * over `current`, `let`, `LOOKUP`, the random draws, the record stamps).
 */

import { LIST_FAMILY } from './list-family'
import { LOGICAL_FAMILY } from './logical-family'
import { NUMBER_FAMILY } from './number-family'
import { TEXT_FAMILY } from './text-family'
import type { CatalogueImplementation } from './catalogue-implementation'

export const CATALOGUE_IMPLEMENTATIONS: ReadonlyMap<string, CatalogueImplementation> = new Map(
  [...LOGICAL_FAMILY, ...NUMBER_FAMILY, ...TEXT_FAMILY, ...LIST_FAMILY].map(
    (entry) => [entry.name, entry] as const
  )
)
