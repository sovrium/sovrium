# On Success: Where a Form Sends Its Visitor

> **Feature Area**: Forms — Post-submit behavior
> **Schema**: `src/domain/models/app/forms/on-success.ts`, `src/domain/models/app/forms/form-address-validation.ts`
> **Origin**: split out of [On Success and On Error](onsuccess-and-onerror.md), which is at its fifty-criterion cap; the spec ids keep the `APP-FORMS-` sequence. Decision: DEC-1607.

---

## US-FORMS-SUCCESS-ADDRESSES: A Form Sends Its Visitor Only Where Its Author Wrote

**As a** developer,
**I want to** quote a respondent's answers in the address a form sends her to after she has sent it,
**so that** a thank-you page can greet her by her answers, without any answer ever choosing the site she is sent to.

### Behaviour

A redirect's `url` may quote an answer (`$form.<field>`, `$record.<column>`, `$submission.id`) in its path, its query or its fragment. A path on this site stays on this site, whatever the answers. An absolute address keeps the site its author wrote: an answer is placed in the path or the query, never in the host name.

```yaml
onSuccess:
  type: redirect
  url: https://partner.example/thanks/$form.team?for=$form.email
```

An answer quoted before the first slash after the host name (`https://partner.example$form.team/thanks`) could become part of the host. The config is read with a warning naming the form and saying to put the answer after the first slash, and the visitor is never sent to a site other than the one written: she stays on this site.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                            | Status |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-634                          | A redirect to a path on this site quoting answers in its path and its query sends the visitor there, on this site                                                                                    | ✅     |
| APP-FORMS-635                          | A redirect to an absolute address quoting answers in its path and its query sends the visitor to that site, on the path the answers fill                                                             | ✅     |
| APP-FORMS-636                          | An absolute redirect quoting an answer against its host name is warned about when the config is read, and an answer that would change the host never sends the visitor to another site               | ✅     |
| APP-FORMS-637                          | A success-page button whose address quotes an answer keeps the site its author wrote: an answer in its path reaches that site, and one against its host name never sends the visitor to another site | ✅     |
| APP-FORMS-SUCCESS-ADDRESSES-REGRESSION | A sign-up sends its visitor where its author wrote, whatever she answers                                                                                                                             | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/forms/on-success.ts`
- **Address check**: `src/domain/models/app/forms/form-address-validation.ts`
- **Runtime**: `src/presentation/render/forms/form-runtime-script.ts`
- **E2E Spec**: `specs/forms/success-addresses.spec.ts`

---

## Coverage Summary

| User Story                 | Title                                                | Spec Count | Status   |
| -------------------------- | ---------------------------------------------------- | ---------- | -------- |
| US-FORMS-SUCCESS-ADDRESSES | A Form Sends Its Visitor Only Where Its Author Wrote | 4          | Complete |
| **Total**                  |                                                      | **4**      |          |
