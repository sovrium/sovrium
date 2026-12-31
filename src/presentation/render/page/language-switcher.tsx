/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type HTMLAttributes, type ReactElement, useContext } from 'react'
import { buttonSlotAttributes } from '@/presentation/design/button-default-classes'
import { computePartButtonClasses } from '@/presentation/design/button-variant-classes'
import { cn } from '@/presentation/design/class-merge'
import { CheckGlyph, ChevronDownGlyph, GlobeGlyph } from '@/presentation/design/control-glyphs'
import {
  computeDropdownMenuContentClasses,
  computeDropdownMenuRadioIndicatorClasses,
  computeDropdownMenuRadioItemClasses,
} from '@/presentation/design/dropdown-menu-default-classes'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import {
  PageLanguageAlternatesContext,
  PagePublishedLanguagesContext,
} from '@/presentation/render/page/page-alternates'
import type { Languages } from '@/domain/models/app/languages'

/** Stable identity for `style={{ display: 'none' }}` reuse to satisfy react-perf. */
const HIDDEN_STYLE = { display: 'none' } as const

/**
 * The menu panel, anchored under its trigger. base-nova's dropdown-menu
 * content, with no side padding so every language row spans the panel's full
 * width — the row is the click target, edge to edge.
 */
const MENU_CONTENT_CLASS = cn(
  computeDropdownMenuContentClasses(),
  'absolute top-full left-0 mt-1 w-max px-0'
)

/**
 * A language row: base-nova's radio item, square so it meets the panel's edges,
 * and at least a 28px target whatever the theme's small type step measures.
 */
const MENU_ROW_CLASS = cn(
  computeDropdownMenuRadioItemClasses(),
  'min-h-7 w-full rounded-none text-left'
)

/**
 * The HTML attributes an author gave the switcher in `props` — its
 * `data-component-type` stamp among them — already stripped of the display
 * options the switcher reads itself. They land on the switcher's OUTER element
 * whichever variant draws it, so the control is named by its type exactly once
 * and a `className` such as `ml-auto` places it in the row it sits in.
 */
export type LanguageSwitcherWrapperAttributes = Readonly<
  HTMLAttributes<HTMLDivElement> & Record<string, unknown>
>

/** The author's `link` part classes and the floor that lands after them. */
export interface LanguageSwitcherLinkPart {
  readonly className?: string
  readonly floor?: string
}

/**
 * Spread the author's attributes onto a wrapper, then its own: the author's
 * `className` joins the wrapper's class rather than replacing it, and the
 * wrapper's `data-testid` and `data-variant` stay what the client script reads.
 */
function wrapperAttributes(
  attributes: LanguageSwitcherWrapperAttributes | undefined,
  own: {
    readonly variant: string
    readonly fallbackLanguage: string | undefined
    readonly addresses: Readonly<Record<string, string>>
  }
): Record<string, unknown> {
  const authorClass = typeof attributes?.className === 'string' ? attributes.className : ''
  return {
    ...attributes,
    'data-testid': 'language-switcher',
    'data-slot': 'language-switcher',
    className: ['relative', authorClass].filter((part) => part !== '').join(' '),
    'data-variant': own.variant,
    'data-fallback-language': own.fallbackLanguage,
    // Each language's address of this page — a translated slug where the page
    // declares one — so a pick lands on it rather than on a swapped segment.
    ...(Object.keys(own.addresses).length > 0 && {
      'data-alternates': JSON.stringify(own.addresses),
    }),
  }
}

/** This page's address in each language it exists in, keyed by language code. */
const usePageAddresses = (): Readonly<Record<string, string>> =>
  Object.fromEntries(
    useContext(PageLanguageAlternatesContext).map((entry) => [entry.language, entry.path])
  )

/**
 * The language shown, and the languages offered: a draft language of this page
 * is no choice, while the one shown stays one.
 */
