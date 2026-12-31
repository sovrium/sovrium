/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run library:refresh <provider>` — pin a provider's vendor specification.
 *
 * Reads `scripts/library/sources/<provider>/overrides.yaml` (written by hand
 * first: it names the URLs to fetch), downloads every source byte for byte, and
 * writes `manifest.json` beside them: the URL, the date, the sha256, the size,
 * and the licence as the VENDOR states it — in the spec's `info.license`, or in
 * the overrides where the vendor states it elsewhere (a repository licence).
 * A provider whose vendor states no licence anywhere is still pinned, and the
 * command says so: whether to ship such a set is the maintainer's decision, not
 * something a script settles.
 *
 * A provider whose manifest says `"retrieval": "fetched-at-build"` gets no
 * committed copy: the download goes to the gitignored cache, where `bun run
 * library:fetch-sources` puts it on another machine, and only the manifest (its
 * new sha256) changes in the tree. So it is for `"no-pinned-address"`, except that
 * no other machine can fetch those bytes: when the vendor offers an address that
 * always serves one version, name it in the overrides and set `retrieval` to
 * `fetched-at-build` before the refresh. The hand-written manifest
 * fields (`retrieval`, `licenceNotice`, `licenceNote`) are carried over.
 *
 * Refreshing never regenerates: run `bun run build:library-operations
 * <provider>` next, and review the operation diff before committing both.
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { printDocument, printFailure } from '@/infrastructure/logging/cli-output'
import {
  CACHE_DIR,
  HAND_WRITTEN_MANIFEST_KEYS,
  MANIFEST_FILE,
  fetchBytes,
  parseSpec,
  pinnedProviders,
  readManifest,
  readOverrides,
  retrievalOf,
  sha256,
  sourceDir,
  statedLicences,
  type SourceManifest,
} from '../lib/library-sources'

const refresh = async (provider: string): Promise<void> => {
  const overrides = readOverrides(provider)
  const dir = sourceDir(provider)
  const previous = existsSync(join(dir, MANIFEST_FILE)) ? readManifest(provider) : undefined
  const handWritten = Object.fromEntries(
    HAND_WRITTEN_MANIFEST_KEYS.flatMap((key) =>
      previous?.[key] === undefined ? [] : [[key, previous[key]]]
    )
  )
  const retrieval = previous === undefined ? 'committed' : retrievalOf(previous)
  const target = retrieval !== 'committed' ? join(CACHE_DIR, provider) : dir
  mkdirSync(target, { recursive: true })
  const files = await Promise.all(
    overrides.sources.map(async ({ url, file }) => {
      const bytes = await fetchBytes(url)
      writeFileSync(join(target, file), bytes)
      return {
        file,
        url,
        sha256: sha256(bytes),
        bytes: bytes.length,
        doc: parseSpec(file, new TextDecoder().decode(bytes)),
      }
    })
  )
  const licence = statedLicences(files, overrides)
  const manifest: SourceManifest = {
    provider,
    fetchedOn: new Date().toISOString().slice(0, 10),
    files: files.map(({ file, url, sha256: digest, bytes }) => ({
      file,
      url,
      sha256: digest,
      bytes,
    })),
    licence,
    ...handWritten,
  }
  writeFileSync(join(dir, MANIFEST_FILE), `${JSON.stringify(manifest, undefined, 2)}\n`)
  printDocument([
    [
      {
        glyph: 'ok',
        text: `${provider}: pinned ${files.length} file(s) on ${manifest.fetchedOn}`,
        detail: files.map(({ file, sha256: digest }) => `${file}  sha256 ${digest.slice(0, 16)}…`),
      },
      licence.length === 0
        ? {
            glyph: 'warn',
            text: `${provider}: the vendor states no licence for this specification`,
          }
        : {
            glyph: 'ok',
            text: `licence: ${licence.map((l) => `${l.name} (${l.where})`).join('; ')}`,
          },
      ...(retrieval === 'no-pinned-address'
        ? [
            {
              glyph: 'warn' as const,
              text: `${provider}: its address serves whatever is current, so only this machine holds these bytes`,
              detail: ['generate the set now, and keep a copy of .cache/library-sources/'],
            },
          ]
        : []),
    ],
  ])
}

const main = async (): Promise<void> => {
  const requested = process.argv.slice(2).filter((arg) => !arg.startsWith('-'))
  if (requested.length === 0) {
    printFailure({
      headline: 'No provider named; nothing was fetched.',
      guidance: `Name one: bun run library:refresh <provider>. Pinned today: ${pinnedProviders().join(', ')}.`,
    })
    process.exit(1)
  }
  await requested.reduce<Promise<void>>(
    async (previous, provider) => previous.then(async () => refresh(provider)),
    Promise.resolve()
  )
}

if (import.meta.main) await main()
