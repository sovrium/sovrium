/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The persona folders of `[internal ref]`, as one list.
 *
 * Every platform user story sits under a folder named for whom it is written
 * (`as-developer/`, `as-business-admin/`, ...). Three consumers need that set:
 *
 * - `check-progress.ts` strips the folder before it derives a story's expected
 * id (`as-developer/cli/init-command.md` → `[internal ref]`) and its spec
 * path;
 * - `docs-coverage.ts` walks the folders for the `User Story → Docs Coverage`
 *   denominator;
 * - `generate-embedded-docs.ts` walks them for the Behaviour blocks a manifest's
 *   `stories:` entries cite, and `build-binary.ts` reads the same list to tell a
 *   full checkout from the public mirror.
 *
 * Each used to hold its own copy. When `as-business-owner/` arrived, every copy
 * missed it, and the failure was a misleading one: `progress --strict` asked
 * for `[internal ref]-…` ids instead of naming the unknown folder.
 * So the folders are declared once, here, and `user-story-personas.test.ts`
 * fails when a `[internal ref]*` directory exists that this list lacks.
 *
 * `template-apps/` and `business-apps/` are not persona folders: the first has
 * its own id rule (`[internal ref]-<SLUG>-NNN`), the second describes Sovrium's own
 * apps rather than the product and stays out of the manual's denominator.
 */

/** The user-story tree, repo-relative. */
export const USER_STORIES_ROOT = 'docs/user-stories'

/**
 * The persona folders, in the order the manual generator walks them. The order
 * matters there: on a duplicate id the first folder wins, so a new persona is
 * appended, never inserted.
 */
export const PERSONA_FOLDERS: readonly string[] = [
  'as-developer',
  'as-end-user',
  'as-business-admin',
  'as-business-owner',
]

/** {@link PERSONA_FOLDERS} as repo-relative roots (`[internal ref]…`). */
export const PERSONA_STORY_ROOTS: readonly string[] = PERSONA_FOLDERS.map(
  (folder) => `${USER_STORIES_ROOT}/${folder}`
)

/**
 * A user-story path relative to `[internal ref]`, without its persona
 * folder. A path under no persona folder (a template's `stories.md`, a root
 * file) comes back unchanged.
 */
export const stripPersonaFolder = (usRelativePath: string): string => {
  const folder = PERSONA_FOLDERS.find((candidate) => usRelativePath.startsWith(`${candidate}/`))
  return folder === undefined ? usRelativePath : usRelativePath.slice(folder.length + 1)
}
