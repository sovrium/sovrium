/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { usableLocale } from './usable-locale'

/**
 * The decimal mark `locale` writes a number with: `.` in English, `,` in
 * French. Read for the digits a number is stored in (0 to 9), so a language
 * with digits of its own never mixes its mark with them.
 */
export const decimalMarkOf = (locale: string): string =>
  new Intl.NumberFormat(usableLocale(locale), { numberingSystem: 'latn' })
    .formatToParts(1.5)
    .find((part) => part.type === 'decimal')?.value ?? '.'
