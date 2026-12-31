/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The probes of `Library Operations`: synthetic operation sets for the audit of
 * one set's content, and synthetic manifests for the audit of its pins.
 */

import type { Canary } from './canaries'

const healthySet = {
  format: 1,
  provider: 'canary',
  title: 'Canary',
  docsUrl: 'https://docs.example.com/api',
  baseUrl: 'https://api.example.com',
  source: {
    fetchedOn: '2026-09-24',
    licence: [{ where: 'openapi.json info.license', name: 'MIT' }],
    files: [{ url: 'https://example.com/openapi.json', sha256: 'a'.repeat(64) }],
  },
  groups: { customers: ['get-customer', 'list-customers'] },
  operations: [
    {
      name: 'get-customer',
      method: 'GET',
      path: '/customers/{id}',
      summary: 'Retrieve a customer',
      params: { id: { in: 'path', type: 'string', required: true } },
    },
    {
      name: 'list-customers',
      method: 'GET',
      path: '/customers',
      summary: 'List customers',
      params: {
        status: { in: 'query', type: 'string', enum: ['active', 'archived'] },
        page: { in: 'query', type: 'integer' },
      },
      pagination: { style: 'page', pageParam: 'page', itemsPath: 'data' },
    },
  ],
}

type CanarySet = Readonly<Record<string, unknown>>

const withOperation = (patch: Readonly<Record<string, unknown>>): CanarySet => ({
  ...healthySet,
  operations: [{ ...healthySet.operations[0], ...patch }, healthySet.operations[1]],
})

export const LIBRARY_SET_CANARIES: readonly Canary<CanarySet>[] = [
  {
    name: 'an operation carrying the vendor description',
    input: withOperation({ description: 'Retrieves the details of an existing customer.' }),
    expect: 'flag',
    why: 'The allow-list no longer runs on operations, so vendor prose would ship in the binary.',
  },
  {
    name: 'a parameter carrying the vendor description',
    input: withOperation({
      params: { id: { in: 'path', type: 'string', required: true, description: 'The id.' } },
    }),
    expect: 'flag',
    why: 'Parameters are no longer walked by the allow-list.',
  },
  {
    name: 'a summary of three sentences',
    input: withOperation({
      summary: 'Retrieve a customer. Returns the object. Fails when absent.',
    }),
    expect: 'flag',
    why: 'The one-sentence rule no longer reads the summary.',
  },
  {
    name: 'an enum value that is a sentence',
    input: withOperation({
      params: {
        id: {
          in: 'path',
          type: 'string',
          required: true,
          enum: ['this value is a whole sentence of vendor explanation text'],
        },
      },
    }),
    expect: 'flag',
    why: 'Enum values are no longer read, so prose could hide as an allowed value.',
  },
  {
    name: 'a path segment with no path parameter',
    input: withOperation({ params: {} }),
    expect: 'flag',
    why: 'The connection-level rules are no longer applied, so an operation the config loader refuses would ship.',
  },
  {
    name: 'an operation the schema refuses',
    input: withOperation({ method: 'HEAD' }),
    expect: 'flag',
    why: 'Operations are no longer decoded against ConnectionOperationSchema.',
  },
  {
    name: 'an operation no group holds',
    input: { ...healthySet, groups: { customers: ['list-customers'] } },
    expect: 'flag',
    why: 'The group index can drift from the operations it indexes.',
  },
  {
    name: 'a set with no pin date',
    input: { ...healthySet, source: { ...healthySet.source, fetchedOn: '' } },
    expect: 'flag',
    why: 'Provenance is no longer demanded.',
  },
  {
    name: 'a healthy set',
    input: healthySet,
    expect: 'silent',
    why: 'The gate flags a set satisfying every rule, so every finding it reports is noise.',
  },
  {
    name: 'a set whose vendor states no licence — REPORTED, never failed',
    input: { ...healthySet, source: { ...healthySet.source, licence: [] } },
    expect: 'silent',
    why: 'A decision of the maintainer became a build failure.',
  },
]

/** The one file the manifest probes pin. */
export const LIBRARY_PIN_CANARY_FILE = {
  file: 'openapi.json',
  url: 'https://example.com/openapi.json',
  sha256: 'a'.repeat(64),
}
const healthyManifest = {
  provider: 'canary',
  files: [LIBRARY_PIN_CANARY_FILE],
  retrieval: 'fetched-at-build',
}

export const LIBRARY_PIN_CANARIES: readonly Canary<unknown>[] = [
  {
    name: 'a manifest that pins nothing',
    input: { ...healthyManifest, files: [] },
    expect: 'flag',
    why: 'A source nobody pinned reads as pinned, and on a clone that fetched nothing the pin is all there is.',
  },
  {
    name: 'a pin with a truncated sha256',
    input: { ...healthyManifest, files: [{ ...LIBRARY_PIN_CANARY_FILE, sha256: 'a'.repeat(63) }] },
    expect: 'flag',
    why: 'A digest no download can match is accepted as a pin.',
  },
  {
    name: 'a pin at another URL than the overrides name',
    input: {
      ...healthyManifest,
      files: [{ ...LIBRARY_PIN_CANARY_FILE, url: 'https://example.com/other.json' }],
    },
    expect: 'flag',
    why: 'The two files that name the source can disagree about where it is.',
  },
  {
    name: 'a manifest whose retrieval nobody knows',
    input: { ...healthyManifest, retrieval: 'fetched' },
    expect: 'flag',
    why: 'A misspelt retrieval would be read as one of the known ones.',
  },
  {
    name: 'a healthy manifest',
    input: healthyManifest,
    expect: 'silent',
    why: 'Every manifest is flagged, so the check stops at its first assertion.',
  },
]
