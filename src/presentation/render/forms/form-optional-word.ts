/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createContext, useContext } from 'react'

/**
 * Which fields a hosted form marks (`display.requiredMark`), as its labels read it.
 *
 * The word after each optional field's label, in the page language, when the
 * form marks its optional fields (`optional`); `undefined` when it marks its
 * required ones with `*` (`asterisk`, the default). Provided once around the
 * form's body, so every label that draws the required mark reads the same answer
 * without the choice being threaded through each question's renderer.
 */
export const OptionalWordContext = createContext<string | undefined>(undefined)

/** The word the enclosing form writes after an optional label, if it marks optional fields. */
export const useOptionalWord = (): string | undefined => useContext(OptionalWordContext)
