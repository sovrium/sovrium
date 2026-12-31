/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEFAULT_CONFIG_FILENAMES } from './default-config-files'
import { detectFormat } from './format-detection'

describe('DEFAULT_CONFIG_FILENAMES', () => {
  test('probes YAML first, then the alternate spelling, then TypeScript', () => {
    // The order IS the contract: `sovrium init` writes `app.yaml`, so a
    // directory holding both an app.yaml and an app.ts must resolve to the one
    // `init` wrote. Asserting the array wholesale (rather than membership) is
    // what pins that.
    expect([...DEFAULT_CONFIG_FILENAMES]).toEqual(['app.yaml', 'app.yml', 'app.ts'])
  })

  test('does not probe app.json, the PaaS deploy-manifest filename', () => {
    // Not a stylistic omission — a claim about a name we cannot have. `app.json`
    // is the Heroku/Scalingo/Render deploy manifest, so any user of those
    // platforms has one in their repository root already. Probing it would load
    // a manifest and refuse with `Unknown property 'repository'` rather than the
    // usage message. The reason is about the user's repository, not ours.
    //
    // The paired invariant lives in the `detectFormat` test below: `.json` stays
    // a SUPPORTED format, so `sovrium start app.json` still works. Only the
    // implicit lookup declines to guess. Asserting the absence separately from
    // the wholesale array above means a future re-add has to delete a test whose
    // name states the reason, instead of quietly editing one element.
    expect(DEFAULT_CONFIG_FILENAMES).not.toContain('app.json')
  })

  test('holds no duplicate entry', () => {
    // A duplicate would make one candidate be probed twice and shift the
    // effective priority of everything after it, silently.
    expect(new Set(DEFAULT_CONFIG_FILENAMES).size).toBe(DEFAULT_CONFIG_FILENAMES.length)
  })

  test('every candidate is a format the loader actually supports', () => {
    // Ties the list to `detectFormat`. Without this, narrowing the supported
    // extensions would orphan a candidate: discovery would happily resolve a
    // file the loader then refuses as "unsupported file format" — a config the
    // user never named, rejected for a reason they cannot act on.
    for (const filename of DEFAULT_CONFIG_FILENAMES) {
      expect(detectFormat(filename)).not.toBe('unsupported')
    }

    // The implication runs one way only. Every candidate must be loadable, but
    // not every loadable format has to be a candidate — `app.json` is loadable
    // and deliberately not probed. Pinning that here stops the asymmetry from
    // reading like an oversight to whoever edits this next.
    expect(detectFormat('app.json')).toBe('json')
  })

  test('every candidate is a bare relative filename, never a path', () => {
    // Discovery returns these verbatim to the CLI, which anchors publicDir, the
    // config hash, the content dir and the seed dir to `dirname(configPath)`.
    // A leading `./` or a separator would change what those resolve to.
    for (const filename of DEFAULT_CONFIG_FILENAMES) {
      expect(filename).not.toContain('/')
      expect(filename.startsWith('.')).toBe(false)
    }
  })
})
