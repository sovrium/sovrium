/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { LoopEachActionSchema } from './each'
import { LoopRepeatActionSchema } from './repeat'

/** Loop Action — `each` walks a list, `repeat` runs a set number of times */
export const LoopActionSchema = Schema.Union([LoopEachActionSchema, LoopRepeatActionSchema])
