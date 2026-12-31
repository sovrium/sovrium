#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The fake vendor server `sovrium import fetch` is tested against, run from a
 * shell.
 *
 *     bun run dev:import-vendor
 *
 * It serves the pinned samples under `scripts/baselines/import-sources/` on
 * loopback (the server itself is `specs/fixtures/import-vendor-server.ts`,
 * shared with the E2E specs), prints the line to export, and stays up until
 * Ctrl-C:
 *
 *     SOVRIUM_IMPORT_FETCH_BASE_URL=http://127.0.0.1:<port>
 *
 * With it exported, `sovrium import fetch <scheme>:<id>` (and anything built on
 * it) reads the samples instead of the vendor. A route's `{param}` segments
 * accept any id, so any fixture id works; the routes each tool answers are
 * listed below the URL. Any non-empty token passes the server's auth check.
 */

import { resolve } from 'node:path'
import {
  IMPORT_FETCH_BASE_URL_ENV,
  loadImportContracts,
  startImportVendorServer,
} from '../../specs/fixtures/import-vendor-server'

const ROOT = resolve(import.meta.dir, '..', '..')

const vendor = await startImportVendorServer({ root: ROOT })
const routes = loadImportContracts(ROOT)
  .toSorted((a, b) => a.tool.localeCompare(b.tool))
  .flatMap((contract) => [
    `  ${contract.tool}`,
    ...contract.fake.routes.map((route) => `    ${route.method} /${contract.tool}${route.path}`),
  ])

console.log(`${IMPORT_FETCH_BASE_URL_ENV}=${vendor.url}`)
console.log('')
console.log(`Serving ${vendor.tools.length} tool(s); a {param} segment accepts any id:`)
routes.forEach((line) => console.log(line))
console.log('')
console.log('Ctrl-C stops the server.')

const stop = (): void => {
  void vendor.close().then(() => process.exit(0))
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
