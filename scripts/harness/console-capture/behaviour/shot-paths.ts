/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a behaviour shot lands: the run folder it belongs to, and its file
 * inside that folder's gitignored `captures/`.
 *
 * ## Run folders sit beside the stories they evidence
 *
 * `docs/user-stories/REVIEWS.md` fixes the folder name — `YYYY-MM-DD`, with an
 * optional `-HH-MM-SS` — and puts each review next to the surface's stories. The
 * console's stories are split into `dashboard/` and `design-system/`, so a console or
 * auth shot is routed by its ROUTE: `/design-system/**` goes to the design-system
 * group, everything else (the auth flow included) to dashboard. A template's own pages
 * go to `reviews/<run-id>/` beside its stories (`templateStoriesDir`). The synthetic
 * kitchen-sink has no story folder, so its app pages ride in the dashboard group under
 * `captures/kitchen-sink/app/`.
 *
 * ## Inside `captures/`
 *
 * `<scope>/<scenario>[/<item>]/<state>/<viewport>-<scheme>[-pNN].png`, plus
 * `<viewport>-<scheme>.shot.json` beside the PNG — the record that makes the run
 * resumable. The scope says whose shot it is: `app/<dataset>` in a template's own
 * folder, `<host>/{app,console,auth}/<dataset>` in a console group, and
 * `_shared/<group>/<host>/<dataset>` for the auth and account pages every host serves
 * alike — one folder per host and dataset, as a single `_shared/<group>/` would let the
 * last host overwrite the others.
 *
 * Every segment goes through `kebabSegment`, and {@link assertDistinctFiles}
 * refuses a campaign in which two jobs would write one file — the failure a
 * sanitiser makes possible is two names folding into one, silently.
 *
 * Pure.
 */

import { templateStoriesDir } from '../../../lib/template-names'
import { kebabSegment } from '../capture-file-names'
import type { ShotJob } from './matrix'
import type { HostKind } from './shot-record'

export const CONSOLE_STORIES = 'docs/user-stories/as-business-admin/admin/console'

/** The REVIEWS.md folder name: `YYYY-MM-DD`, optionally `-HH-MM-SS`. */
export const RUN_ID_PATTERN =
  /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:-(?:[01]\d|2[0-3])-[0-5]\d-[0-5]\d)?$/

export const isRunId = (raw: string): boolean => RUN_ID_PATTERN.test(raw)

/** The run id of an instant, in UTC: `2026-10-13`, or `2026-10-13-09-05-00` with the time. */
export const runIdOf = (date: Date, withTime = false): string => {
  const iso = date.toISOString()
  const day = iso.slice(0, 10)
  return withTime ? `${day}-${iso.slice(11, 19).replaceAll(':', '-')}` : day
}

export type ConsoleGroup = 'dashboard' | 'design-system'

/** `/design-system` and below → design-system; everything else → dashboard. */
export const consoleGroupOf = (route: string): ConsoleGroup =>
  route === '/design-system' || route.startsWith('/design-system/') ? 'design-system' : 'dashboard'

/** The repo-relative run folder a shot belongs to. */
export const runFolderOf = (job: ShotJob, hostKind: HostKind, runId: string): string => {
  if (job.surface === 'app' && hostKind === 'template')
    return `${templateStoriesDir(kebabSegment(job.host))}/reviews/${runId}`
  const group = job.surface === 'app' ? 'dashboard' : consoleGroupOf(job.route)
  return `${CONSOLE_STORIES}/${group}/reviews/${runId}`
}

const scopeOf = (job: ShotJob, hostKind: HostKind): readonly string[] => {
  // Keyed by host AND dataset: one `_shared/<group>/` for every host would let
  // the last host to run overwrite the others' auth and account PNGs.
  if (job.shared !== undefined) return ['_shared', job.shared, kebabSegment(job.host), job.dataset]
  if (job.surface === 'app' && hostKind === 'template') return ['app', job.dataset]
  return [kebabSegment(job.host), job.surface, job.dataset]
}

/** The shot's directory, relative to its run folder. */
export const shotDirOf = (job: ShotJob, hostKind: HostKind): string =>
  [
    'captures',
    ...scopeOf(job, hostKind),
    kebabSegment(job.scenario),
    ...(job.item === undefined ? [] : [kebabSegment(job.item)]),
    kebabSegment(job.state),
  ].join('/')

/** `desktop-light.png`, or `desktop-light-p02.png` for the second part. */
export const shotFileName = (job: Pick<ShotJob, 'viewport' | 'scheme'>, part?: number): string =>
  `${job.viewport}-${job.scheme}${part === undefined ? '' : `-p${String(part).padStart(2, '0')}`}.png`

/** `desktop-light.shot.json`: the record beside the PNG. */
export const shotRecordName = (job: Pick<ShotJob, 'viewport' | 'scheme'>): string =>
  `${job.viewport}-${job.scheme}.shot.json`

export interface ShotLocation {
  /** Repo-relative run folder. */
  readonly runFolder: string
  /** Relative to the run folder. */
  readonly dir: string
  /** Relative to the run folder. */
  readonly record: string
}

export const shotLocationOf = (job: ShotJob, hostKind: HostKind, runId: string): ShotLocation => {
  const dir = shotDirOf(job, hostKind)
  return {
    runFolder: runFolderOf(job, hostKind, runId),
    dir,
    record: `${dir}/${shotRecordName(job)}`,
  }
}

/** Throw when two jobs would write the same record file. */
export const assertDistinctFiles = (
  jobs: readonly { readonly job: ShotJob; readonly hostKind: HostKind }[],
  runId: string
): void => {
  const seen = new Map<string, string>()
  for (const { job, hostKind } of jobs) {
    const location = shotLocationOf(job, hostKind, runId)
    const file = `${location.runFolder}/${location.record}`
    const previous = seen.get(file)
    if (previous !== undefined)
      throw new Error(`${previous} and ${job.id} would both write ${file}`)
    seen.set(file, job.id)
  }
}
