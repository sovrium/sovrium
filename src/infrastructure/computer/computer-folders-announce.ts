/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { computerFolderNamesOf } from '@/domain/models/app/automations/actions/computer/computer-path-service'
import { isDesktopEnv } from '@/domain/models/process-env/browser'
import { processDesktopChannel } from './computer-desktop-channel'
import type { App } from '@/domain/models/app'

/**
 * Tell the desktop app the folder names this config uses ([internal ref] D4, the
 * `folders` frame), so it can offer each one to grant: when a server boots
 * under the desktop marker, and again when a `--watch` reload boots one for a
 * changed config. The channel sends them right after the desktop's `hello`,
 * or at once when it already said it; the same names twice are sent once.
 * Nothing at all for a render or an engine without the desktop app.
 */
export const makeComputerFoldersAnnounceLayer = (
  app: App | undefined,
  options: { readonly atServerBoot: boolean }
): Layer.Layer<never> =>
  options.atServerBoot && app !== undefined && isDesktopEnv(process.env)
    ? Layer.effectDiscard(
        Effect.sync(() => processDesktopChannel().announceFolders(computerFolderNamesOf(app)))
      )
    : Layer.empty
