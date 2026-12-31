/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one file layout every app is written in: which parts of a configuration
 * have a file of their own, and what that file is called.
 *
 * Each member of a key of {@link LAYOUT_MEMBER_KEYS} has its file,
 * `config/<key>/<name>.yaml`; each key of {@link LAYOUT_SINGLE_KEYS} has one,
 * `config/<key>.yaml`; the keys of {@link LAYOUT_ROOT_KEYS} stay in the root
 * file. Only the first keys of an app are split, never what is inside one, and
 * each is in exactly one of the three groups: a key added to the schema fails
 * this module's test until it is given its place. No other code spells these
 * paths: it asks here.
 *
 * A name comes from a person, a bundle or an import. It is data, never a path:
 * one that cannot name a file on every system a project moves between is made
 * safe, and the thing itself keeps its name.
 */

import { singularOf, storedNameOf } from '@/domain/kernel/matching/business-name-match'
import type { App } from './app'

/** The keys whose every member has a file of its own, named after it; a decision's after its id. */
export const LAYOUT_MEMBER_KEYS = [
  'tables',
  'pages',
  'forms',
  'automations',
  'components',
  'agents',
  'connections',
  'signatures',
  'buckets',
  'actions',
  'readModels',
  'systemSources',
  'decisions',
] as const satisfies readonly (keyof App)[]

/** The keys kept in one file each: one block, or a list of short lines read together. */
export const LAYOUT_SINGLE_KEYS = [
  'auth',
  'design',
  'languages',
  'analytics',
  'consent',
  'notifications',
  'llms',
  'install',
  'palette',
  'postgres',
  'env',
  'redirects',
  'links',
  'assets',
  'glossary',
] as const satisfies readonly (keyof App)[]

/**
 * The keys the root file keeps: a word or a line each, and `sharedFolders`,
 * which is read in the root file alone.
 */
export const LAYOUT_ROOT_KEYS = [
  'name',
  'displayName',
  'version',
  'description',
  'badge',
  'admin',
  'sharedFolders',
] as const satisfies readonly (keyof App)[]

/** A key whose every member has a file of its own. */
export type LayoutMemberKey = (typeof LAYOUT_MEMBER_KEYS)[number]

/** A key kept in one file. */
export type LayoutSingleKey = (typeof LAYOUT_SINGLE_KEYS)[number]

/** What the name of a file holding a page's own piece starts with: no part's own file does. */
const PIECE_PREFIX = '_'

const FOLDER = 'config'

const folderOf = (key: LayoutMemberKey): string => `${FOLDER}/${key}`

/** Every folder the layout writes in, from the folder of the root file. */
export const LAYOUT_FOLDERS: readonly string[] = [FOLDER, ...LAYOUT_MEMBER_KEYS.map(folderOf)]

/** The characters no file name may hold on one system or another. */
const UNSAFE_CHARACTER = /[<>:"/\\|?*\p{Cc}]/u

/** The names Windows keeps for its devices, whatever follows a dot. */
const RESERVED = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*)?$/i

/** The longest name kept, in bytes: room is left for the number and the ending. */
const LONGEST_NAME = 200

const bytesOf = (text: string): number => new TextEncoder().encode(text).byteLength

/** `name` within the length a file name may have, cut between two characters. */
const withinLength = (name: string): string =>
  bytesOf(name) <= LONGEST_NAME
    ? name
    : [...name]
        .reduce(
          (kept, character) =>
            bytesOf(kept) + bytesOf(character) > LONGEST_NAME ? kept : `${kept}${character}`,
          ''
        )
        .replace(/[. ]+$/, '')

const isSafeName = (name: string): boolean =>
  name !== '' &&
  !UNSAFE_CHARACTER.test(name) &&
  !name.startsWith(PIECE_PREFIX) &&
  !name.startsWith('.') &&
  !/[. ]$/.test(name) &&
  !RESERVED.test(name)

/** What the file of a member is called, before any number: its name, made safe when it must be. */
const fileNameOf = (key: LayoutMemberKey, name: string): string =>
  withinLength(
    isSafeName(name) ? name : (storedNameOf(name)?.replaceAll('_', '-') ?? singularOf(key))
  )

/**
 * A place as two places are told apart: without letter case, since
 * `Person.yaml` and `person.yaml` are one file on some volumes, and without the
 * invisible characters some leave out of a name.
 */
export const comparedPlace = (place: string): string =>
  place
    .replace(/\p{Cf}/gu, '')
    .normalize('NFC')
    .toUpperCase()
    .normalize('NFC')

/** The first of `name`, `name-2`, `name-3`… in `folder` that is free. */
const freePlace = (
  folder: string,
  name: string,
  isTaken: (place: string) => boolean,
  count = 1
): string => {
  const numbered = count === 1 ? name : `${name}-${String(count)}`
  const place = `${folder}/${numbered}.yaml`
  // A name Windows reserves is no more free than one a file already has.
  return RESERVED.test(numbered) || isTaken(place)
    ? freePlace(folder, name, isTaken, count + 1)
    : place
}

/**
 * The file a new member of `key` called `name` is written in, from the folder
 * of the root file.
 *
 * @param isTaken - whether something already stands at a place.
 */
export const memberPlaceOf = (
  key: LayoutMemberKey,
  name: string,
  isTaken: (place: string) => boolean = () => false
): string => freePlace(folderOf(key), fileNameOf(key, name), isTaken)

/**
 * The file `key` is written in when the app gains it, from the folder of the
 * root file.
 *
 * @param isTaken - whether something already stands at a place.
 */
export const singlePlaceOf = (
  key: LayoutSingleKey,
  isTaken: (place: string) => boolean = () => false
): string => freePlace(FOLDER, key, isTaken)
