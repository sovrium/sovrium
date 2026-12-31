/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { computePartButtonClasses } from './button-variant-classes'
import { computeInputDefaultClasses } from './input-default-classes'
import {
  renderBlockHead,
  renderSpinner,
  renderStrokes,
  type ButtonDoes,
} from './organization-block-markup'
import type { OrganizationSettingsWords } from './organization-settings-words'
import type { FormEventHandler, InputHTMLAttributes, ReactElement, ReactNode, Ref } from 'react'

/**
 * The settings of an organisation, as the server and the browser both draw
 * them: its name, the download of what it holds, and its closing, one card
 * each. Where the block itself is narrow, only the button that closes goes
 * under its text.
 */

const SETTINGS_ROOT = '@container flex min-w-0 flex-col gap-6'

const CARD = 'rounded-lg border p-4'

const CLOSE_CARD =
  'flex flex-col items-start gap-3 rounded-lg border border-destructive/30 p-4 @2xl:flex-row @2xl:items-center @2xl:justify-between @2xl:gap-4'

const HELP = 'text-sm text-muted-foreground'

/** lucide's `download`. */
const DOWNLOAD = ['M12 15V3', 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5'] as const

/** The field that holds its name, handed in by the browser; the server's is only `readOnly`. */
export interface NameDoes {
  readonly input: InputHTMLAttributes<HTMLInputElement> & { readonly ref?: Ref<HTMLInputElement> }
  readonly onSubmit?: FormEventHandler<HTMLFormElement>
  readonly save: ButtonDoes
  readonly saving?: boolean
  /** Why the name typed was refused, in the element `id` names. */
  readonly refused?: { readonly id: string; readonly text: string } | undefined
}

/** Where the download stands: not asked for, on its way, or one that did not finish. */
export type DownloadState = 'idle' | 'preparing' | 'failed'

/** A part of the settings: what it is about, a line for what to know, and its card. */
const renderPart = (title: string, lead: string | undefined, card: ReactNode): ReactElement => (
  <section className="flex min-w-0 flex-col gap-3">
    <div className="min-w-0">
      <h3 className="text-base font-medium wrap-anywhere">{title}</h3>
      {lead !== undefined && <p className={HELP}>{lead}</p>}
    </div>
    {card}
  </section>
)

/** Its name, in a field that says under itself why it refuses one. */
const renderNameField = (
  words: OrganizationSettingsWords,
  { input, refused }: Pick<NameDoes, 'input' | 'refused'>
): ReactElement => (
  <label className="grid min-w-0 flex-1 gap-2 text-sm">
    <span className="font-medium">{words['settings.name.title']}</span>
    <input
      type="text"
      autoComplete="off"
      {...(refused !== undefined && { 'aria-invalid': 'true', 'aria-describedby': refused.id })}
      className={computeInputDefaultClasses()}
      {...input}
    />
  </label>
)

const renderName = (
  words: OrganizationSettingsWords,
  { onSubmit, save, saving = false, ...field }: NameDoes
): ReactElement => (
  <form
    noValidate
    onSubmit={onSubmit}
    className={`${CARD} flex flex-col gap-2`}
  >
    <div className="flex items-end gap-2">
      {renderNameField(words, field)}
      <button
        type="submit"
        data-slot="button"
        className={computePartButtonClasses({ variant: 'outline' })}
        {...save}
      >
        {saving && renderSpinner()}
        {words['settings.name.save']}
      </button>
    </div>
    {field.refused !== undefined && (
      <p
        id={field.refused.id}
        role="alert"
        className="text-destructive text-sm"
      >
        {field.refused.text}
      </p>
    )}
  </form>
)

/** What stands under "Download everything": what it holds, that it is coming, or that it did not. */
const renderDownloadLine = (
  words: OrganizationSettingsWords,
  state: DownloadState
): ReactElement => {
  if (state === 'idle') return <p className={HELP}>{words['settings.data.help']}</p>
  const failed = state === 'failed'
  return (
    <p
      // Each its own element, so that a screen reader says it as it arrives.
      key={state}
      role={failed ? 'alert' : 'status'}
      className={failed ? 'text-destructive text-sm' : HELP}
    >
      {words[failed ? 'settings.data.failed' : 'settings.data.preparing']}
    </p>
  )
}

const renderData = (
  words: OrganizationSettingsWords,
  state: DownloadState,
  download: ButtonDoes
): ReactElement => (
  <div className={`${CARD} flex items-center justify-between gap-4`}>
    <div className="min-w-0">
      <p className="text-sm font-medium">{words['settings.data.lead']}</p>
      {renderDownloadLine(words, state)}
    </div>
    <button
      type="button"
      data-slot="button"
      className={computePartButtonClasses({ variant: 'outline' })}
      {...download}
    >
      {state === 'preparing' ? renderSpinner() : renderStrokes(DOWNLOAD)}
      {words['settings.data.download']}
    </button>
  </div>
)

const renderClose = (words: OrganizationSettingsWords, close: ButtonDoes): ReactElement => (
  <div className={CLOSE_CARD}>
    <p className={`${HELP} min-w-0`}>{words['settings.close.help']}</p>
    <button
      type="button"
      data-slot="button"
      className={computePartButtonClasses({ variant: 'destructive' })}
      {...close}
    >
      {words['settings.close.open']}
    </button>
  </div>
)

/** What the block is drawn from. */
interface SettingsDraw {
  readonly words: OrganizationSettingsWords
  readonly organization: string
  readonly titleRef?: Ref<HTMLHeadingElement>
  readonly rootRef?: Ref<HTMLDivElement>
  readonly name: NameDoes
  readonly downloading?: DownloadState
  readonly download: ButtonDoes
  readonly close: ButtonDoes
  /** The dialog that is open. */
  readonly children?: ReactNode
}

/** The whole block. */
export const renderSettings = ({
  words,
  organization,
  titleRef,
  rootRef,
  name,
  downloading = 'idle',
  download,
  close,
  children,
}: SettingsDraw): ReactElement => (
  <div
    ref={rootRef}
    className={SETTINGS_ROOT}
  >
    {renderBlockHead({ title: words['settings.title'], intro: organization, titleRef })}
    {renderPart(words['settings.name.title'], words['settings.name.help'], renderName(words, name))}
    {renderPart(words['settings.data.title'], undefined, renderData(words, downloading, download))}
    {renderPart(
      fillPlaceholders(words['settings.close.title'], { organization }),
      words['settings.close.lead'],
      renderClose(words, close)
    )}
    {children}
  </div>
)
