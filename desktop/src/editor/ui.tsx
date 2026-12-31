/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The few pieces every editor view shares, each a thin composition of the
 * engine's shadcn recipes (`src/presentation/design/`): no class string of its
 * own where a recipe exists. The icons are the handful the panel needs, drawn
 * as lucide draws them (the shell ships no icon package).
 */

import { computePartButtonClasses } from '@/presentation/design/button-variant-classes'
import {
  computeEmptyDescriptionClasses,
  computeEmptyHeaderClasses,
  computeEmptyStateContainerClasses,
  computeEmptyStateTitleClasses,
} from '@/presentation/design/empty-default-classes'
import {
  computeProgressBarClasses,
  computeProgressTrackClasses,
} from '@/presentation/design/feedback-default-classes'
import {
  computeFieldClasses,
  computeFieldDescriptionClasses,
  computeFieldErrorClasses,
  computeFieldLabelClasses,
} from '@/presentation/design/field-default-classes'
import {
  computeNativeSelectClasses,
  computeNativeSelectWrapperClasses,
} from '@/presentation/design/select-default-classes'
import { renderSpinnerMark } from '@/presentation/design/spinner-mark'
import sovriumMarkDark from './assets/sovrium-mark-dark.svg?no-inline'
import sovriumMark from './assets/sovrium-mark.svg?no-inline'
import { EDITOR_LOCALES, type EditorCopy, type EditorLocale } from './copy'
import type { AppLogo } from './model'
import type { ReactElement, ReactNode } from 'react'

export { computePartButtonClasses as buttonClasses }

/**
 * The app's own logo, or Sovrium's mark when it has none (DEC-1921 point 9).
 * The mark is a full square: it keeps its square corners and its own colours,
 * so a dark window takes the dark file instead of a filter over the light one.
 */
export function AppMark({
  logo,
  name,
  testId,
  className = 'size-7',
}: {
  readonly logo: AppLogo | null
  readonly name: string
  readonly testId: string
  readonly className?: string
}): ReactElement {
  if (logo !== null) {
    return (
      <img
        data-testid={testId}
        src={`data:${logo.mediaType};base64,${logo.base64}`}
        alt={name}
        className={`${className} shrink-0 rounded-md object-contain`}
      />
    )
  }
  return (
    <picture className="block shrink-0">
      <source
        media="(prefers-color-scheme: dark)"
        srcSet={sovriumMarkDark}
      />
      <img
        data-testid={testId}
        src={sovriumMark}
        alt={name}
        className={className}
      />
    </picture>
  )
}

/** shadcn's Empty: what this is, and the one next thing to do. */
export function EmptyState({
  title,
  body,
}: {
  readonly title: string
  readonly body: string
}): ReactElement {
  return (
    <div
      data-slot="empty"
      className={computeEmptyStateContainerClasses()}
    >
      <div className={computeEmptyHeaderClasses()}>
        <p className={computeEmptyStateTitleClasses()}>{title}</p>
        <p className={computeEmptyDescriptionClasses()}>{body}</p>
      </div>
    </div>
  )
}

/** A read in flight: the engine's spinner and the sentence that says what is read. */
export function Reading({ label }: { readonly label: string }): ReactElement {
  return (
    <p
      role="status"
      className="text-muted-foreground flex items-center gap-2 p-4 text-sm"
    >
      {renderSpinnerMark('size-4')}
      {label}
    </p>
  )
}

/** shadcn's Field: a label, its control, and a hint under it. */
export function Field({
  id,
  label,
  hint,
  children,
}: {
  readonly id: string
  readonly label: string
  readonly hint?: string
  readonly children: ReactNode
}): ReactElement {
  return (
    <div
      data-slot="field"
      className={computeFieldClasses()}
    >
      <label
        htmlFor={id}
        data-slot="field-label"
        className={computeFieldLabelClasses()}
      >
        {label}
      </label>
      {children}
      {hint !== undefined && <p className={computeFieldDescriptionClasses()}>{hint}</p>}
    </div>
  )
}

