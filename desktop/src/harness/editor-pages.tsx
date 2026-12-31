/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The editor's design pages: each view on fixture frames, in English and in
 * French (`harness.html#editor-<state>` and `#editor-<state>-fr`), for design
 * review in a browser. Clicks change local state only; no IPC is sent. The
 * wired window is `index.html`, driven by the specs.
 */

import { useState, type ReactElement, type ReactNode } from 'react'
import { ChatTab, type ChatActions } from '../editor/chat/chat-tab'
import { ContextTab } from '../editor/context/context-tab'
import { copyFor, type EditorLocale } from '../editor/copy'
import { HistoryTab } from '../editor/history/history-tab'
import { EditorPanel, PanelRail, SettingsPanel } from '../editor/panel/editor-panel'
import { UpdateMessage } from '../editor/panel/update-message'
import { looksSecret } from '../editor/secret-paste'
import { SettingsScreen } from '../editor/settings/settings-screen'
import { ModelStep } from '../editor/welcome/model-step'
import { OwnKeyForm } from '../editor/welcome/own-key-form'
import { AiChoice, Welcome } from '../editor/welcome/welcome'
import {
  APPS,
  BAKERY,
  CONTEXT,
  HISTORY,
  STOPPED_ITEMS,
  STUDIO,
  TURN_ITEMS,
} from './editor-fixtures'
import type { PanelTab, TranscriptItem, UpdateStep, WindowApp } from '../editor/model'

const nothing = (): void => undefined

const ACTIONS: ChatActions = {
  onSend: nothing,
  onStop: nothing,
  onChoose: nothing,
  onConfirm: nothing,
  onDecline: nothing,
  onShow: nothing,
}

/** The window: the panel on the left, the app's place on the right (a native view in the shell). */
function WindowFrame({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <div className="bg-background text-foreground flex h-screen">
      {children}
      <div
        aria-hidden="true"
        className="bg-muted/30 flex flex-1 items-center justify-center"
      >
        <span className="text-muted-foreground/60 text-xs">app</span>
      </div>
    </div>
  )
}

function PanelPage({
  locale,
  app = STUDIO,
  items = TURN_ITEMS,
  busy = false,
  initialTab = 'chat',
  hidden = false,
  settings = false,
  update,
  answer,
}: {
  readonly locale: EditorLocale
  readonly app?: WindowApp
  readonly items?: readonly TranscriptItem[]
  readonly busy?: boolean
  readonly initialTab?: PanelTab
  readonly hidden?: boolean
  readonly settings?: boolean
  readonly update?: { readonly security: boolean; readonly step?: UpdateStep }
  readonly answer?: 'no-fix-yet'
}): ReactElement {
  const copy = copyFor(locale)
  const message =
    update === undefined ? undefined : (
      <UpdateMessage
        update={{
          offer: { security: update.security },
          later: false,
          step: update.step ?? { kind: 'idle' },
        }}
        copy={copy.update}
        actions={{ onInstall: nothing, onLater: nothing, onCancel: nothing }}
      />
    )
  const [tab, setTab] = useState<PanelTab>(initialTab)
  const [isHidden, setHidden] = useState(hidden)
  const [inSettings, setSettings] = useState(settings)
  const [draft, setDraft] = useState('')
  if (isHidden)
    return (
      <WindowFrame>
        <PanelRail
          app={app}
          copy={copy}
          updateReady={update !== undefined}
          onOpen={(next) => {
            setTab(next)
            setHidden(false)
          }}
        />
      </WindowFrame>
    )
  if (inSettings)
    return (
      <WindowFrame>
        <SettingsPanel>
          <SettingsScreen
            appName={app.name}
            aiInUse={copy.settings.ai.local('Ministral 3 8B')}
            locale={locale}
            checkUpdates
            update={message}
            updateCheck={{
              running: false,
              answer: answer === undefined ? undefined : copy.update.answers[answer],
            }}
            version="0.50.0"
            copy={copy}
            actions={{
              onBack: () => setSettings(false),
              onRename: nothing,
              onPutOnline: nothing,
              onHostYourself: nothing,
              onSecrets: nothing,
              onShowFolder: nothing,
              onChangeAi: nothing,
              onOwnTool: nothing,
              onLocale: nothing,
              onUpdates: nothing,
              onCheckUpdate: nothing,
            }}
          />
        </SettingsPanel>
      </WindowFrame>
    )
  return (
    <WindowFrame>
      <EditorPanel
        app={app}
        apps={APPS}
        copy={copy}
        tab={tab}
        onTab={setTab}
        onHide={() => setHidden(true)}
        onSettings={() => setSettings(true)}
        onOpenApp={nothing}
        onRename={nothing}
        onNewApp={nothing}
        onOpenExisting={nothing}
        update={message}
        panels={{
          chat: (
            <ChatTab
              items={items}
              busy={busy}
              draft={draft}
              onDraft={setDraft}
              copy={copy}
              actions={ACTIONS}
              looksSecret={looksSecret}
            />
          ),
          context: (
            <ContextTab
              read={{ kind: 'read', value: CONTEXT }}
              locale={locale}
              copy={copy.context}
            />
          ),
          history: (
            <HistoryTab
              read={{ kind: 'read', value: HISTORY }}
              locale={locale}
              copy={copy.history}
              onGoBack={nothing}
            />
          ),
        }}
      />
    </WindowFrame>
  )
}

