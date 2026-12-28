/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { readAddress } from '../runtime/island-read'
import { ORGANIZATIONS_ADDRESS } from './organization-block'
import type { DownloadState } from '@/presentation/design/organization-settings-markup'

/** The name the answer gives its file. */
const fileNameOf = (response: Response): string =>
  /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? 'export.zip'

/**
 * Save the file under its name. `runtime/save-blob` does the same for the files
 * an action fetches; imported from here, it would be a request of its own for
 * every grid and every menu that runs one.
 */
const save = (file: Blob, name: string): void => {
  const address = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.setAttribute('href', address)
  link.setAttribute('download', name)
  link.click()
  setTimeout(() => URL.revokeObjectURL(address), 0)
}

/**
 * The download of everything the organisation holds, one at a time. It is read
 * by the page rather than followed as a link, which could say neither that it
 * is being prepared nor that it failed. Leaving the page ends it.
 */
export function useDownload(
  organization: string,
  onLost: () => void
): { readonly state: DownloadState; readonly download: () => void } {
  const [state, setState] = useState<DownloadState>('idle')
  const asked = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => asked.current?.abort(), [])

  const fetchExport = useCallback(async (): Promise<void> => {
    if (asked.current !== undefined) return
    const request = new AbortController()
    const { signal } = request
    asked.current = request
    setState('preparing')
    try {
      const address = `${ORGANIZATIONS_ADDRESS}/${organization}/export`
      const response = await readAddress(address, { signal })
      if (response.status === 404) return onLost()
      if (!response.ok) throw new Error(`export: ${response.status}`)
      save(await response.blob(), fileNameOf(response))
      setState('idle')
    } catch {
      if (!signal.aborted) setState('failed')
    } finally {
      asked.current = undefined
    }
  }, [organization, onLost])
  return { state, download: () => void fetchExport() }
}