const useLanguageChoices = (
  languages: Languages,
  currentLang: string | undefined
): {
  readonly activeLanguage: Languages['supported'][number] | undefined
  readonly choices: Languages['supported']
} => {
  const published = useContext(PagePublishedLanguagesContext)
  const activeLanguage =
    languages.supported.find((lang) => lang.code === currentLang || lang.locale === currentLang) ??
    languages.supported.find((lang) => lang.code === languages.default)
  const choices = languages.supported.filter(
    (lang) =>
      published === undefined || published.includes(lang.code) || lang.code === activeLanguage?.code
  )
  return { activeLanguage, choices }
}

/**
 * Helper to check if flag is an image path (starts with /)
 */
const isImageFlag = (flag: string | undefined): boolean => Boolean(flag?.startsWith('/'))

/**
 * Helper to determine if flag should be shown (emoji flags only, not image paths)
 */
const shouldShowFlag = (flag: string | undefined): boolean => Boolean(flag && !isImageFlag(flag))

/**
 * Language switcher button component
 *
 * Renders the ACTIVE language, not the default one. The distinction only began
 * to matter once an unprefixed selection recomposed the document server-side
 * instead of repainting it: `updateUI` rewrote this label client-side after
 * every click, so a trigger hard-coded to the default was corrected a few
 * milliseconds later and nobody ever saw it. Across a real navigation there is
 * no such correction — what the server rendered is what the reader reads — so
 * a trigger naming the default would say "English" on a French page, on the
 * one control whose whole job is to report which language is showing.
 */
function LanguageSwitcherButton({
  activeLanguage,
  activeCode,
  triggerLabel,
}: {
  readonly activeLanguage: Languages['supported'][number] | undefined
  readonly activeCode: string
  readonly triggerLabel: 'name' | 'code'
}): ReactElement {
  const readsCode = triggerLabel === 'code'
  return (
    <button
      data-testid="language-switcher-button"
      data-slot="dropdown-menu-trigger"
      type="button"
      aria-haspopup="menu"
      aria-expanded="false"
      // The code alone names nothing to a listener: the name holds both, code
      // first ("EN English"), as `language-switcher.js` keeps it.
      aria-label={
        readsCode ? `${activeCode.toUpperCase()} ${activeLanguage?.label ?? ''}`.trim() : undefined
      }
      className={computePartButtonClasses({ variant: 'outline', size: 'sm' })}
    >
      <GlobeGlyph />
      {shouldShowFlag(activeLanguage?.flag) && (
        <span data-testid="language-flag">{activeLanguage!.flag} </span>
      )}
      <span
        data-testid="language-code"
        aria-hidden="true"
        style={HIDDEN_STYLE}
      />
      <span
        data-testid="current-language"
        data-code={activeCode}
        data-trigger-label={readsCode ? 'code' : undefined}
      >
        {readsCode ? activeCode.toUpperCase() : activeLanguage?.label || activeCode}
      </span>
      <ChevronDownGlyph />
    </button>
  )
}

/**
 * The toggle's accessible name: the visible code first, then the label
 * ("FR Français"), so a voice-control user who says what they see reaches it
 * (WCAG 2.5.3 Label in Name). A label already opening with the code as a word
 * ("FR - Français", not "Français") stands alone.
 */
function toggleName(language: Languages['supported'][number]): string {
  const code = language.code.toUpperCase()
  const { label } = language
  const opensWithCode =
    label.slice(0, code.length).toUpperCase() === code &&
    !/[\p{L}\p{N}]/u.test(label.charAt(code.length))
  return opensWithCode ? label : `${code} ${label}`
}

/**
 * The `toggle` variant, for an app with exactly two languages: one link to the
 * same page in the other language, reading its code and named by that code then its label.
 *
 * Its `href` is the page's own address in that language when the server knows
 * it, else the other language's root, which is where it leads without
 * JavaScript; `language-switcher.js` retargets it to the same page in that
 * language once the page loads, since only the browser holds the full address.
 */
