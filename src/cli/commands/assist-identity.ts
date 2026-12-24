/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a builder window shows of its app: the app's name,
 * as the list of "Your apps" already reads it (`displayName`, else `name`),
 * read again from the file each time, so a rename or a going back shows,
 * and its logo, the file `design.logo.src` names in the app's own public
 * folder, read here and sent as its media type and bytes.
 *
 * An `https://` logo is never fetched: no request leaves the computer for a
 * logo. It reads, like an app with no logo, a file outside the public folder,
 * a file over 96 KiB or a kind of image the window does not draw, as `null`,
 * for which the window shows Sovrium's own.
 */

import { extname, join, relative, resolve } from 'node:path'
import { BUILDER_LOGO_MAX_BYTES } from '@/domain/models/api/config/builder-channel'
import { loadConfigGraph } from './mcp-config-graph'
import type { ServedApp } from './mcp-apps-list'

/** The logo as `ready` carries it. */
export interface BuilderLogo {
  readonly mediaType: 'image/svg+xml' | 'image/png' | 'image/webp' | 'image/avif' | 'image/jpeg'
  readonly base64: string
}

/** The name and the logo a window shows. */
export interface BuilderAppIdentity {
  readonly name: string
  readonly logo: BuilderLogo | null
}

const MEDIA_TYPES: Readonly<Record<string, BuilderLogo['mediaType']>> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
}

const asRecord = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

/** The `design.logo.src` the app declares, when it is text. */
const logoSourceOf = (parsed: unknown): string | undefined => {
  const { src } = asRecord(asRecord(asRecord(parsed)['design'])['logo'])
  return typeof src === 'string' && src.length > 0 ? src : undefined
}

/** The logo file inside the app's public folder, or nothing for any other source. */
const readLogo = async (folder: string, src: string): Promise<BuilderLogo | null> => {
  if (!src.startsWith('/') || src.startsWith('//')) return null
  const mediaType = MEDIA_TYPES[extname(src).toLowerCase()]
  if (mediaType === undefined) return null
  const publicDir = resolve(folder, 'public')
  const path = resolve(join(publicDir, src))
  const inside = relative(publicDir, path)
  if (inside.startsWith('..') || inside.length === 0) return null
  const file = Bun.file(path)
  if (!(await file.exists()) || file.size > BUILDER_LOGO_MAX_BYTES) return null
  const bytes = await file.arrayBuffer().catch(() => undefined)
  return bytes === undefined ? null : { mediaType, base64: Buffer.from(bytes).toString('base64') }
}

/** The name the file declares: its `displayName`, else its `name`. */
const nameOf = (parsed: unknown): string | undefined => {
  const { displayName, name } = asRecord(parsed)
  return [displayName, name].find(
    (value): value is string => typeof value === 'string' && value !== ''
  )
}

/** The name and the logo of the window's app, read from its own folder. */
export const readBuilderAppIdentity = async (app: ServedApp): Promise<BuilderAppIdentity> => {
  const listed = app.listed.name.slice(0, 200)
  if (app.configPath === undefined) return { name: listed, logo: null }
  const graph = await loadConfigGraph(app.configPath).catch(() => undefined)
  if (graph === undefined) return { name: listed, logo: null }
  const name = (nameOf(graph.parsed) ?? listed).slice(0, 200)
  const src = logoSourceOf(graph.parsed)
  return { name, logo: src === undefined ? null : await readLogo(app.folder, src) }
}
