/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { lookupStep, lookupTrigger } from '../flow/step-mappings'
import {
  NO_APP,
  normaliseZapierApp,
  ZAPIER_RECORD_EVENTS,
  ZAPIER_STEPS,
} from './zapier-step-mappings'

const targetOf = (app: string, operation?: string) => lookupStep('zapier', app, operation)?.target

const actionOf = (app: string, operation?: string) => {
  const target = targetOf(app, operation)
  return target?.kind === 'action' ? `${target.action.type}/${target.action.operator}` : undefined
}

const callOf = (app: string, operation?: string) => {
  const target = targetOf(app, operation)
  return target?.kind === 'connection' ? `${target.connection}:${target.operation}` : undefined
}

const todoOf = (app: string, operation?: string) => {
  const target = targetOf(app, operation)
  return target?.kind === 'todo' ? target.reason : undefined
}

describe('normaliseZapierApp', () => {
  test('strips the version and the platform suffix', () => {
    expect(normaliseZapierApp('SlackCLIAPI@1.20.0')).toBe('Slack')
    expect(normaliseZapierApp('SlackAPI')).toBe('Slack')
    expect(normaliseZapierApp('BranchingAPI')).toBe('Branching')
    expect(normaliseZapierApp('App64450CLIAPI@1.0.0')).toBe('App64450')
  })

  test('keeps a name that is only a suffix', () => {
    expect(normaliseZapierApp('API')).toBe('API')
  })
})

describe('Zapier trigger rows', () => {
  test('every Schedule spelling and action is cron', () => {
    for (const app of ['ScheduleAPI', 'ScheduleCLIAPI', 'ScheduleCLIAPI@1.7.0'])
      for (const action of ['everyDay', 'everyWeek', 'everyMonth', 'everyHour', 'schedule_daily'])
        expect(lookupTrigger('zapier', app, action)?.target).toBe('cron')
  })

  test('every Catch Hook spelling is a webhook', () => {
    for (const app of ['WebHookAPI', 'WebHookCLIAPI@1.0.0'])
      for (const action of ['hook', 'hook_v2', 'hook_raw'])
        expect(lookupTrigger('zapier', app, action)?.target).toBe('webhook')
  })

  test('Airtable new and updated records are record triggers with their events', () => {
    expect(lookupTrigger('zapier', 'AirtableCLIAPI@2.1.0', 'newRecord')?.target).toBe('record')
    expect(lookupTrigger('zapier', 'AirtableCLIAPI', 'newRecordInView')?.loss).toBeDefined()
    expect(lookupTrigger('zapier', 'AirtableCLIAPI', 'updated_record')?.target).toBe('record')
    expect(ZAPIER_RECORD_EVENTS['updated_record']).toEqual(['update'])
  })

  test('a Typeform entry is a form trigger', () => {
    expect(lookupTrigger('zapier', 'TypeformCLIAPI@1.3.0', 'entries_resthook_v2')?.target).toBe(
      'form'
    )
  })

  test('a Chrome-extension push starts by hand, with a TODO', () => {
    const row = lookupTrigger('zapier', 'ZapierPushConvertedCLIAPI@1.0.0', 'push')
    expect(row?.target).toBe('manual')
    expect(row?.todo).toContain('Chrome extension')
  })

  test('a Mailparser email starts from a webhook, with a TODO', () => {
    const row = lookupTrigger('zapier', 'MailParserIOCLIAPI', 'automatic_new_email')
    expect(row?.target).toBe('webhook')
    expect(row?.todo).toContain('webhook integration')
  })

  test('a Jotform or Webflow submission is a form trigger with a webhook fallback loss', () => {
    for (const [app, action, tool] of [
      ['JotFormCLIAPI@1.2.0', 'newSubmission', 'Jotform'],
      ['WebflowCLIAPI', 'form_submission', 'Webflow'],
    ] as const) {
      const row = lookupTrigger('zapier', app, action)
      expect(row?.target).toBe('form')
      expect(row?.loss).toContain(`${tool} calls the trigger with its own webhook body`)
    }
  })

  test('a lemlist activity starts from a webhook, with a TODO', () => {
    const row = lookupTrigger('zapier', 'lemlistCLIAPI@2.0.0', 'activity')
    expect(row?.target).toBe('webhook')
    expect(row?.todo).toContain('lemlist webhook')
    expect(row?.connection).toEqual({ connection: 'lemlist', operation: 'post-hooks' })
  })

  test('a Gmail search starts by hand, with a TODO naming its cron rebuild', () => {
    const row = lookupTrigger('zapier', 'GoogleMailV2CLIAPI', 'search')
    expect(row?.target).toBe('manual')
    expect(row?.todo).toContain('google/list-messages')
  })

  test('a trigger with no app starts by hand, with a TODO saying so', () => {
    const row = lookupTrigger('zapier', NO_APP, '')
    expect(row?.target).toBe('manual')
    expect(row?.todo).toContain('names no app for this trigger')
  })

  test('a Gmail new email has no trigger row', () => {
    expect(lookupTrigger('zapier', 'GoogleMailV2CLIAPI', 'new_email')).toBeUndefined()
  })
})

