/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { QueryClient, QueryObserver, type QueryObserverResult } from '@tanstack/react-query'
import { describe, expect, test } from 'bun:test'
import {
  recordsQueryFn,
  type FetchResult,
  type PageReader,
  type PageRequest,
} from './use-records-query'

/** A table request narrowed by `filterParam`. */
const requestFor = (filterParam: string): PageRequest => ({
  system: undefined,
  table: 'projects',
  view: undefined,
  sortParam: 'start_date:asc,id:asc',
  filterParam,
  extraParams: {},
  pageSize: 100,
})

/** A reader whose answers wait until the test settles them, keeping each read's signal. */
const pendingReader = () => {
  const reads: { readonly request: PageRequest; readonly settle: (answer: FetchResult) => void }[] =
    []
  const read: PageReader = (request) =>
    new Promise<FetchResult>((resolve, reject) => {
      request.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      reads.push({ request, settle: resolve })
    })
  return { read, reads }
}

const answer = (name: string): FetchResult => ({ records: [{ id: name, name }], total: 1 })

/** The observer's next result holding data, once it lands. */
const nextData = (
  observer: QueryObserver<FetchResult>
): Promise<QueryObserverResult<FetchResult>> =>
  new Promise((resolve) => {
    const stop = observer.subscribe((result) => {
      if (result.data !== undefined && !result.isPlaceholderData && result.isSuccess) {
        stop()
        resolve(result)
      }
    })
  })

describe('recordsQueryFn', () => {
  test('a new filter cancels the read in progress, and the view holds the second answer', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { read, reads } = pendingReader()
    const options = (filterParam: string) => {
      const request = requestFor(filterParam)
      return { queryKey: ['timeline-records', filterParam], queryFn: recordsQueryFn(request, read) }
    }
    const observer = new QueryObserver<FetchResult>(queryClient, options('first'))
    const landed = nextData(observer)
    await Promise.resolve()
    expect(reads).toHaveLength(1)

    // WHEN the view's question changes before the first answer arrives
    observer.setOptions(options('second'))
    await Promise.resolve()
    expect(reads).toHaveLength(2)

    // THEN the first read was told to stop, and the second one's answer is what the view holds
    expect(reads[0]?.request.signal?.aborted).toBe(true)
    expect(reads[1]?.request.signal?.aborted).toBe(false)
    reads[1]?.settle(answer('second'))
    expect((await landed).data).toEqual(answer('second'))
    queryClient.clear()
  })

  test('a write read again cancels the read in progress', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { read, reads } = pendingReader()
    const observer = new QueryObserver<FetchResult>(queryClient, {
      queryKey: ['timeline-records', 'one'],
      queryFn: recordsQueryFn(requestFor('one'), read),
    })
    const first = nextData(observer)
    await Promise.resolve()
    reads[0]?.settle(answer('first'))
    await first

    // GIVEN the view is reading again, its first answer still drawn
    void observer.refetch()
    await Promise.resolve()
    expect(reads).toHaveLength(2)

    // WHEN a write reads the view again before that read answers
    const afterWrite = observer.refetch({ cancelRefetch: true })
    await Promise.resolve()

    // THEN the read in progress was cancelled, and the view holds the answer read after the write
    expect(reads[1]?.request.signal?.aborted).toBe(true)
    reads[2]?.settle(answer('after the write'))
    expect((await afterWrite).data).toEqual(answer('after the write'))
    queryClient.clear()
  })
})
