/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the blocks of a customer organisation share in the server's draw: the
 * words they say, the element that stands for them, and what their one script
 * entry mounts on it.
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { cn } from '@/presentation/design/class-merge'
import { authoredClassName, hostComponentType } from './island-host-attributes'
import type { Languages } from '@/domain/models/app/languages'

/**
 * The words of a block in the page language, the app's own where it rewords
 * one: `keys` names the catalogue key of each.
 */
export const organizationBlockWords = <W extends string>(
  keys: Readonly<Record<W, string>>,
  currentLang: string | undefined,
  languages: Languages | undefined
): Readonly<Record<W, string>> =>
  Object.fromEntries(
    Object.entries<string>(keys).map(([word, key]) => [
      word,
      resolveInterpreterString(key, currentLang, languages),
    ])
  ) as Record<W, string>

/** The catalogue key of each word a block says: its own, named less `organizations.`. */
export const organizationWordKeys = <W extends string>(
  words: readonly W[]
): Readonly<Record<W, string>> =>
  Object.fromEntries(words.map((word) => [word, `organizations.${word}`])) as Record<W, string>

/** A button of the server's draw: there, named, and not pressable until its script arrives. */
export const UNREADY = { disabled: true } as const

/** The same, where the browser hands each line's button what it does. */
export const unready = () => UNREADY

/** What names the block's element, with the author's class unless it is given merged with its own. */
export const organizationBlockHost = (
  elementProps: Record<string, unknown>,
  className: string | undefined = authoredClassName(elementProps)
) => ({
  id: elementProps['id'] as string | undefined,
  'data-testid': elementProps['data-testid'] as string | undefined,
  className,
  'data-component-type': hostComponentType(elementProps),
})

/**
 * The same, for what is measured by its own width: it gives its parent none, so
 * it asks for the whole of it.
 */
export const organizationWideHost = (elementProps: Record<string, unknown>) =>
  organizationBlockHost(elementProps, cn('w-full', authoredClassName(elementProps)))

/** What makes that element mount: the entry every block shares, which `block` it is, and its props. */
export const organizationBlockIsland = (
  block: 'switcher' | 'people' | 'settings' | 'api-keys',
  props: Readonly<Record<string, unknown>>
) => ({
  'data-island': 'organization',
  'data-island-props': JSON.stringify({ block, ...props }),
})
