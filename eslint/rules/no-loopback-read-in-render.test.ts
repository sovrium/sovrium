/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './no-loopback-read-in-render'

/**
 * Behavioural contract for `sovrium/no-loopback-read-in-render`. The config
 * carries an explicit `files` glob and the TypeScript parser: a `.ts` filename
 * with neither lints NOTHING, and every silence below would pass vacuously.
 * The first describe block is the positive control that rules that out.
 */
const linter = new Linter({ configType: 'flat' })
const config = [
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-loopback-read-in-render': rule } } },
    rules: { 'sovrium/no-loopback-read-in-render': 'error' },
    languageOptions: {
      parser,
      ecmaVersion: 2022 as const,
      sourceType: 'module' as const,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
] as unknown as Linter.Config[]

const ids = (source: string): readonly string[] => {
  const messages = linter.verify(source, config, 'src/presentation/render/resolve/x.ts')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) throw new Error(fatal.map((m) => m.message).join('; '))
  return messages.map((m) => m.messageId ?? '?')
}

describe('an import of a module that answers a request in this process is reported', () => {
  test('the loopback reader, by alias and by relative path', () => {
    expect(
      ids(
        `import { systemRowsFetcher } from '@/infrastructure/egress/system-rows-fetcher'\n` +
          `import { systemRecordFetcher } from '../../../infrastructure/egress/system-rows-fetcher'`
      )
    ).toEqual(['loopbackModule', 'loopbackModule'])
  })

  test('the in-process hop, the self-request handler and the AppSelfDispatch port', () => {
    expect(
      ids(
        `import { inProcessAnswer } from '@/infrastructure/egress/in-process-hop'\n` +
          `import { sendToSelf } from '@/infrastructure/server/self-request-handler'\n` +
          `import { AppSelfDispatch } from '@/application/ports/services/app-self-dispatch'`
      )
    ).toEqual(['loopbackModule', 'loopbackModule', 'loopbackModule'])
  })

  test('a type-only import of one counts too', () => {
    expect(
      ids(`import type { SelfDispatchMark } from '@/application/ports/services/app-self-dispatch'`)
    ).toEqual(['loopbackModule'])
  })
})

describe('the injected seam is reported, one report per site', () => {
  test('an import of each seam type, wherever it comes from', () => {
    expect(
      ids(
        `import type { SystemRowsFetcher } from '@/presentation/render/resolve/first-object-redirect-resolver'\n` +
          `import type { SystemRecordFetcher } from './page-system-record-binding'\n` +
          `import type { FetchSystemPage, PageRenderResult } from '@/application/ports/services/page-renderer'`
      )
    ).toEqual(['loopbackSeam', 'loopbackSeam', 'loopbackSeam'])
  })

  test('a declaration of a seam type', () => {
    expect(
      ids(
        `export type SystemRowsFetcher = (endpoint: string) => Promise<unknown>\n` +
          `export interface FetchSystemPage { (path: string): Promise<unknown> }`
      )
    ).toEqual(['loopbackSeam', 'loopbackSeam'])
  })
})

describe('what is not a loopback read stays silent', () => {
  test('the batch route dispatching its entries in process (DEC-1650)', () => {
    expect(
      ids(
        `import { runBatchReads } from '@/application/use-cases/tables/run-batch-reads'\n` +
          `import type { Hono } from 'hono'\n` +
          `export const answer = (hono: Hono, req: Request) => hono.fetch(req)`
      )
    ).toEqual([])
  })

  test('a read port, a look-alike module name and an unrelated type', () => {
    expect(
      ids(
        `import type { ReadTableAsCaller } from '@/application/ports/services/page-renderer'\n` +
          `import { x } from '@/infrastructure/egress/system-rows-fetcher-helpers'\n` +
          `type SystemRowsFetcherLike = () => void`
      )
    ).toEqual([])
  })
})
