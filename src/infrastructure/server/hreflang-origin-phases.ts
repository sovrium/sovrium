/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isDevModeEnabled, parseDevNoticeEnvConfig } from '@/domain/models/process-env/dev-notice'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { App } from '@/domain/models/app'
import type { StartupPhase } from '@/infrastructure/logging/startup-summary'

/**
 * Emit a warning startup phase when a multi-language app runs with no
 * `BASE_URL`: a page without an absolute canonical then publishes no hreflang
 * alternates, which costs it its language variants in search results.
 *
 * Silent in a dev session (`SOVRIUM_DEV_MODE` on): nothing there is indexed, so
 * deployment advice is noise. Silent on a single-language app, which has no
 * alternates to publish.
 */
export const collectHreflangOriginPhases = (
  app: Readonly<App>,
  baseUrl: string | undefined,
  env: ProcessEnvShape
): readonly StartupPhase[] => {
  const multiLanguage = (app.languages?.supported.length ?? 0) > 1
  if (!multiLanguage || baseUrl !== undefined) return []
  if (isDevModeEnabled(parseDevNoticeEnvConfig(env))) return []
  return [
    {
      label:
        'BASE_URL not set — pages without an absolute canonical publish no hreflang alternates ' +
        '(set BASE_URL to the public origin of this multi-language app)',
      type: 'warning' as const,
    },
  ]
}
