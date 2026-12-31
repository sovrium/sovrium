# Unknown Properties — the excess-property contract

> **Type**: cross-cutting contract reference, **not** a user story. It owns no spec file;
> it states one rule and names the stories that assert it. See
> [Config Contract](../cli/config-contract.md) and
> [Config Validation](../cli/config-validation.md) for the acceptance criteria, and
> [DEC-075](../../decisions.md) for the decision and its alternatives.
>
> **Feature Area**: App Schema — the whole config surface
> **Implementation**: `src/application/use-cases/config/decode-app-config.ts`,
> `src/domain/models/app/app-excess-property-report.ts`

---

## The contract

> **Every property in your config is either understood and honoured, or reported as an
> error. Nothing is silently ignored.**

`sovrium validate`, `sovrium start` and `sovrium build` all enforce it, identically,
because all three run the one pipeline in `decode-app-config.ts`.

## Why it needed stating

Left to its default, Effect Schema's `Schema.Struct` strips an undeclared property. It does not
appear in the decoded config, no renderer or use-case ever sees it, and nothing is logged.
So `tag: 'h1'` on a `text` component — where the property is spelled `element` — would boot a
server that quietly renders a `<p>`. The author's only evidence that the config is wrong
would be the feature not being there.

That is worse than a crash. A crash names the line; a silent strip hands you a running app
that disagrees with the file you wrote, and no way to tell which of your properties
survived. It is silent data loss on the author's input.

## The rule, stated exactly

| Situation                               | Result                                        |
| --------------------------------------- | --------------------------------------------- |
| Declared by `AppSchema` and valid       | Honoured                                      |
| Declared, but holds an undeclared value | **Error** — the value is named                |
| Not declared at this node               | **Error** — the property is named and located |
| Inside `props`                          | Forwarded verbatim, **not checked**           |

### Severity: there is no `warn` class

Every finding is fatal. A config is either understood or refused, never quietly repaired.

There is no honoured-but-deprecated spelling either: a spelling is current or it is refused, because a
legacy spelling that still works is one nobody migrates off.

Adding a `warn` class needs written justification in the check's own JSDoc.

### `props` is the one deliberate exception — and the escape hatch

`props` is an **open passthrough** for HTML and ARIA attributes. Sovrium forwards its
contents to the browser without interpreting them, so it cannot know which keys are
meaningful, and a typo _inside_ `props` is not caught:

```yaml
components:
  - type: text
    content: Hello
    props:
      data-analytics-id: hero # forwarded, never checked
      aria-lbl: Hero # a typo for aria-label — forwarded, never checked
```

The same key one level up **is** rejected, and `CLI-VALIDATE-016` pins both halves so the
carve-out can never quietly widen into "the reporter does not run on this node".

This is also the migration route: an attribute Sovrium has no schema property for belongs
under `props`, which is where it was always meant to go.

## What the author reads

Accepted keys are read off the AST the decoder was checking against, so the list cannot
drift from the schema:

```text
Error: Sovrium refused this configuration — nothing was started.

  Unknown property 'tag' on component type 'text'
    at pages[0].components[0]
    Accepted here: type, children, props, content, interactions, responsive,
                   visibility, i18n, session, element, required

Run `sovrium validate <config>` to check a config without side effects.
```

The frame says nothing about the cause. It carries every refusal — a config that is not
an object at all, an unresolvable foreign key — so naming one would make the frame lie
about the report it wraps.

Three limits are real and worth stating up front:

- **One property per run.** Effect decodes with `errors: 'first'`, so a config with three
  typos yields one finding. The author fixes them one run at a time.
- **Suggestions are edit-distance only.** `elemnt` → `element` is offered; `tag` →
  `element` is not derivable and is not invented. A suggester that always produces
  something sends the author to the wrong property; the accepted-key list carries `element`
  either way.
- **This report covers excess properties, nothing else.** A failure of a cross-field RULE
  — `min` greater than `max` on an integer field — falls back to the decoder's own
  indented tree, which is ~80 lines. The reporter deliberately stays silent there rather
  than guess (see the union-branch note below).

## Where the rule is asserted

| Spec ID                        | What it pins                                                                                           | Owning story                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| CLI-CONFIG-CONTRACT-001        | `validate` returns the contract verdict for the whole fixture table                                    | [Config Contract](../cli/config-contract.md)     |
| CLI-CONFIG-CONTRACT-002        | `start` returns the same verdict for the same table                                                    | [Config Contract](../cli/config-contract.md)     |
| CLI-CONFIG-CONTRACT-003        | `build` returns the same verdict for the same table                                                    | [Config Contract](../cli/config-contract.md)     |
| CLI-CONFIG-CONTRACT-REGRESSION | All three agree, and neither silently drops nor silently passes                                        | [Config Contract](../cli/config-contract.md)     |
| CLI-VALIDATE-013               | An unrecognised component property is named with its config path, without the decoder union-tree noise | [Config Validation](../cli/config-validation.md) |
| CLI-VALIDATE-016               | A key inside `props` is accepted; the same key one level up is not                                     | [Config Validation](../cli/config-validation.md) |
| CLI-VALIDATE-017               | An unrecognised trigger property reports in the same format                                            | [Config Validation](../cli/config-validation.md) |

## Implementation notes

- **The one pipeline**: `decode-app-config.ts` runs the decode
  with `onExcessProperty: 'error'`, then the semantic checks. There is deliberately **no**
  excess-property option on `DecodeAppConfigOptions`, so
  no call site can opt out of the rule.
- **The report**: `excess-property-report.ts` — walks the issue tree, reads accepted keys
  off `Composite.ast.propertySignatures`, and picks one union branch by how much of what
  the author wrote it recognises.
- **Union-branch selection must credit a refinement failure.** A branch whose own failure
  is a `Schema.filter` produces `Refinement → Type`: no findings. Left alone it
  would score zero, a sibling that did not even match `type` would win on incidental key overlap, and a
  real property would be reported as unknown. A matching discriminant is therefore decisive, whether the
  branch failed on a property or on a rule: an integer field written
  `{ type: 'integer', min: 100, max: 10 }` is reported on its rule, never as `Unknown property 'min'`.
- **The `props` carve-out** needs no special case: `props` decodes as an open record, so no
  `Unexpected` issue is ever raised inside it.
- **Clean refusal**: `src/domain/errors/config-rejected.ts` — a refused config is not a
  Sovrium fault, so it prints as prose rather than as a stack with a "file an issue" link.
- **What stays out of the boot path**: the four `validate`-only authoring sweeps (unknown
  field types, component field references, view-type presence, `rowColorField`). DEC-075
  states the boundary — a rule may run at boot only if its verdict is derived from the
  schema itself and decidable from the config alone.
