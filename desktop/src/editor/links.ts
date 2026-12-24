/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every address the editor opens, each opened in the person's browser through
 * the native side (`openExternal`), never in this window: no `window.open`, no
 * link to the web inside the panel. The native side opens Sovrium's own sites
 * and Ollama's download page, and nothing else ([internal ref] point 7).
 */

import type { EditorLocale } from './copy'

/** The Sovrium Cloud waiting list, the Cloud app's home page: "Put online" and Sovrium Cloud AI. */
export const CLOUD_WAITLIST_URL = 'https://cloud.sovrium.com/'

/** Where Ollama is downloaded, for a local model on a computer that does not have it yet. */
export const OLLAMA_DOWNLOAD_URL = 'https://ollama.com/download'

/** The free self-hosting guide, in the interface language. */
export const selfHostingGuideUrl = (locale: EditorLocale): string =>
  `https://sovrium.com/${locale}/docs/deploy`