describe('Zapier step rows', () => {
  test('Slack, HubSpot and Gmail steps call their library connections', () => {
    expect(callOf('SlackAPI', 'send_channel_message')).toBe('slack:post-message')
    expect(callOf('SlackCLIAPI@1.20.0', 'channel_message')).toBe('slack:post-message')
    expect(callOf('HubSpotCLIAPI', 'create_contact')).toBe('hubspot:post-v3-objects-contacts')
    expect(callOf('HubSpotCLIAPI', 'upsert_contact')).toBe('hubspot:post-v3-objects-contacts')
    expect(lookupStep('zapier', 'HubSpotCLIAPI', 'upsert_contact')?.loss).toBeDefined()
    expect(callOf('GoogleMailV2CLIAPI', 'message')).toBe('google:send-email')
    expect(callOf('GoogleMailV2API@1.0.0', 'message')).toBe('google:send-email')
  })

  test('Airtable record steps are record actions, each a TODO', () => {
    expect(actionOf('AirtableCLIAPI', 'findRecord')).toBe('record/list')
    expect(actionOf('AirtableCLIAPI', 'updateRecord')).toBe('record/update')
    expect(actionOf('AirtableCLIAPI', 'createRecord')).toBe('record/create')
    expect(lookupStep('zapier', 'AirtableCLIAPI', 'createRecord')?.todo).toBeDefined()
  })

  test('every Code spelling is a code stub', () => {
    expect(actionOf('CodeAPI', 'run_javascript')).toBe('code/runTypescript')
    expect(actionOf('CodeCLIAPI@1.0.1', '01929fad-d3dd-62c2-52ed-7868d5fcc691')).toBe(
      'code/runTypescript'
    )
    expect(actionOf('App64450CLIAPI', 'run_javascript')).toBe('code/runTypescript')
    expect(actionOf('App64450CLIAPI', 'run_async_javascript')).toBe('code/runTypescript')
  })

  test('webhook requests are HTTP requests on both platforms', () => {
    for (const operation of ['post', 'get', 'put', 'custom']) {
      expect(actionOf('WebHookAPI', operation)).toBe('http/request')
      expect(actionOf('WebHookCLIAPI@1.0.0', operation)).toBe('http/request')
    }
  })

  test('Paths, Filter, Delay and Sub-Zap', () => {
    expect(actionOf('BranchingAPI', 'branch')).toBe('path/branch')
    expect(actionOf('FilterAPI', 'filter')).toBe('filter/continue')
    expect(actionOf('DelayCLIAPI', 'delay_for')).toBe('delay/wait')
    expect(actionOf('DelayAPI', 'delay_until')).toBe('delay/wait')
    expect(actionOf('SubZapCLIAPI', 'call_sub_zap')).toBe('automation/call')
  })

  test('a Mailjet template send calls the mailjet connection, the template staying in Mailjet', () => {
    expect(callOf('MailJetCLIAPI', 'send_email_with_template_v2')).toBe('mailjet:send-email')
  })

  test('a Formatter maps only the transforms that have a one-to-one action', () => {
    expect(actionOf('ZapierFormatterCLIAPI', 'datetime:formatting')).toBe('date/format')
    expect(actionOf('ZapierFormatterCLIAPI', 'datetime:add_time')).toBe('date/add')
    for (const family of ['util', 'text', 'datetime', 'number', 'line_item'])
      expect(targetOf('ZapierFormatterCLIAPI@1.0.8', family)).toBeUndefined()
  })

  test('a Drive upload calls the google connection, on both platforms', () => {
    expect(callOf('GoogleDriveAPI', 'file')).toBe('google:upload-file')
    expect(callOf('GoogleDriveCLIAPI@1.4.0', 'file')).toBe('google:upload-file')
  })

  test('a Drive share calls the google connection, on both platforms', () => {
    expect(callOf('GoogleDriveAPI', 'share_file')).toBe('google:share-file')
    expect(callOf('GoogleDriveCLIAPI@1.4.0', 'share_file')).toBe('google:share-file')
  })

  test('an Outlook email calls the microsoft-365 connection', () => {
    expect(callOf('MicrosoftOutlookCLIAPI@1.0.0', 'send_email')).toBe('microsoft-365:send-mail')
  })

  test('a Dropbox upload calls the dropbox connection', () => {
    expect(callOf('DropBoxCLIAPI@1.2.0', 'file')).toBe('dropbox:upload-file')
  })

  test('a Sheets row appends with the google-sheets connection, on both platforms', () => {
    expect(callOf('GoogleSheetsV2CLIAPI', 'add_row')).toBe('google-sheets:append-sheet-values')
    expect(callOf('GoogleSheetsV2API@2.0.0', 'add_row')).toBe('google-sheets:append-sheet-values')
  })

  test('a private app and PDFfiller have no row: the connection decides', () => {
    expect(targetOf('App25273CLIAPI@1.0.0', 'retrieve_records_list')).toBeUndefined()
    expect(targetOf('PDFfillerCLIAPI', 'create_fillable_template_async')).toBeUndefined()
  })

  test('a Salesforce find is a SOQL query; a create is a TODO naming the object operations', () => {
    expect(callOf('SalesforceCLIAPI', 'find_record')).toBe('salesforce:query')
    expect(lookupStep('zapier', 'SalesforceCLIAPI', 'find_record')?.loss).toContain('SOQL')
    expect(callOf('SalesforceCLIAPI', 'find_record_by_query')).toBe('salesforce:query')
    expect(lookupStep('zapier', 'SalesforceCLIAPI', 'find_record_by_query')?.loss).toContain(
      'WHERE clause'
    )
    expect(todoOf('SalesforceCLIAPI@3.1.0', 'create_record')).toContain('create-lead')
    expect(todoOf('SalesforceCLIAPI', 'create_record')).toContain('create-opportunity')
  })

  test('Docs templates and a step with no app are TODOs', () => {
    expect(todoOf('GoogleDocsV2CLIAPI', 'create_from_template')).toContain('document/generateDocx')
    expect(todoOf(NO_APP, '')).toContain('names no app')
  })

  test('both Looping steps are loops', () => {
    expect(actionOf('ZapierLoopingCLIAPI', 'loop_values_text')).toBe('loop/each')
    expect(actionOf('ZapierLoopingCLIAPI@1.0.0', 'loop_values_line_items')).toBe('loop/each')
  })

  test('a line-item Formatter maps its one-to-one date transforms', () => {
    expect(actionOf('ZapierFormatterCLIAPI', 'datetime_line_item:formatting')).toBe('date/format')
    expect(actionOf('ZapierFormatterCLIAPI', 'datetime_line_item:add_time')).toBe('date/add')
  })

  test('a line-item Formatter with no transform is a TODO naming what its family becomes', () => {
    expect(todoOf('ZapierFormatterCLIAPI', 'datetime_line_item')).toContain('date/subtract')
    expect(todoOf('ZapierFormatterCLIAPI', 'number_line_item')).toContain('number_line_item')
    expect(todoOf('ZapierFormatterCLIAPI', 'text_line_item')).toContain('data/split')
    expect(todoOf('ZapierFormatterCLIAPI', 'util_line_item')).toContain('line items')
  })

  test('each row is written once, whatever its spelling', () => {
    const keys = ZAPIER_STEPS.map(
      (row) => `${normaliseZapierApp(row.source)}#${row.operation ?? ''}`
    )
    expect(new Set(keys).size).toBe(keys.length)
  })
})
