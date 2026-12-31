/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  computeButtonDefaultClasses,
  buttonSlotAttributes,
} from '@/presentation/design/button-default-classes'
import { computeTableEditorFooterClasses } from '@/presentation/design/table-overlay-default-classes'
import { useImportWords } from './import-words'
import type { ImportResult, ImportWizardStep, CsvPreview } from './types'

interface DialogFooterProps {
  readonly step: ImportWizardStep
  readonly preview: CsvPreview | undefined
  readonly importResult: ImportResult | undefined
  readonly isImporting: boolean
  readonly onClose: () => void
  readonly onBack: () => void
  readonly onUploadNext: () => void
  readonly onPreviewNext: () => void
  readonly onMappingNext: () => void
  readonly onImport: () => void
}

/** One footer button: the primary fill or the secondary one. */
function FooterButton({
  variant,
  disabled,
  onClick,
  children,
}: {
  readonly variant: 'default' | 'secondary'
  readonly disabled?: boolean
  readonly onClick: () => void
  readonly children: string
}) {
  return (
    <button
      {...buttonSlotAttributes('sm')}
      type="button"
      className={computeButtonDefaultClasses({ variant, size: 'sm' })}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

/** What the step offers beside leaving it: the action that goes on comes last. */
function StepButtons({
  step,
  preview,
  isImporting,
  onUploadNext,
  onPreviewNext,
  onMappingNext,
  onImport,
}: DialogFooterProps) {
  const t = useImportWords()
  const next = t('csvImport.next', 'Next')
  if (step === 'upload' || step === 'preview') {
    return preview === undefined ? undefined : (
      <FooterButton
        variant="default"
        onClick={step === 'upload' ? onUploadNext : onPreviewNext}
      >
        {next}
      </FooterButton>
    )
  }
  if (step === 'duplicate-handling') {
    return (
      <FooterButton
        variant="default"
        disabled={isImporting}
        onClick={onImport}
      >
        {t('csvImport.import', 'Import')}
      </FooterButton>
    )
  }
  return (
    <>
      <FooterButton
        variant="secondary"
        disabled={isImporting}
        onClick={onImport}
      >
        {t('csvImport.importUnchecked', 'Import without checking')}
      </FooterButton>
      <FooterButton
        variant="default"
        disabled={isImporting}
        onClick={onMappingNext}
      >
        {next}
      </FooterButton>
    </>
  )
}

/**
 * The dialog's buttons. Back is there from the second screen on, and never
 * while rows are written or once they are: there is then nothing to go back to.
 */
export function DialogFooter(props: DialogFooterProps) {
  const { step, importResult, isImporting, onClose, onBack } = props
  const t = useImportWords()
  return (
    <div className={`${computeTableEditorFooterClasses()} flex-wrap`}>
      <FooterButton
        variant={importResult ? 'default' : 'secondary'}
        onClick={onClose}
      >
        {importResult ? t('csvImport.done', 'Done') : t('csvImport.cancel', 'Cancel')}
      </FooterButton>
      {step !== 'upload' && !isImporting && !importResult && (
        <FooterButton
          variant="secondary"
          onClick={onBack}
        >
          {t('csvImport.back', 'Back')}
        </FooterButton>
      )}
      {/* Keyed by step: the button just pressed must not turn into another one under the keyboard. */}
      {!importResult && (
        <StepButtons
          key={step}
          {...props}
        />
      )}
    </div>
  )
}
