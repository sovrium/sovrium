# Polling for New Items

> **Feature Area**: Automations - State Action
> **Schema**: `src/domain/models/app/automations/actions/state/filter-new.ts` (`state` / `filterNew`)
> **E2E Specs**: `specs/automations/actions/polling-new-items.spec.ts`
> **Decision**: `docs/user-stories/decisions.md` DEC-158

## US-AUTOMATIONS-ACTIONS-POLLING-NEW-ITEMS: Act Only on What Appeared Since the Last Run

**As a** developer polling an API on a schedule (new bank transactions, new invoices, new sign-ups),
**I want to** keep only the items my automation has not seen before, and remember how far it has read,
**so that** "every 15 minutes, file the new Qonto transactions" is three steps of config, with no state bookkeeping written by hand and nothing processed twice.

### Overview

Most business APIs have no webhook for what matters, so the recipe is a `cron` trigger, an `http`
step that fetches the latest page, and then the work — for the items that are new. Deciding which
items are new by hand takes a stored id, a read, a comparison in a `code` step, and care for the API
page that overlaps the previous one; a slip files a transaction twice, or never.

`state` / `filterNew` does it in one step. It keeps the items of a list whose `key` it has not
returned before, and remembers them for the next run.

```yaml
automations:
  - name: file-qonto-transactions
    trigger: { type: cron, expression: '*/15 * * * *' }
    actions:
      - name: lastSettled
        type: state
        operator: get
        props: { key: qonto-last-settled, namespace: qonto }
      - name: fetch
        type: http
        operator: get
        props:
          url: https://thirdparty.qonto.com/v2/transactions
          connection: qonto
          query: { iban: $env.QONTO_IBAN, settled_at_from: '{{steps.lastSettled.value}}' }
      - name: newTransactions
        type: state
        operator: filterNew
        props:
          input: '{{steps.fetch.body.transactions}}'
          key: transaction_id
          cursor: { field: settled_at, stateKey: qonto-last-settled }
          namespace: qonto
```

| Property   | Default | Meaning                                                                                                                                                                                                       |
| ---------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `input`    | —       | The list, usually a page a previous step fetched.                                                                                                                                                             |
| `key`      | —       | The field identifying an item. An item whose key was returned before is dropped, even if its other fields changed.                                                                                            |
| `cursor`   | —       | `field` orders items (ISO date or number); items at or below the stored value are dropped, and the value highest returned is stored under `stateKey`, where a `state` / `get` before the request can read it. |
| `initial`  | `skip`  | The first run returns nothing and remembers everything already there, so switching the automation on does not replay history. `emit` returns everything.                                                      |
| `remember` | 1 000   | How many keys are kept, most recent first. Set it above the largest page the API returns.                                                                                                                     |

The step's output is `items` — the new items, in the order they came — and `count`. Memory is per automation, per step name and per `namespace`, so two automations polling the same API do not steal each other's items. What a step returns is remembered as soon as the step completes.

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                | Status |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-POLLING-NEW-ITEMS-001        | The first run returns nothing, and the next run returns only the item that appeared since                | ✅     |
| APP-AUTOMATION-ACTION-POLLING-NEW-ITEMS-002        | With `initial: emit`, the first run returns every item                                                   | ✅     |
| APP-AUTOMATION-ACTION-POLLING-NEW-ITEMS-003        | An item returned again with changed fields but the same key is not returned twice                        | ✅     |
| APP-AUTOMATION-ACTION-POLLING-NEW-ITEMS-004        | The cursor is stored for the next request, and items at or below it are dropped even under an unseen key | ✅     |
| APP-AUTOMATION-ACTION-POLLING-NEW-ITEMS-005        | Two automations polling the same list each see every new item once                                       | ✅     |
| APP-AUTOMATION-ACTION-POLLING-NEW-ITEMS-REGRESSION | A scheduled poll acts only on what appeared since its last run                                           | ✅     |

### E2E Spec File

- `specs/automations/actions/polling-new-items.spec.ts`

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/state/filter-new.ts`, in the state action family.
- **Runtime**: the state action handler, storing the seen keys and the cursor in the app's key-value state; the specs run the steps from a `webhook` trigger so each run happens on demand — the behaviour does not depend on the trigger.
