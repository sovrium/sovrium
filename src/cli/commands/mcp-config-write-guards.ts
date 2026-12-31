/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Bound 1 of ADR-022 A8 surface 10: where a config write tool may point.
 *
 * Four questions, asked in this order, each with its own refusal:
 *
 * 1. **Inside the project?** Plain `path.relative` containment, no `realpath`,
 *    matching `findProjectJailEscape` — so a symlinked temp root (`/var` →
 *    `/private/var` on macOS) is not mistaken for an escape merely because one
 *    side was canonicalised and the other was not.
 * 2. **A protected location?** Any name starting with a dot below the project
 *    folder (`.env`, `.git/`, another tool's settings), at any depth, and the
 *    data directory. A tool that can write `.env` is a credential-writing tool;
 *    a tool that can write `.git/` rewrites history.
 * 3. **A config extension?** `.yaml`, `.yml`, `.json` and nothing else.
 * 4. **A symlink?** Separate from question 1 on purpose: the TARGET can be a
 *    perfectly ordinary file inside the jail while the link is the escape hatch,
 *    so `linked.yaml` passes questions 1–3 and is refused here. The same holds
 *    for a linked DIRECTORY on the way to it: the real path of the target's
 *    folder must lie inside the project's real path, both canonicalised, so a
 *    `config/shared` link pointing elsewhere is refused too.
 *
 * Questions 1 to 3 are first asked of the path as it was spelled. Then the file
 * it really opens is found ({@link openedTarget}), questions 1 to 3 are asked
 * again of that file, and everything after bound 1 works on it. A `$ref` of a
 * candidate meets question 2 too, before its file is read ({@link refAdmission}).
 *
 * The order is what makes each refusal say the useful thing. `.env` carries no
 * allowed extension, so asking question 3 first would refuse it by talking about
 * file formats — which tells its caller nothing about why a credential file is
 * off limits, and would read as an invitation to rename it `.env.yaml`.
 *
 * Every message names WHAT was refused. A generic "not allowed" would leave a
 * caller retrying blindly.
 */

import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import {
  IMPLICIT_FIELD_ID_TOKEN,
  findImplicitFieldIdShifts,
} from '@/domain/models/app/tables/implicit-field-id-validation'
import { parseDataDir } from '@/domain/models/process-env/data-dir'
import { isPathWithin } from '@/domain/models/process-env/desktop'
import { landingPathOf } from '@/infrastructure/config/shared-folders'
import { namesComparedAt } from '@/infrastructure/filesystem/name-comparison'
import type { ConfigRefAdmission } from '@/infrastructure/config'

/** The only extensions a config file may carry. */
const CONFIG_EXTENSIONS: ReadonlySet<string> = new Set(['.yaml', '.yml', '.json'])

/**
 * Directories whose contents are never config: version control, an AI's
 * settings, and the default data directory, runtime data even while the
 * environment names another one. Every hidden name ({@link isHidden}) is
 * protected, in the project and in a shared folder; these ones also where they
 * lead, when they are links.
 */
const PROTECTED_DIRECTORIES: ReadonlyArray<string> = ['.git', '.claude', '.sovrium']

/**
 * Whether `name` starts with a dot, as another tool's settings, credentials and
 * version control are named. The project's own folder or a shared one, and a
 * folder above it, may be: only names below it are asked.
 */
const isHidden = (name: string): boolean => name.startsWith('.') && name !== '.' && name !== '..'

/** A located write target: inside the jail, and describable to its caller. */
export interface LocatedTarget {
  /** The jail this was resolved against. */
  readonly projectDir: string
  /** Absolute, resolved against the project directory. */
  readonly absolutePath: string
  /** Project-relative, in the form `_config_list_files` publishes. */
  readonly relativePath: string
}

/** Why a path may not be written, in the words its caller has to act on. */
export type TargetRefusal = { readonly refused: string }

const refuse = (message: string): TargetRefusal => ({ refused: message })

/**
 * Resolve `path` against the project directory, refusing any result that leaves
 * it.
 *
 * An absolute `path` goes through the same rule rather than a special case:
 * `resolve` returns it unchanged, and it is then inside the root or it is not.
 */
export const locateInProject = (
  projectDir: string,
  path: string
): LocatedTarget | TargetRefusal => {
  const absolutePath = resolve(projectDir, path)
  if (!isPathWithin(projectDir, absolutePath)) {
    return refuse(
      `Refused: ${path} resolves outside the project directory. The project directory is ` +
        `${projectDir}, and every file this tool may write has to stay inside it.`
    )
  }
  return { projectDir, absolutePath, relativePath: relative(projectDir, absolutePath) }
}

/**
 * The data directory, spelled the way its caller would — project-relative when
 * it sits inside the project, absolute when the operator relocated it.
 */
const nameDataDir = (projectDir: string, dataDir: string): string => {
  const rel = relative(projectDir, dataDir)
  return rel === '' || rel.startsWith('..') ? dataDir : rel
}

/** The protected location `target` sits in, named as its caller would spell it. */
const findProtectedLocation = (
  target: Readonly<LocatedTarget>,
  env: Readonly<Record<string, string | undefined>>,
  compared: (name: string) => string = (name) => name
): string | undefined => {
  const segments = target.relativePath.split(sep)
  const first = compared(segments[0] ?? '')
  const directory = PROTECTED_DIRECTORIES.find((name) => compared(name) === first)
  if (directory !== undefined) return directory
  const dotEnv = segments.find((segment) => compared(segment).startsWith(compared('.env')))
  if (dotEnv !== undefined) return dotEnv
  if (isPathWithin(target.projectDir, target.absolutePath)) {
    const hidden = segments.find((segment) => isHidden(segment) || isHidden(compared(segment)))
    if (hidden !== undefined) return hidden
  }
  return holdsTarget(target, parseDataDir(env), compared)
    ? nameDataDir(target.projectDir, parseDataDir(env))
    : undefined
}

/**
 * Whether the protected folder `folder` holds the target.
 *
 * `SOVRIUM_DATA_DIR` can legitimately be set to the project directory itself,
 * and a folder that CONTAINS the project would otherwise make every config file
 * unwritable: a "protection" that protects the config from being edited is just
 * a broken tool. So the rule applies only where the folder is a place inside, or
 * beside, the project rather than above it.
 */
const holdsTarget = (
  target: Readonly<LocatedTarget>,
  folder: string,
  compared: (name: string) => string = (name) => name
): boolean =>
  !isPathWithin(compared(folder), compared(target.projectDir)) &&
  isPathWithin(compared(folder), compared(target.absolutePath))

/** The folders above `path`, nearest first, each with the name `path` takes in it. */
const stepsTo = (
  path: string
): ReadonlyArray<{ readonly folder: string; readonly name: string }> =>
  dirname(path) === path
    ? []
    : [{ folder: dirname(path), name: basename(path) }, ...stepsTo(dirname(path))]

/**
 * The names `path` is spelled with below `root`, a real path: each one found in
 * a folder that really is `root` or inside it, however the path gets there.
 */
const namesSpelledBelow = async (root: string, path: string): Promise<readonly string[]> => {
  const steps = await Promise.all(
    stepsTo(path).map(async ({ folder, name }) => ({ name, at: await landingPathOf(folder) }))
  )
  return steps.filter(({ at }) => isPathWithin(root, at)).map(({ name }) => name)
}

/**
 * The hidden name on the way from the shared folder `root` down to a file, by
 * where it lands or as it is spelled, at any depth: a shared folder is often a
 * repository of its own, or holds several. How the shared folder itself is
 * reached is not judged. A person listed it, by hand, and no config tool
 * changes that list.
 */
const hiddenBelow = async (
  root: string,
  file: { readonly spelled: string; readonly landing: string },
  compared: (name: string) => string
): Promise<string | undefined> => {
  const spelled = await namesSpelledBelow(root, file.spelled)
  return [...relative(root, file.landing).split(sep), ...spelled].find(
    (name) => isHidden(name) || isHidden(compared(name))
  )
}

const protectedRefusal = (named: string, location: string): TargetRefusal =>
  refuse(
    `Refused: ${named} is inside ${location}, which this tool never writes. ` +
      (isHidden(basename(location))
        ? `A name starting with a dot holds another tool's settings, credentials, ` +
          `version-control state or runtime data`
        : `${location} holds runtime data`) +
      ` rather than configuration — edit it yourself if you mean to.`
  )

/**
 * Bound 1's second and third questions, both pure path arithmetic.
 *
 * `undefined` means the target passed; a {@link TargetRefusal} carries the
 * sentence explaining which rule it met. `env` names the data directory: the
 * project's own environment, the process's when absent.
 */
export const refuseProtectedOrNonConfig = (
  target: Readonly<LocatedTarget>,
  env: Readonly<Record<string, string | undefined>> = process.env
): TargetRefusal | undefined => {
  const location = findProtectedLocation(target, env)
  if (location !== undefined) return protectedRefusal(target.relativePath, location)
  return refuseNonConfig(target.absolutePath, target.relativePath)
}

/** Question 3 of the file at `absolutePath`, called `named` in its refusal. */
const refuseNonConfig = (absolutePath: string, named: string): TargetRefusal | undefined =>
  CONFIG_EXTENSIONS.has(extname(absolutePath).toLowerCase())
    ? undefined
    : refuse(
        `Refused: ${named} is not a config file. This tool writes .yaml, .yml and ` +
          `.json files only — application behaviour is declared in config, never in code.`
      )

/**
 * Bound 1's fourth question, the only one that has to touch the filesystem.
 *
 * `lstat` rather than `stat`, which is the whole point: `stat` follows the link
 * and reports on its target, so a symlink would be indistinguishable from the
 * ordinary file it points at. Then the folder: its real path and the project's
 * are compared real path to real path (so `/var` → `/private/var` is not an
 * escape), and a folder reached through a link out of the project is refused.
 */
export const refuseSymlink = async (
  target: Readonly<LocatedTarget>
): Promise<TargetRefusal | undefined> => {
  const { lstat } = await import('node:fs/promises')
  const stats = await lstat(target.absolutePath).catch(() => undefined)
  if (stats?.isSymbolicLink() === true) {
    return refuse(
      `Refused: ${target.relativePath} is a symlink. A symlink can point anywhere, including out ` +
        `of the project directory, so this tool writes real files only — name the file it points ` +
        `at instead.`
    )
  }
  const [realRoot, realFolder] = await Promise.all([
    landingPathOf(target.projectDir),
    landingPathOf(dirname(target.absolutePath)),
  ])
  return isPathWithin(realRoot, realFolder) ? undefined : leadsOutsideRefusal(target.relativePath)
}

const leadsOutsideRefusal = (named: string): TargetRefusal =>
  refuse(
    `Refused: ${named} is reached through a symlink that leads outside the ` +
      `project directory. This tool writes real files inside the project only — name a path ` +
      `whose folders are real.`
  )

/** Where a target really is, and the protected location holding it, when one does. */
interface OpenedPlace {
  readonly opened: LocatedTarget
  readonly location: string | undefined
}

/**
 * Question 2 asked of the file at `landing`, the real path `target` opens, and
 * of the path as spelled, with names compared as the volume compares them. The
 * protected folders are taken at their own real paths too, so one that is
 * itself a link is protected where it leads. `sharedRoot` is the listed folder
 * holding the file, for one read from outside the app.
 */
const openedPlaceOf = async (
  target: Readonly<LocatedTarget>,
  landing: string,
  env: Readonly<Record<string, string | undefined>>,
  sharedRoot?: string
): Promise<OpenedPlace> => {
  const dataDir = parseDataDir(env)
  const guarded = [
    ...[target.projectDir, ...(sharedRoot === undefined ? [] : [sharedRoot])].flatMap((folder) =>
      PROTECTED_DIRECTORIES.map((name) => ({ name, path: join(folder, name) }))
    ),
    { name: nameDataDir(target.projectDir, dataDir), path: dataDir },
  ]
  const [projectDir, compared, folders] = await Promise.all([
    landingPathOf(target.projectDir),
    namesComparedAt(target.projectDir, dirname(target.absolutePath)),
    Promise.all(guarded.map(async ({ name, path }) => ({ name, at: await landingPathOf(path) }))),
  ])
  const opened = { projectDir, absolutePath: landing, relativePath: relative(projectDir, landing) }
  const spelled = target.absolutePath
  const location =
    findProtectedLocation(opened, env, compared) ??
    folders.find(({ at }) => holdsTarget(opened, at, compared))?.name ??
    findProtectedLocation(target, env, compared) ??
    (await namesSpelledBelow(projectDir, spelled)).find((name) => isHidden(compared(name))) ??
    (sharedRoot === undefined
      ? undefined
      : await hiddenBelow(sharedRoot, { spelled, landing }, compared))
  return { opened, location }
}

/**
 * The target as the filesystem names it, which is what every later bound
 * judges and what the write replaces: the real project folder, and the real
 * path of the file (or the one it would have).
 *
 * Questions 1 to 3 are asked again here, of the file rather than of the
 * spelling: the path answered is the one judged.
 */
export const openedTarget = async (
  target: Readonly<LocatedTarget>,
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<LocatedTarget | TargetRefusal> => {
  const { relativePath: named } = target
  const { opened, location } = await openedPlaceOf(
    target,
    await landingPathOf(target.absolutePath),
    env
  )
  if (location !== undefined) return protectedRefusal(named, location)
  if (!isPathWithin(opened.projectDir, opened.absolutePath)) return leadsOutsideRefusal(named)
  return refuseNonConfig(opened.absolutePath, named) ?? opened
}

/** A `$ref` the writer does not follow; the message is the refusal's own sentence. */
export class RefNotAdmitted extends Error {
  override readonly name = 'RefNotAdmitted'
  constructor(
    message: string,
    /** The `$ref`, as a path from the project. */
    readonly path: string
  ) {
    super(message)
  }
}

/**
 * Where a candidate's `$ref` may point: anywhere the loader allows but a
 * protected location, judged by the file it opens and before that file is read.
 */
export const refAdmission =
  (
    projectDir: string,
    env: Readonly<Record<string, string | undefined>> = process.env
  ): ConfigRefAdmission =>
  async (absolutePath, landing, sharedRoot) => {
    const target = { projectDir, absolutePath, relativePath: relative(projectDir, absolutePath) }
    const { location } = await openedPlaceOf(target, landing, env, sharedRoot)
    if (location === undefined) return undefined
    throw new RefNotAdmitted(
      `Refused: the $ref ${target.relativePath} is inside ${location}, which this tool never ` +
        `writes and a config never points into. Write the value in the config, or point at an ` +
        `ordinary file.`,
      target.relativePath
    )
  }

/**
 * An admission for a caller that reads what may be read: a `$ref` `admit`
 * refuses is left out, and its path told to `onLeftOut`.
 */
export const refsLeftOut =
  (admit: ConfigRefAdmission, onLeftOut?: (path: string) => void): ConfigRefAdmission =>
  async (...ref) =>
    admit(...ref).catch((error: unknown) => {
      if (!(error instanceof RefNotAdmitted)) throw error
      onLeftOut?.(error.path)
      return 'left-out'
    })

/** Whether a located-or-refused result is the refusal. */
export const isTargetRefusal = (value: LocatedTarget | TargetRefusal): value is TargetRefusal =>
  'refused' in value

/** Bound 7 — an insert that renumbers positional ids is refused; one that `putsBack` a removal is judged as it. */
export const fieldIdShiftRefusal = (
  before: unknown,
  candidate: unknown,
  putsBack = false
): string | undefined => {
  const moved = findImplicitFieldIdShifts(before, candidate)
  const undoing = putsBack ? findImplicitFieldIdShifts(candidate, before) : moved
  const shifted = moved.filter((table) => undoing.includes(table))
  if (shifted.length === 0) return undefined
  return (
    `Refused: ${IMPLICIT_FIELD_ID_TOKEN} — table ${shifted.join(', ')} has fields that declare ` +
    `no \`id\`, so each id is the field's POSITION in the list. This change moves at least ` +
    `one of them, which renumbers every field after it and re-points the data behind them. ` +
    `Give every field an explicit id first, keeping the numbers they have today, and then ` +
    `insert.`
  )
}
