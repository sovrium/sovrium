/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type Server } from 'node:http'

/**
 * A local stand-in for the host `sovrium init --template <owner>/<repo>`
 * downloads from: it serves `tarball` as the default branch of
 * `acme/their-template`, and nothing else. Name it in `SOVRIUM_TEMPLATE_HOST`.
 */
export function startTarballServer(tarball: Buffer): Promise<{ server: Server; origin: string }> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      if (req.url === '/acme/their-template/tar.gz/HEAD') {
        res.writeHead(200, { 'Content-Type': 'application/x-gzip' })
        res.end(tarball)
        return
      }
      res.writeHead(404)
      res.end('not found')
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      resolve({ server, origin: `http://127.0.0.1:${port}` })
    })
  })
}
