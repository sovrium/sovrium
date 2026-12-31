/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** `sovrium update --help`, imported by the update command and the help map alike. */
export const UPDATE_HELP_TEXT = [
  'Usage: sovrium update [--insecure-skip-checksum]',
  '       sovrium update --check [--json] [--latest <version>]',
  '',
  'Update Sovrium to the latest version. Behaviour depends on how it was installed:',
  '  binary                        Self-replace from GitHub Releases (Unix)',
  '  homebrew                      Delegates to `brew upgrade sovrium/tap/sovrium`',
  '  scoop                         Delegates to `scoop update sovrium`',
  '  docker                        Prints the `docker pull` instruction',
  '',
  'Options:',
  '  --check                       Print the release status without changing anything.',
  '                                Exits 0 up to date, 1 update available,',
  '                                2 security update, 3 unknown',
  '  --json                        With --check: print the status as one JSON document on stdout',
  '  --latest <version>            With --check: compare with this version instead of looking',
  '                                the newest release up',
  '  --insecure-skip-checksum      Install without verifying the sha256 or the signature',
  '  --help, -h                    Show this help message',
  '',
  'Environment variables:',
  '  SOVRIUM_UPDATE_CHECK          off, on or auto (default): the check a server makes daily;',
  '                                sovrium update --check checks regardless',
  '',
  'Environment variables (advanced / test seams):',
  '  SOVRIUM_INSTALL_METHOD        Force the detected install method',
  '  SOVRIUM_DISABLE_NETWORK       Skip all network calls (offline)',
  '  SOVRIUM_UPDATE_API_HOST       Override the GitHub API host (release and advisory reads)',
  '  SOVRIUM_UPDATE_DRY_RUN        Print package-manager command instead of running',
  '',
  'Environment variables (GitHub API):',
  '  GH_TOKEN                      GitHub token sent to api.github.com only, lifting',
  '                                the anonymous rate limit (60 requests an hour)',
  '  GITHUB_TOKEN                  The same, read when GH_TOKEN is unset',
].join('\n')
