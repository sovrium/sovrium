/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a page shown inside the desktop app may frame (its `frame-src`).
 *
 * Inside the desktop window a page frames, and only frames:
 *  - itself (`'self'`);
 *  - the video players the engine draws: those a form's media opens
 *    ({@link FORM_EMBED_PLAYER_ORIGINS}) and those a `video` component of the
 *    app's pages opens ({@link videoEmbedUrlOf});
 *  - the sites the `iframe` components of the app's pages name;
 *  - the storage's public origin, where a file preview is read from.
 *
 * Every origin but `'self'` passes {@link framedSiteOrigin}: `https`, no
 * credentials, a public host name. An `http` address, an address on this
 * computer or its network (a local network name included), an IP address, a
 * wildcard and an address that does not parse add nothing, and nothing else
 * changes. A public name is judged by its spelling alone: the list is made
 * without resolving any name.
 *
 * At most {@link DESKTOP_FRAME_ORIGIN_LIMIT} origins are listed; an app naming
 * more falls back to `'self'` and the players alone.
 */

import { isPrivateOutboundHost } from '@/domain/kernel/url/outbound-host-class'
import { parseUrl } from '@/domain/kernel/url/parse-url'
import { FORM_EMBED_PLAYER_ORIGINS } from '@/domain/models/app/forms/form-media-service'
import {
  placedTemplatesOf,
  renderedNodesWhere,
  type ComponentTreeSource,
  type TreeNode,
} from './component-tree-has-type'
import { videoEmbedUrlOf } from './components/component-types/content/video-embed-service'

/** A host name a frame may name: dotted labels of letters, digits and dashes, ending in a letter. */
const PUBLIC_HOST_NAME = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/

/** The name suffixes that only a local network answers: never framed. */
const LOCAL_NETWORK_SUFFIXES: readonly string[] = [
  '.localhost',
  '.local',
  '.internal',
  '.home.arpa',
]

/** The most origins a desktop page's `frame-src` lists, `'self'` aside. */
export const DESKTOP_FRAME_ORIGIN_LIMIT = 64

/**
 * The origin of `address` when a desktop page may frame it: an absolute
 * `https` address, with no user name or password, on a public host name (not
 * an IP address, not `localhost` or a local network name such as one under
 * `.local`, `.internal` or `.home.arpa`, not a private or link-local host).
 * `undefined` for anything else.
 */
export const framedSiteOrigin = (address: unknown): string | undefined => {
  if (typeof address !== 'string') return undefined
  const url = parseUrl(address)
  if (url === undefined || url.protocol !== 'https:') return undefined
  if (url.username !== '' || url.password !== '') return undefined
  const host = url.hostname
  if (!PUBLIC_HOST_NAME.test(host) || LOCAL_NETWORK_SUFFIXES.some((end) => host.endsWith(end)))
    return undefined
  return isPrivateOutboundHost(host) ? undefined : url.origin
}

/** The `src` of one component node, when its props carry a string. */
const srcOf = (node: TreeNode): string | undefined => {
  const { props } = node
  const src =
    typeof props === 'object' && props !== null
      ? (props as Readonly<Record<string, unknown>>)['src']
      : undefined
  return typeof src === 'string' ? src : undefined
}

const framesSomething = (node: TreeNode): boolean =>
  node['type'] === 'iframe' || node['type'] === 'video'

/** Every framing component of the app's pages, templates placed included. */
const framingNodesOf = (app: ComponentTreeSource): readonly TreeNode[] => {
  const templates = app.components ?? []
  return (app.pages ?? []).flatMap((page) => {
    const items = page.components ?? []
    return renderedNodesWhere(items, placedTemplatesOf(items, templates), framesSomething)
  })
}

/** The addresses `nodes` of one component type open in their frames. */
const addressesOf = (nodes: readonly TreeNode[], type: 'iframe' | 'video'): readonly string[] =>
  nodes
    .filter((node) => node['type'] === type)
    .flatMap((node) => {
      const address = type === 'iframe' ? srcOf(node) : videoEmbedUrlOf(srcOf(node), undefined)
      return address === undefined ? [] : [address]
    })

/** The framed origins of `candidates`, each once, in order. */
const originsOf = (candidates: readonly string[]): readonly string[] => [
  ...new Set(
    candidates.flatMap((candidate) => {
      const origin = framedSiteOrigin(candidate)
      return origin === undefined ? [] : [origin]
    })
  ),
]

/** A desktop page's `frame-src`, and how many origins it left out when over the limit. */
export interface DesktopFrameSources {
  readonly sources: readonly string[]
  /** The number of origins the app named when it named more than {@link DESKTOP_FRAME_ORIGIN_LIMIT}. */
  readonly overLimit?: number
}

/**
 * The `frame-src` sources of a page inside the desktop app: `'self'` first,
 * then each origin once. `storageAddress` is the storage's public address, when
 * the files are kept with an outside provider. Over
 * {@link DESKTOP_FRAME_ORIGIN_LIMIT} origins, only `'self'` and the players
 * the engine draws are listed, and `overLimit` says how many there were.
 */
export const desktopFrameSources = (
  app: ComponentTreeSource,
  storageAddress?: string
): DesktopFrameSources => {
  const nodes = framingNodesOf(app)
  const players = originsOf([...FORM_EMBED_PLAYER_ORIGINS, ...addressesOf(nodes, 'video')])
  const origins = originsOf([
    ...players,
    ...addressesOf(nodes, 'iframe'),
    ...(storageAddress === undefined ? [] : [storageAddress]),
  ])
  return origins.length <= DESKTOP_FRAME_ORIGIN_LIMIT
    ? { sources: ["'self'", ...origins] }
    : { sources: ["'self'", ...players], overLimit: origins.length }
}
