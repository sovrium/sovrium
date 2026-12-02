/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * The row keys a paging read endpoint orders by, named in its own answer.
 *
 * A grid bound to such an endpoint holds one page, so it cannot sort in the
 * browser: a header asks the server with `?sort=<key>:<direction>`. The endpoint
 * is the only party that knows which keys it can order by (a label it computes
 * for display, such as a role's readable name, is not one), so it says so here,
 * and the grid offers a sort control on exactly those columns. Same idea as
 * `appliedQuery`: the answer states what the endpoint does, and the grid reads it
 * rather than a config key repeating it.
 */
export const sortKeysSchema = Schema.Array(Schema.String).annotate({
  description:
    'The row keys this endpoint orders by with `?sort=<key>:<direction>`. A grid bound to it offers a sort control on these columns only.',
})
