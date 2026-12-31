/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Settings, opened from the panel (ADR-092 A1, `settings.md`). Two parts:
 *
 * - under the app's name: its Name, with Rename (DEC-1939), Put online (the
 *   waiting list on cloud.sovrium.com, opened in the browser), Host it
 *   yourself (the guide), Passwords and keys (its sheet, DEC-1955 point 4),
 *   and the app's folder;
 * - for all apps: the AI in use, with one line under it saying the own key
 *   works best to build a whole app, then Sovrium Cloud AI (DEC-1983; never a
 *   measured score), the person's own AI tool, the language, and updates.
 *
 * App settings only: nothing here writes the app's configuration, which
 * changes only through the chat; the one exception is the app's name, which
 * Rename hands to the builder (`rename-form.tsx`, drawn in the parts' place).
 * No port, log, file format or price shows.
 */

import { Switch } from '@base-ui/react/switch'
import {
  computeItemActionsClasses,
  computeItemClasses,
  computeItemContentClasses,
  computeItemDescriptionClasses,
  computeItemTitleClasses,
} from '@/presentation/design/item-default-classes'
import {
  computeSwitchThumbClasses,
  computeSwitchTrackClasses,
} from '@/presentation/design/toggle-default-classes'
import { buttonClasses, Icon, LanguageSelect, SectionLabel } from '../ui'
import type { EditorCopy, EditorLocale } from '../copy'
import type { ReactElement, ReactNode } from 'react'

type RowId =
  | 'name'
  | 'put-online'
  | 'host-yourself'
  | 'secrets'
  | 'folder'
  | 'ai'
  | 'own-tool'
  | 'language'
  | 'updates'

const ROW = `${computeItemClasses({ variant: 'outline' })} w-full text-left`

function RowText({
  label,
  detail,
}: {
  readonly label: string
  readonly detail?: string
}): ReactElement {
  return (
    <span className={computeItemContentClasses()}>
      <span className={computeItemTitleClasses()}>{label}</span>
      {detail !== undefined && (
        <span className={`${computeItemDescriptionClasses()} line-clamp-none`}>{detail}</span>
      )}
    </span>
  )
}

/** A row the person chooses as a whole: it does one thing. */
function ActionRow({
  id,
  label,
  detail,
  action,
  onChoose,
}: {
  readonly id: RowId
  readonly label: string
  readonly detail: string
  readonly action: string
  readonly onChoose: () => void
}): ReactElement {
  return (
    <button
      type="button"
      data-testid={`settings-row-${id}`}
      data-slot="item"
      onClick={onChoose}
      className={`${ROW} hover:bg-muted/50 cursor-pointer`}
    >
      <RowText
        label={label}
        detail={detail}
      />
      <span className={`${computeItemActionsClasses()} text-muted-foreground text-sm`}>
        {action}
      </span>
    </button>
  )
}

/** A row holding a control of its own. */
function ControlRow({
  id,
  label,
  detail,
  children,
}: {
  readonly id: RowId
  readonly label: string
  readonly detail?: string
  readonly children: ReactNode
}): ReactElement {
  return (
    <div
      data-testid={`settings-row-${id}`}
      data-slot="item"
      className={ROW}
    >
      <RowText
        label={label}
        detail={detail}
      />
      <div className={computeItemActionsClasses()}>{children}</div>
    </div>
  )
}

export interface SettingsActions {
  readonly onBack: () => void
  readonly onRename: () => void
  readonly onPutOnline: () => void
  readonly onHostYourself: () => void
  readonly onSecrets: () => void
  readonly onShowFolder: () => void
  readonly onChangeAi: () => void
  readonly onOwnTool: () => void
  readonly onLocale: (locale: EditorLocale) => void
  readonly onUpdates: (on: boolean) => void
  readonly onCheckUpdate: () => void
}

export interface SettingsScreenProps {
  readonly appName: string
  /** The AI in use, already in plain words (`copy.settings.ai`). */
  readonly aiInUse: string
  readonly locale: EditorLocale
  readonly checkUpdates: boolean
  /** Sovrium's own update, when there is one to say: above the settings, never scrolled away. */
  readonly update?: ReactNode
  /** The check the person asked for here: under way, or the sentence it ended on. */
  readonly updateCheck: { readonly running: boolean; readonly answer?: string }
  readonly version: string | undefined
  readonly copy: EditorCopy
  readonly actions: SettingsActions
  /** The rename form, drawn in the two parts' place while the person renames the app. */
  readonly renaming?: ReactNode
}

export function SettingsScreen(props: SettingsScreenProps): ReactElement {
  const { appName, aiInUse, locale, checkUpdates, version, copy, actions, renaming } = props
  const { update, updateCheck } = props
  const rows = copy.settings.rows
  return (
    <section
      data-testid="settings"
      aria-label={copy.settings.title}
      className="flex h-full min-h-0 flex-col"
    >
      <div className="flex items-center gap-2 px-3 pt-3 pb-2">
        <button
          type="button"
          aria-label={copy.settings.back}
          title={copy.settings.back}
          onClick={actions.onBack}
          className={buttonClasses({ variant: 'ghost', size: 'icon-sm' })}
        >
          <Icon name="arrowLeft" />
        </button>
        <h2 className="text-base font-semibold">{copy.settings.title}</h2>
      </div>
      {update}
      {renaming !== undefined ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">{renaming}</div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-3">
          <div
            data-testid="settings-app-part"
            className="flex flex-col gap-2"
          >
            <SectionLabel>{appName}</SectionLabel>
            <ControlRow
              id="name"
              label={rows.name.label}
              detail={appName}
            >
              <button
                type="button"
                onClick={actions.onRename}
                className={buttonClasses({ variant: 'outline', size: 'sm' })}
              >
                {rows.name.action}
              </button>
            </ControlRow>
            <ActionRow
              id="put-online"
              label={rows.putOnline.label}
              detail={rows.putOnline.detail}
              action={rows.putOnline.action}
              onChoose={actions.onPutOnline}
            />
            <ActionRow
              id="host-yourself"
              label={rows.hostYourself.label}
              detail={rows.hostYourself.detail}
              action={rows.hostYourself.action}
              onChoose={actions.onHostYourself}
            />
            <ActionRow
              id="secrets"
              label={rows.secrets.label}
              detail={rows.secrets.detail}
              action={rows.secrets.action}
              onChoose={actions.onSecrets}
            />
            <ControlRow
              id="folder"
              label={rows.folder.label}
              detail={rows.folder.detail}
            >
              <button
                type="button"
                onClick={actions.onShowFolder}
                className={buttonClasses({ variant: 'outline', size: 'sm' })}
              >
                {rows.folder.action}
              </button>
            </ControlRow>
          </div>
          <div
            data-testid="settings-sovrium-part"
            className="flex flex-col gap-2"
          >
            <SectionLabel>{copy.settings.sovriumPart}</SectionLabel>
            <ActionRow
              id="ai"
              label={rows.ai.label}
              detail={aiInUse}
              action={rows.ai.action}
              onChoose={actions.onChangeAi}
            />
            <p className="text-muted-foreground px-1 text-sm">{copy.aiChoice.recommendation}</p>
            <ActionRow
              id="own-tool"
              label={rows.ownTool.label}
              detail={rows.ownTool.detail}
              action={rows.ownTool.action}
              onChoose={actions.onOwnTool}
            />
            <ControlRow
              id="language"
              label={rows.language.label}
            >
              <LanguageSelect
                locale={locale}
                copy={copy}
                testId="settings-language"
                onLocale={actions.onLocale}
              />
            </ControlRow>
            <ControlRow
              id="updates"
              label={rows.updates.label}
              detail={rows.updates.detail}
            >
              <Switch.Root
                checked={checkUpdates}
                onCheckedChange={(on: boolean) => actions.onUpdates(on)}
                aria-label={rows.updates.label}
                data-size="default"
                className={computeSwitchTrackClasses()}
              >
                <Switch.Thumb className={computeSwitchThumbClasses()} />
              </Switch.Root>
            </ControlRow>
            <p className="text-muted-foreground px-1 text-sm">{copy.update.disclosure}</p>
            {checkUpdates && (
              <div className="flex flex-col items-start gap-2 px-1">
                <button
                  type="button"
                  data-testid="update-check"
                  disabled={updateCheck.running}
                  onClick={actions.onCheckUpdate}
                  className={buttonClasses({ variant: 'outline', size: 'sm' })}
                >
                  {updateCheck.running ? copy.update.checking : copy.update.check}
                </button>
                <p
                  role="status"
                  data-testid="update-answer"
                  className="text-sm empty:hidden"
                >
                  {updateCheck.answer}
                </p>
              </div>
            )}
          </div>
          {version !== undefined && (
            <p className="text-muted-foreground mt-auto px-1 text-xs">
              {copy.settings.about(version)}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
