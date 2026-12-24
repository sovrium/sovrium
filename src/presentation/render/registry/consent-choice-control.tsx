/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useContext } from 'react'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { buttonSlotAttributes } from '@/presentation/design/button-default-classes'
import { computePartButtonClasses } from '@/presentation/design/button-variant-classes'
import { CheckGlyph } from '@/presentation/design/control-glyphs'
import {
  hostClassName,
  hostComponentType,
} from '@/presentation/render/registry/island-host-attributes'
import { resolveChildTranslation } from '../i18n/translation-handler'
import { ConsentPurposesContext } from './consent-purposes-context'
import type { Languages } from '@/domain/models/app/languages'
import type { ReactElement } from 'react'

/** The toggle's button anatomy, and the marker the consent runtime finds it by. */
const TOGGLE_BUTTON_PARTS = { ...buttonSlotAttributes(), 'data-consent-toggle': 'true' } as const

/** Shape of the schema-authored `consent-choice` component. */
export interface ConsentChoiceComponent {
  readonly purpose?: string
  readonly display?: 'toggle' | 'buttons'
  readonly label?: string
  readonly grantLabel?: string
  readonly refuseLabel?: string
  readonly grantedText?: string
  readonly deniedText?: string
  readonly signalText?: string
  readonly noScriptText?: string
}

/**
 * The toggle draws shadcn/ui's outline button; pressed (the purpose is on), it
 * takes the muted ground a pressed toggle shows. The focus ring comes with the
 * button recipe, so the keyboard user always sees where they are.
 */
const TOGGLE_CLASSES = `${computePartButtonClasses({ variant: 'outline' })} aria-pressed:bg-muted`

/** The status line under the toggle. */
const STATUS_CLASSES = 'text-sm text-muted-foreground'

/**
 * The engine's own wording for one part of the control. `analytics` has its full
 * catalogue; another purpose has a generic status, and no signal or no-script
 * sentence, since no signal holds it and the author alone can say what it does.
 */
const PURPOSE_PARTS: ReadonlySet<string> = new Set(['granted', 'denied', 'grant', 'refuse'])
const catalogueKey = (purpose: string, part: string): string | undefined => {
  if (purpose === 'analytics') return `consent.analytics.${part}`
  return PURPOSE_PARTS.has(part) ? `consent.purpose.${part}` : undefined
}

/** The toggle form: one button, drawn hidden and pressed; the runtime sets its state. */
function ConsentChoiceToggle({ label }: { readonly label: string }): ReactElement {
  return (
    <button
      {...TOGGLE_BUTTON_PARTS}
      type="button"
      hidden
      aria-pressed="true"
      className={TOGGLE_CLASSES}
    >
      {label}
    </button>
  )
}

/**
 * The two-button form: a group named by `label` holding grant then refuse,
 * drawn hidden and unpressed; the runtime presses the one the visitor chose.
 */
function ConsentChoicePair({
  name,
  grant,
  refuse,
}: {
  readonly name: string
  readonly grant: string
  readonly refuse: string
}): ReactElement {
  return (
    <div
      role="group"
      aria-label={name}
      hidden
      data-consent-pair="true"
      className="flex flex-wrap gap-2"
    >
      {[
        { key: 'grant', words: grant, marker: { 'data-consent-grant': 'true' } },
        { key: 'refuse', words: refuse, marker: { 'data-consent-refuse': 'true' } },
      ].map(({ key, words, marker }) => (
        <button
          key={key}
          {...buttonSlotAttributes()}
          {...marker}
          type="button"
          aria-pressed="false"
          className={TOGGLE_CLASSES}
        >
          {/* The check the runtime shows on the pressed button, so the choice reads without colour. */}
          <span
            data-consent-check="true"
            hidden
          >
            <CheckGlyph />
          </span>
          {words}
        </button>
      ))}
    </div>
  )
}

/**
 * Renderer for the `consent-choice` component: a visitor's own on-or-off
 * choice about one purpose.
 *
 * The server cannot read the visitor's browser, so it draws the control
 * HIDDEN and in its default state (pressed, the measured status), and the
 * body-end consent runtime (`consent-choice-script.ts`) reads the stored
 * choice and the privacy signals, sets the real state, reveals it and hides
 * the no-script message, all during the parse. Without JavaScript nothing
 * runs: the message stays in place of the control, and the tracker, which is
 * JavaScript too, never sends anything.
 *
 * The message is an ordinary paragraph the runtime hides, not a `<noscript>`:
 * a browser whose scripts are switched off by a policy or a tool, rather than
 * by its own setting, still parses `<noscript>` as raw text and shows nothing,
 * which would leave that visitor with neither the control nor the message.
 *
 * With `display: buttons` a group named by the label holds a grant and a
 * refuse button instead of the toggle, neither pressed until the visitor
 * chooses ({@link ConsentChoicePair}).
 *
 * The button's name never changes; `aria-pressed` carries the choice, and the
 * polite `role="status"` line says what is happening now. The texts the
 * runtime swaps in (turned off, held off by a privacy signal) travel as
 * `data-*` attributes, already resolved in the page language.
 */
export function ConsentChoiceControl({
  authored,
  elementProps,
  currentLang,
  languages,
}: {
  readonly authored: ConsentChoiceComponent
  readonly elementProps: Record<string, unknown>
  readonly currentLang: string | undefined
  readonly languages: Languages | undefined
}): ReactElement {
  const purpose = authored.purpose ?? 'analytics'
  const declared = useContext(ConsentPurposesContext)?.find((entry) => entry.id === purpose)
  const text = (value: string | undefined, part: string): string => {
    const own = value || (part === 'label' ? declared?.label : undefined)
    if (own) return resolveChildTranslation(own, currentLang, languages)
    const key = catalogueKey(purpose, part)
    return key === undefined ? '' : resolveInterpreterString(key, currentLang, languages)
  }
  const noScript = text(authored.noScriptText, 'noScript')

  return (
    <div
      data-consent-choice="true"
      data-purpose={purpose}
      data-component-type={hostComponentType(elementProps)}
      data-testid={elementProps['data-testid'] as string | undefined}
      data-granted-text={text(authored.grantedText, 'granted')}
      data-denied-text={text(authored.deniedText, 'denied')}
      data-signal-text={text(authored.signalText, 'signal')}
      className={hostClassName(elementProps, 'flex flex-col items-start gap-2')}
    >
      {authored.display === 'buttons' ? (
        <ConsentChoicePair
          name={text(authored.label, 'label')}
          grant={text(authored.grantLabel, 'grant')}
          refuse={text(authored.refuseLabel, 'refuse')}
        />
      ) : (
        <ConsentChoiceToggle label={text(authored.label, 'label')} />
      )}
      <p
        role="status"
        aria-live="polite"
        hidden
        data-consent-status="true"
        className={STATUS_CLASSES}
      >
        {text(authored.grantedText, 'granted')}
      </p>
      {noScript.length > 0 && (
        <p
          data-consent-noscript="true"
          className={STATUS_CLASSES}
        >
          {noScript}
        </p>
      )}
    </div>
  )
}
