/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The validate runs `Config Compatibility` (`scripts/drift/check-config-compatibility.ts`)
 * derives from its probe tables: each guide row's probes beside their controls,
 * and the pending probes whose row is not written yet. Writes the probe configs
 * into the run's scratch directory; the check owns the spawning and the judging.
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PENDING_PROBES, probesForRow } from './config-compatibility-probes'
import { probeConfig } from './config-compatibility-probes/shapes'
import type { GuideRow } from './upgrade-guide'

/** One `sovrium validate` run and what its verdict must be. */
export interface Entry {
  /** What the report calls it. */
  readonly label: string
  readonly path: string
  /**
   * `valid`: live configs and probe controls. `valid-or-named`: frozen
   * configs. `refused-citing`: a removed-key probe. `canary`: a config with a
   * nonsense key, which MUST read as a bare refusal — the proof, on live
   * `validate` output, that this parser can see the failure it exists for.
   * `pending`: a probe written ahead of its removal whose guide row does not
   * exist yet — its key must still be ACCEPTED; refused with no row is a
   * removal the guide does not announce.
   */
  readonly expect: 'valid' | 'valid-or-named' | 'refused-citing' | 'canary' | 'pending'
  readonly row?: GuideRow
}

export const writeJson = (dir: string, name: string, value: unknown): string => {
  const path = join(dir, `${name}.json`)
  writeFileSync(path, JSON.stringify(value, null, 2))
  return path
}

export const probeEntries = (
  dir: string,
  rows: readonly GuideRow[],
  controls: Map<string, string>
): readonly Entry[] =>
  rows.flatMap((row, rowIndex) =>
    (probesForRow(row.removed) ?? []).flatMap((probe, probeIndex) => {
      const key = JSON.stringify(probeConfig(probe, 'valid'))
      const control =
        controls.get(key) ?? writeJson(dir, `control-${controls.size}`, probeConfig(probe, 'valid'))
      controls.set(key, control)
      const refused = writeJson(
        dir,
        `probe-${rowIndex}-${probeIndex}`,
        probeConfig(probe, 'refused')
      )
      return [
        {
          label: `guide row ${row.removed} (probe ${probeIndex + 1})`,
          path: refused,
          expect: 'refused-citing',
          row,
        },
        {
          label: `guide row ${row.removed} (control ${probeIndex + 1})`,
          path: control,
          expect: 'valid',
        },
      ] satisfies readonly Entry[]
    })
  )

/** Pending probes whose guide row is not written yet: the key must still be accepted. */
export const pendingEntries = (
  dir: string,
  waiting: readonly string[],
  controls: Map<string, string>
): readonly Entry[] =>
  waiting.flatMap((key, keyIndex) =>
    (PENDING_PROBES.get(key) ?? []).flatMap((probe, probeIndex) => {
      const controlKey = JSON.stringify(probeConfig(probe, 'valid'))
      const control =
        controls.get(controlKey) ??
        writeJson(dir, `control-${controls.size}`, probeConfig(probe, 'valid'))
      controls.set(controlKey, control)
      return [
        {
          label: `pending probe ${key} (probe ${probeIndex + 1})`,
          path: writeJson(dir, `pending-${keyIndex}-${probeIndex}`, probeConfig(probe, 'refused')),
          expect: 'pending',
        },
        {
          label: `pending probe ${key} (control ${probeIndex + 1})`,
          path: control,
          expect: 'valid',
        },
      ] satisfies readonly Entry[]
    })
  )