/** The native side's sentence when something was refused, shown as is. */
export function Problem({
  text,
  testId,
  id,
}: {
  readonly text: string
  readonly testId?: string
  /** For the box the sentence is about: its `aria-describedby`. */
  readonly id?: string
}): ReactElement {
  return (
    <p
      id={id}
      role="alert"
      data-testid={testId}
      className={computeFieldErrorClasses()}
    >
      {text}
    </p>
  )
}

/** A date as the person reads it, in the interface's language, its instant kept, its year said once past. */
export function When({
  at,
  locale,
}: {
  readonly at: string
  readonly locale: string
}): ReactElement {
  const date = new Date(at)
  const thisYear = date.getFullYear() === new Date().getFullYear()
  const words = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    ...(thisYear ? {} : { year: 'numeric' as const }),
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
  return (
    <time
      dateTime={at}
      className="text-muted-foreground text-xs"
    >
      {words}
    </time>
  )
}

const ICON_PATHS = {
  panelLeft: (
    <>
      <rect
        width="18"
        height="18"
        x="3"
        y="3"
        rx="2"
      />
      <path d="M9 3v18" />
    </>
  ),
  settings: (
    <>
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle
        cx="12"
        cy="12"
        r="3"
      />
    </>
  ),
  chevronDown: <path d="m6 9 6 6 6-6" />,
  chat: <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />,
  book: (
    <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20" />
  ),
  history: (
    <>
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l4 2" />
    </>
  ),
  check: <path d="M20 6 9 17l-5-5" />,
  rotateCcw: (
    <>
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
    </>
  ),
  close: (
    <>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </>
  ),
  download: (
    <>
      <path d="M12 15V3" />
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m7 10 5 5 5-5" />
    </>
  ),
  arrowLeft: (
    <>
      <path d="m12 19-7-7 7-7" />
      <path d="M19 12H5" />
    </>
  ),
} as const

export type IconName = keyof typeof ICON_PATHS

/** One lucide-drawn glyph, hidden from assistive technology (its control carries the name). */
export function Icon({
  name,
  className = 'size-4',
}: {
  readonly name: IconName
  readonly className?: string
}): ReactElement {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {ICON_PATHS[name]}
    </svg>
  )
}

/** A section heading inside a tab or a screen. */
export function SectionLabel({ children }: { readonly children: ReactNode }): ReactElement {
  return <h3 className="text-muted-foreground px-1 text-xs font-medium">{children}</h3>
}

/** shadcn's NativeSelect: the browser's own drop-down, drawn with the engine's recipe. */
export function NativeSelect<V extends string>({
  value,
  options,
  label,
  testId,
  id,
  onChange,
}: {
  readonly value: V
  readonly options: readonly { readonly value: V; readonly label: string }[]
  /** The control's name, when no `<label for>` names it. */
  readonly label?: string
  readonly testId: string
  readonly id?: string
  readonly onChange: (value: V) => void
}): ReactElement {
  return (
    <div className={`${computeNativeSelectWrapperClasses()} w-fit`}>
      <select
        id={id}
        data-testid={testId}
        aria-label={label}
        value={value}
        onChange={(event) =>
          onChange(options.find((option) => option.value === event.target.value)?.value ?? value)
        }
        className={computeNativeSelectClasses()}
      >
        {options.map((option) => (
          <option
            key={option.value}
            value={option.value}
          >
            {option.label}
          </option>
        ))}
      </select>
    </div>
  )
}

/** shadcn's Progress: the track and its indicator, named for assistive technology. */
export function ProgressBar({
  percent,
  label,
}: {
  readonly percent: number
  readonly label: string
}): ReactElement {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={`${computeProgressTrackClasses()} h-1.5`}
    >
      <div
        className={computeProgressBarClasses()}
        style={{ width: `${percent}%` }}
      />
    </div>
  )
}

/** The interface language, offered on Welcome and in Settings. */
export function LanguageSelect({
  locale,
  copy,
  testId,
  onLocale,
}: {
  readonly locale: EditorLocale
  readonly copy: EditorCopy
  readonly testId: string
  readonly onLocale: (locale: EditorLocale) => void
}): ReactElement {
  return (
    <NativeSelect
      value={locale}
      options={EDITOR_LOCALES.map((option) => ({ value: option, label: copy.language[option] }))}
      label={copy.welcome.languageLabel}
      testId={testId}
      onChange={onLocale}
    />
  )
}
