/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `@desktop-bundle` spec files each desktop story owns beside its
 * mocked-panel spec: the criteria only the BUILT app can prove, run by
 * `bun run test:desktop:bundle` (ADR-015 A1). Read by `check-progress.ts`
 * as entries of its additional-spec-files map.
 */
const START_PROJECT_BUNDLE_SPEC = 'specs/desktop/bundle/start-project.spec.ts'

export const DESKTOP_BUNDLE_SPEC_FILES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['US-DESKTOP-JOURNEYS-FIRST-APP', ['specs/desktop/bundle/first-chat.spec.ts']],
  ['US-DESKTOP-JOURNEYS-FIND-MY-WAY', ['specs/desktop/bundle/panel-rail.spec.ts']],
  ['US-DESKTOP-JOURNEYS-TWO-APPS', ['specs/desktop/bundle/two-windows.spec.ts']],
  ['US-DESKTOP-JOURNEYS-COME-BACK', ['specs/desktop/bundle/reopen.spec.ts']],
  ['US-DESKTOP-APP-PANE-SIGN-IN', ['specs/desktop/bundle/pane-first-account.spec.ts']],
  ['US-DESKTOP-DOWNLOAD-MODEL', ['specs/desktop/bundle/download-model.spec.ts']],
  ['US-DESKTOP-START-PROJECT-001', [START_PROJECT_BUNDLE_SPEC]],
  ['US-DESKTOP-START-PROJECT-002', [START_PROJECT_BUNDLE_SPEC]],
  ['US-DESKTOP-START-PROJECT-004', [START_PROJECT_BUNDLE_SPEC]],
  ['US-DESKTOP-START-PROJECT-005', [START_PROJECT_BUNDLE_SPEC]],
]

/** The spec files listed for more than one story above. */
const SHARED_FILES: ReadonlySet<string> = new Set(
  DESKTOP_BUNDLE_SPEC_FILES.flatMap(([, files]) => files).filter(
    (file, index, all) => all.indexOf(file) !== index
  )
)

/** `test.describe('<label>'`, its label captured. */
const DESCRIBE = /test\.describe(?:\.\w+)?\(\s*['"`]([^'"`]+)['"`]/g

/**
 * The part of a bundle spec file whose tests prove `usId`'s criteria. A file
 * shared by several stories groups each story's tests under a describe
 * labelled `<usId>: …`, so each story is credited with the tests of its own
 * describes (and any test before the first describe), never another story's:
 * otherwise every story sharing the file would list the others' ids as its
 * own. A file listed for one story only is read whole.
 */
export const sidecarTestsFor = (usId: string, file: string, content: string): string => {
  if (!SHARED_FILES.has(file)) return content
  const starts = [...content.matchAll(DESCRIBE)]
  const preamble = content.slice(0, starts[0]?.index ?? content.length)
  const owned = starts
    .map((match, i) => ({
      label: match[1] ?? '',
      body: content.slice(match.index, starts[i + 1]?.index ?? content.length),
    }))
    .filter(({ label }) => label.startsWith(`${usId}:`))
    .map(({ body }) => body)
  return [preamble, ...owned].join('\n')
}
