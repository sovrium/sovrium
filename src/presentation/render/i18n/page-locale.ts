/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Languages } from '@/domain/models/app/languages'

/**
 * The BCP 47 locale of the page language, for an island that formats dates in
 * the browser: the declared language's `locale`, else the page's own language
 * tag (a page's `meta.lang`), else undefined so the island keeps its default.
 */
export const pageLocaleOf = (
  currentLang: string | undefined,
  languages: Languages | undefined
): string | undefined =>
  languages?.supported.find((language) => language.code === currentLang)?.locale ?? currentLang
