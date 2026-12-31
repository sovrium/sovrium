/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium env declared [config] --json`: the variables the project's config
 * declares, each by name and the service it serves, read from the file alone.
 * No sign-in, no network, and never a value or a default: the desktop app
 * lists an app's passwords and keys from it.
 */

import { declaredEnvOf } from '@/application/use-cases/config/validate-required-env-vars'
import { PLATFORM_ENV_NAME_PATTERN } from '@/domain/models/api/automations/cloud/app-env'
import type { DeclaredEnvVar } from '@/application/use-cases/config/validate-required-env-vars'

/** One declared variable, as `env declared` prints it. */
export interface DeclaredService {
  readonly name: string
  readonly service: string
}

/** A name made readable: underscores to spaces, lower case, the first letter capital. */
export const readableName = (name: string): string => {
  const words = name.replace(/_+/g, ' ').trim().toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * Each variable the config declares, in declaration order, except the names
 * the platform sets itself: its description, else its name made readable.
 */
export const declaredServicesOf = (
  document: Readonly<Record<string, unknown>>
): readonly DeclaredService[] =>
  declaredEnvOf(document)
    .filter((entry: DeclaredEnvVar) => !PLATFORM_ENV_NAME_PATTERN.test(entry.key))
    .map((entry) => ({ name: entry.key, service: entry.description ?? readableName(entry.key) }))
