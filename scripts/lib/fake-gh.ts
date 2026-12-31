/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A recording fake of the `gh` CLI for the issue-management scripts' tests.
 *
 * Answers each call from the first route whose prefix matches its argv, and
 * records every argv, so a test can assert both what was read and that a dry
 * run wrote nothing. Imported by the issue tests of `scripts/dev/`.
 */

import * as Effect from 'effect/Effect'
import { isGhWrite, type GhResult, type GhRunner } from './github-cli'

export interface FakeGh {
  readonly gh: GhRunner
  readonly calls: readonly (readonly string[])[]
  readonly writes: () => readonly (readonly string[])[]
}

export const fakeGh = (routes: readonly (readonly [readonly string[], string])[] = []): FakeGh => {
  const calls: (readonly string[])[] = []
  const gh: GhRunner = (args) => {
    calls.push(args)
    const route = routes.find(([prefix]) => prefix.every((part, index) => args[index] === part))
    const result: GhResult = { exitCode: 0, stdout: route?.[1] ?? '', stderr: '' }
    return Effect.succeed(result)
  }
  return { gh, calls, writes: () => calls.filter(isGhWrite) }
}