function FirstRunPage({
  locale: start,
  step: first,
  memoryGb = 16,
}: {
  readonly locale: EditorLocale
  readonly step: 'welcome' | 'ai' | 'model' | 'own-key' | 'downloading'
  readonly memoryGb?: number
}): ReactElement {
  const [locale, setLocale] = useState(start)
  const [step, setStep] = useState(first)
  const copy = copyFor(locale)
  if (step === 'welcome')
    return (
      <Welcome
        locale={locale}
        copy={copy}
        onLocale={setLocale}
        onDoor={() => setStep('ai')}
      />
    )
  if (step === 'ai')
    return (
      <AiChoice
        copy={copy}
        onLocal={() => setStep('model')}
        onOwnKey={() => setStep('own-key')}
        onWaitlist={nothing}
        onBack={() => setStep('welcome')}
      />
    )
  if (step === 'own-key')
    return (
      <OwnKeyForm
        copy={copy}
        onSave={() => Promise.resolve()}
        onBack={() => setStep('ai')}
      />
    )
  return (
    <ModelStep
      machine={{
        memoryGb,
        diskFreeGb: 120,
        ollamaInstalled: false,
        localAi: true,
        measuredScores: [],
      }}
      copy={copy}
      progress={
        step === 'downloading'
          ? { model: 'ministral-3:8b', phase: 'downloading', percent: 42 }
          : undefined
      }
      meanwhile={step === 'downloading' ? copy.localModel.meanwhile : undefined}
      onChoose={() => setStep('downloading')}
      onOwnKey={() => setStep('own-key')}
      onGetOllama={nothing}
      onRetry={nothing}
      onStop={nothing}
      onBack={() => setStep('ai')}
    />
  )
}

const STATES: Readonly<Record<string, (locale: EditorLocale) => ReactElement>> = {
  chat: (locale) => <PanelPage locale={locale} />,
  'chat-empty': (locale) => (
    <PanelPage
      locale={locale}
      app={BAKERY}
      items={[]}
    />
  ),
  'chat-busy': (locale) => (
    <PanelPage
      locale={locale}
      items={TURN_ITEMS.slice(0, 2)}
      busy
    />
  ),
  'chat-stopped': (locale) => (
    <PanelPage
      locale={locale}
      items={STOPPED_ITEMS}
    />
  ),
  context: (locale) => (
    <PanelPage
      locale={locale}
      initialTab="context"
    />
  ),
  history: (locale) => (
    <PanelPage
      locale={locale}
      initialTab="history"
    />
  ),
  rail: (locale) => (
    <PanelPage
      locale={locale}
      hidden
    />
  ),
  settings: (locale) => (
    <PanelPage
      locale={locale}
      settings
    />
  ),
  'update-ready': (locale) => (
    <PanelPage
      locale={locale}
      update={{ security: false }}
    />
  ),
  'update-security': (locale) => (
    <PanelPage
      locale={locale}
      update={{ security: true }}
    />
  ),
  'update-downloading': (locale) => (
    <PanelPage
      locale={locale}
      update={{ security: true, step: { kind: 'downloading', percent: 42 } }}
    />
  ),
  'update-waiting': (locale) => (
    <PanelPage
      locale={locale}
      update={{ security: true, step: { kind: 'waiting' } }}
    />
  ),
  'update-installing': (locale) => (
    <PanelPage
      locale={locale}
      update={{ security: true, step: { kind: 'installing' } }}
    />
  ),
  'update-failed': (locale) => (
    <PanelPage
      locale={locale}
      update={{ security: true, step: { kind: 'failed' } }}
    />
  ),
  'update-rail': (locale) => (
    <PanelPage
      locale={locale}
      hidden
      update={{ security: true }}
    />
  ),
  'update-settings': (locale) => (
    <PanelPage
      locale={locale}
      settings
      update={{ security: true }}
      answer="no-fix-yet"
    />
  ),
  welcome: (locale) => (
    <FirstRunPage
      locale={locale}
      step="welcome"
    />
  ),
  'ai-choice': (locale) => (
    <FirstRunPage
      locale={locale}
      step="ai"
    />
  ),
  'model-16': (locale) => (
    <FirstRunPage
      locale={locale}
      step="model"
    />
  ),
  'own-key': (locale) => (
    <FirstRunPage
      locale={locale}
      step="own-key"
    />
  ),
  'model-downloading': (locale) => (
    <FirstRunPage
      locale={locale}
      step="downloading"
    />
  ),
  'model-6': (locale) => (
    <FirstRunPage
      locale={locale}
      step="model"
      memoryGb={6}
    />
  ),
}

/** Every design page, by hash name, in both languages. */
export const EDITOR_PAGES: Readonly<Record<string, () => ReactElement>> = Object.fromEntries(
  Object.entries(STATES).flatMap(([name, page]) => [
    [`editor-${name}`, () => page('en')],
    [`editor-${name}-fr`, () => page('fr')],
  ])
)
