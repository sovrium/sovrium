/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `--help` text for `sovrium heap-snapshot`. Kept beside `command-help.ts`,
 * which registers it, so that file stays under its line ceiling.
 */

export const HEAP_SNAPSHOT_HELP_TEXT = [
  'Usage: sovrium heap-snapshot [--force] [--memory-limit <size>]',
  '',
  'Ask the running server to write a snapshot of its heap into heap-snapshots/ in',
  'its data directory, without stopping it. The file is readable by its owner only',
  'and opens in a browser developer tools (Memory tab, Load). It holds whatever the',
  'server had in memory: treat it as a secret. SIGUSR2 sent to the server does the same.',
  '',
  'Options:',
  '  --force                       Take it even when the memory left is smaller than the heap',
  '  --memory-limit <size>         A limit Sovrium cannot read (512M, 2G); the lower of it',
  '                                and the one it reads applies',
  '  --help, -h                    Show this help message',
  '',
  'Exit codes:',
  '  0                             The snapshot was written; its path is printed',
  '  1                             No server is running, or it refused: too little memory left',
].join('\n')
