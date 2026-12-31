/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The templates a script can boot, and the auth environment a booted template
 * needs to be usable past its sign-in wall.
 *
 * Extracted from `scripts/dev/app-template.ts` so the behaviour capture finds
 * the same hosts and builds the same environment shape. The two differ only in
 * the VALUES: the interactive preview uses fixed per-slug dev constants a person
 * can type, the capture generates fresh secrets per run.
 *
 * WHY THE ENV IS INJECTED BY A SCRIPT AND NOT READ FROM A FILE: a template's
 * `.env.example` is PUBLISHED with it and scaffolded by `sovrium init`, so every
 * line in it is a placeholder a stranger reads. Preview secrets written there
 * would ship to every user of the template.
 *
 * Imported by `scripts/dev/app-template.ts` and
 * `scripts/harness/console-capture/behaviour/host-profile.ts`.
 */

import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { TEMPLATES_ROOT } from './template-root'

/** The templates root, repo-relative — see `template-root.ts`. */
export const TEMPLATES_DIR = TEMPLATES_ROOT

/**
 * Every `src/templates/<slug>/` that ships an `app.yaml`, sorted. A read failure
 * THROWS rather than reporting zero templates — an empty list would read as a
 * healthy, empty tree.
 */
export const discoverTemplateSlugs = async (
  root: string = TEMPLATES_DIR
): Promise<readonly string[]> => {
  const entries = await readdir(root, { withFileTypes: true })
  return entries
    .filter((e) => e.isDirectory() && existsSync(join(root, e.name, 'app.yaml')))
    .map((e) => e.name)
    .toSorted((a, b) => a.localeCompare(b))
}

/** The auth variables a booted template reads: its secret and its first admin. */
export interface PreviewAuthEnv {
  readonly AUTH_SECRET: string
  readonly AUTH_ADMIN_EMAIL: string
  readonly AUTH_ADMIN_PASSWORD: string
  readonly AUTH_ADMIN_NAME: string
}

/** The admin a template boots with is `admin@<slug>.local`. */
export const previewAdminEmail = (slug: string): string => `admin@${slug}.local`

/**
 * The interactive preview's dev-only auth material. No encryption key is set:
 * the preview provisions its own into the template's gitignored data dir.
 */
export const previewAuthEnv = (slug: string): PreviewAuthEnv => ({
  AUTH_SECRET: `dev-preview-${slug}-secret-change-me`,
  AUTH_ADMIN_EMAIL: previewAdminEmail(slug),
  AUTH_ADMIN_PASSWORD: `${slug}-dev-admin-pw`,
  AUTH_ADMIN_NAME: 'Preview Admin',
})