function LanguageToggle({
  other,
  fallbackLanguage,
  addresses,
  attributes,
  linkPart,
}: {
  readonly other: Languages['supported'][number]
  readonly fallbackLanguage: string | undefined
  readonly addresses: Readonly<Record<string, string>>
  readonly attributes: LanguageSwitcherWrapperAttributes | undefined
  readonly linkPart: LanguageSwitcherLinkPart | undefined
}): ReactElement {
  return (
    <div {...wrapperAttributes(attributes, { variant: 'toggle', fallbackLanguage, addresses })}>
      <a
        href={addresses[other.code] ?? `/${other.code}/`}
        hrefLang={other.code}
        lang={other.locale ?? other.code}
        aria-label={toggleName(other)}
        data-language-toggle
        {...buttonSlotAttributes('sm')}
        className={resolveClasses(
          computePartButtonClasses({ variant: 'ghost', size: 'sm' }),
          linkPart?.className,
          undefined,
          linkPart?.floor
        )}
      >
        {other.code.toUpperCase()}
      </a>
    </div>
  )
}

/**
 * LanguageSwitcher component - Server-side rendered language switcher
 *
 * This component renders the static HTML structure for the language switcher.
 * All client-side interactivity (click handlers, language detection, localStorage)
 * is handled by the vanilla JavaScript file: language-switcher.js
 *
 * Architecture:
 * - React component = SSR only (renders HTML structure)
 * - Vanilla JS = Client-side progressive enhancement (handles interactivity)
 *
 * This separation ensures:
 * - No duplicate logic between React and vanilla JS
 * - Works without React hydration (pure progressive enhancement)
 * - Clear separation of concerns (SSR vs client-side)
 *
 * @param props - Component props
 * @param props.languages - Languages configuration from AppSchema
 * @param props.variant - Display variant (dropdown, inline, tabs) - defaults to dropdown
 * @param props.showFlags - Whether to show flag emojis - defaults to false
 * @param props.attributes - The author's HTML attributes from `props`, display
 *   options already removed; spread onto the outer element of either variant.
 * @param props.currentLang - The page's active language, as `resolvePageLanguage`
 *   answered it. Matched against either declared spelling because it arrives as
 *   the locale while `languages.default` is the short code. Absent — or naming a
 *   language this app does not declare — the trigger falls back to the default,
 *   which is what it always showed.
 * @returns React element with language switcher HTML structure
 */
export function LanguageSwitcher({
  languages,
  variant = 'dropdown',
  showFlags = false,
  currentLang,
  attributes,
  linkPart,
  triggerLabel = 'name',
}: {
  readonly languages: Languages
  readonly variant?: string
  readonly showFlags?: boolean
  readonly currentLang?: string
  readonly attributes?: LanguageSwitcherWrapperAttributes
  /** The author's `link` part and its floor, for the `toggle` variant's link. */
  readonly linkPart?: LanguageSwitcherLinkPart
  /** What the menu trigger reads: the language's name, or its code. */
  readonly triggerLabel?: 'name' | 'code'
}): Readonly<ReactElement> {
  const { activeLanguage, choices } = useLanguageChoices(languages, currentLang)
  const other = choices.find((lang) => lang.code !== activeLanguage?.code)
  const addresses = usePageAddresses()
  const fallbackLanguage = languages.fallback

  if (variant === 'toggle' && choices.length === 2 && other !== undefined) {
    return (
      <LanguageToggle
        other={other}
        fallbackLanguage={fallbackLanguage}
        addresses={addresses}
        attributes={attributes}
        linkPart={linkPart}
      />
    )
  }

  return (
    <div {...wrapperAttributes(attributes, { variant, fallbackLanguage, addresses })}>
      <LanguageSwitcherButton
        activeLanguage={activeLanguage}
        activeCode={activeLanguage?.code ?? languages.default}
        triggerLabel={triggerLabel}
      />

      {/* The dropdown menu — the client script fills it with radio rows and opens it */}
      <div
        data-language-dropdown
        data-slot="dropdown-menu-content"
        role="menu"
        className={MENU_CONTENT_CLASS}
        aria-hidden="true"
        style={HIDDEN_STYLE}
        data-supported-languages={JSON.stringify(choices)}
        data-show-flags={showFlags}
        data-option-class={MENU_ROW_CLASS}
        data-indicator-class={computeDropdownMenuRadioIndicatorClasses()}
      >
        {/* The check the client script clones into the picked language's row. */}
        <template data-language-check="">
          <CheckGlyph />
        </template>
      </div>
    </div>
  )
}
