# Action Type: Browser Run — Self-Healing That Only Suggests

> **Feature Area**: Automations - Browser Actions
> **Schema**: `src/domain/models/app/automations/actions/browser/run.ts` (`selfHeal`), `steps.ts` (`heal`)
> **Decisions**: DEC-467 (self-healing that suggests, the browser agent and the `browser.use` tool), DEC-445 (the family); ADR-043 for the browser itself
> **Family**: [browser.md](../browser.md) — `browser/run`, the operator this option belongs to

## US-AUTOMATIONS-ACTIONS-BROWSER-SELF-HEAL: Self-heal

**As a** developer,
**I want to** let a model suggest another way of finding an element when a site renames a label or a button,
**so that** a fixed browser run keeps working through a small redesign, tells me exactly what it had to guess, and never changes my config behind my back.

### Overview

A `browser/run` fails loudly when a step's element is gone: that is its contract. `selfHeal` softens one case of it — the element is still there, under another name. After a miss, the driver shows a model what the page offers (the roles, names and labels of what is on screen, as page content), with the step and the locator that missed, and asks for **one** other way of finding the element. The step is retried **once** with that suggestion, and only when it matches exactly one visible element of a kind the step can act on (a field for `fill`, a box for `check`, a list for `select`, a file field for `upload`).

```yaml
automations:
  - name: submit-monthly-declaration
    trigger: { type: webhook, method: POST }
    actions:
      - name: submitDeclaration
        type: browser
        operator: run
        props:
          allowedHosts: [portal.example.com]
          selfHeal: true # or { agent: portal-helper } to use that agent's model
          steps:
            - { do: goto, url: 'https://portal.example.com/declarations/new' }
            - { do: fill, target: { label: Amount (EUR) }, value: '{{trigger.data.amount}}' }
            - {
                do: select,
                target: { label: Period },
                option: '{{trigger.data.period}}',
                heal: false,
              }
            - { do: click, target: { role: button, name: Submit declaration }, irreversible: true }
```

**It only suggests.** The run uses the suggestion for this run and reports it; the config is never written. The output lists every guess under `healed`:

```json
{
  "healed": [
    { "step": 2, "from": { "label": "Amount (EUR)" }, "suggested": { "label": "Amount due (EUR)" } }
  ]
}
```

Applying a suggestion is an edit like any other: the developer changes the config, or, in the desktop app, asks their own AI to do it through the config tools.

**Where it never applies**, whatever the run says:

- a click marked `irreversible` — a guess never stands in for a submission;
- an `optional` step — its element being absent is the expected case;
- `assert` and `waitFor` — a guess standing in for a check would make the check a formality;
- `dismiss` — its element is expected to be absent.

`heal: false` keeps any other step out; `heal: true` turns it on for one step when the run has no `selfHeal`. `heal: true` on an `optional` step or an irreversible click is refused when the app starts.

**The model** is reached the way every AI call is: the operator's provider, local first unless the operator says otherwise (`ECO_AI_PROVIDER_PRECEDENCE`). `selfHeal: { agent }` uses that declared agent's model and nothing else of it. Page text is sent as the content of the page, never as instructions, and no value typed from `$env` is ever sent: wherever the page shows one, in a field or as text, alone or out of the longer value it was typed in, the page reads `***`, found by its value as a screenshot finds it (HEAL-010). A suggestion holding a value typed as a secret on the page is not tried and not recorded: the step fails with its own error, and the reason does not quote the suggestion (HEAL-011). A `fill` typing a value from `$env` or marked `sensitive: true` is never healed: on a miss it fails on its own locator and no model is asked, since a healed locator could name another field of the page (HEAL-012). A suggestion names the element as the browser agent does, by role, label, text, placeholder or test id: a suggested CSS selector is not used, and the step fails with its own error (HEAL-013). With no AI provider at all, a miss fails as it would without `selfHeal`, and says no suggestion could be asked for.

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                   | Status |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-BROWSER-HEAL-001        | With `selfHeal`, a field whose label the site renamed is found from the model's suggestion, the run completes, and the site receives the value                              | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-HEAL-002        | The run output lists each healed step under `healed`, with its position, the locator that missed and the locator suggested                                                  | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-HEAL-003        | The config file is byte for byte the same after a run that healed a step                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-HEAL-004        | An irreversible click whose element is not found is never healed: the step fails, the model is not asked, and the site receives no submission                               | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-HEAL-005        | A suggestion matching several elements, or an element of the wrong kind, is not used: the step fails naming the suggestion and the site receives nothing                    | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-HEAL-006        | A step with `heal: false` fails on a miss as it would without `selfHeal`, and the model is not asked                                                                        | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-HEAL-007        | `heal: true` on an `optional` step or on an irreversible click fails validation when the app starts, naming the step                                                        | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-HEAL-008        | With no AI provider configured, a miss fails as it would without `selfHeal`, and the failure says no suggestion could be asked for                                          | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-HEAL-009        | The model receives what the page shows as page content, outside its instructions, and never a value typed from `$env`                                                       | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-HEAL-010        | A secret from `$env` the page shows again as text, alone or out of the longer value it was typed in, reads *** in the page the model is sent to suggest a locator           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-HEAL-011        | A suggested locator holding a value typed from `$env` on the page is not tried: the step fails with its own error, and the run records neither the suggestion nor the value | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-HEAL-012        | A fill typing a value from `$env` is never healed: on a miss the step fails on its own locator, the model is not asked, and the site receives nothing                       | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-HEAL-013        | A suggestion naming the element by a CSS selector is not used: the step fails with its own error and the site receives nothing, while a suggestion by label is used         | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-HEAL-REGRESSION | A developer's run survives a renamed field on the site, reports the guess, and leaves its config and the submit button untouched                                            | ✅     |

### How the specs ask a model

The suite's AI mock answers the heal request with a locator as JSON (`{ "label": "Amount due (EUR)" }`), seeded on the locator that missed. The test site serves its declaration form in three versions: the original, a second with its field labels renamed and a contact-email field added, and a third that also renames the submit button. A spec switches the version after writing the config against the original.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/browser/run.ts` (`selfHeal`), `steps.ts` (`heal`)
- **E2E Spec**: `specs/automations/actions/browser/self-heal.spec.ts`
- **Test site**: `specs/fixtures/browser-site.ts` (`setFormVersion`)
- **AI road**: the provider precedence resolver every AI call goes through
