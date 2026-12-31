/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computeInputDefaultClasses } from './input-default-classes'

/**
 * A record sheet's box input: the input, dimmed while the record loads. The
 * sheet draws it, and the server resolves the form's `input` part over it. Its
 * own module, so only the sheet's island carries it.
 */
export const computeDrawerInputClasses = (): string =>
  `${computeInputDefaultClasses()} disabled:cursor-not-allowed disabled:opacity-60`
