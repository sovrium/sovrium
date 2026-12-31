/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `sovrium init` says about a flag naming where the project starts from,
 * or the checksum it must have, when the flag was given no value: often a
 * variable nobody set. A blank app, or a config whose checksum nobody compared,
 * is not what the person asked for, so nothing is fetched and nothing written.
 */

import { IMPORT_FETCH_SOURCES } from '@/domain/models/import/import-source'

/** The four flags as the command line gives them: whether each is there, and its value. */
export interface StartFlags {
  readonly from?: string | undefined
  readonly fromGiven: boolean
  readonly fromUrl?: string | undefined
  readonly fromUrlGiven: boolean
  readonly fromBundle?: string | undefined
  readonly fromBundleGiven: boolean
  readonly expectSha256?: string | undefined
  readonly expectSha256Given: boolean
}

/** A refusal, in the parts every refusal of a command has. */
interface Refusal {
  readonly headline: string
  readonly detail: readonly string[]
  readonly guidance: string
}

const refusalOf = (
  flag: string,
  missing: string,
  takes: readonly string[],
  example: string
): Refusal => ({
  headline: `${flag} was given no ${missing}, so nothing was written.`,
  detail: [...takes, 'If the value comes from a variable, check that it is set.'],
  guidance: `Give it one, or leave the flag out:\n  sovrium init <dir> ${example}`,
})

/** Whether a flag is on the command line with nothing to read, blanks included. */
const isMissing = (given: boolean, value: string | undefined): boolean =>
  given && (value ?? '').trim() === ''

/** The refusal of the first of the four given no value, or `undefined` when none is. */
export const unvaluedStartOf = (flags: StartFlags): Refusal | undefined => {
  if (isMissing(flags.fromGiven, flags.from))
    return refusalOf(
      '--from',
      'source',
      ['It takes one of:', ...IMPORT_FETCH_SOURCES.map(({ uri }) => `  ${uri}`)],
      '--from airtable:<baseId>'
    )
  if (isMissing(flags.fromUrlGiven, flags.fromUrl))
    return refusalOf(
      '--from-url',
      'address',
      ['It takes the https:// address of a published YAML or JSON config.'],
      '--from-url https://example.com/app.yaml'
    )
  if (isMissing(flags.fromBundleGiven, flags.fromBundle))
    return refusalOf(
      '--from-bundle',
      'archive',
      [
        'It takes an archive written by sovrium bundle: an https:// address, a file: URL or a path.',
      ],
      '--from-bundle ./app.tar.gz'
    )
  if (isMissing(flags.expectSha256Given, flags.expectSha256))
    return refusalOf(
      '--expect-sha256',
      'checksum',
      ['It takes the sha256 that --inspect prints, 64 hexadecimal characters.'],
      '--from-url <address> --expect-sha256 <sha256>'
    )
  return undefined
}
