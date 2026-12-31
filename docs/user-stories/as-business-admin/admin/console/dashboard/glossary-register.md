# Console — Glossary

> **Feature Area**: Admin Dashboard — the Glossary register (`/_admin/glossary`)
> **Config**: `src/admin/config/pages/` (the `glossary` page)
> **E2E Specs**: `specs/admin/console/dashboard/glossary-register.spec.ts`
> **Platform half**: [`as-business-admin/admin/glossary/catalog.md`](../../glossary/catalog.md) — `GET /api/admin/glossary`
> **Decisions**: DEC-1954 in [decisions.md](../../../../decisions.md)

---

## Overview

The glossary is what every assistant reads before it changes the app: the owner's words, what
they mean, what they stand for, the words the business never uses, and the rules it states. The
owner teaches it in conversation, one sentence at a time, and never sees the file. This page is
where the operator checks what the app has been taught.

Like the Decisions register it is a read: a word is changed by asking the assistant, never here.

---

## US-ADMIN-CONSOLE-DASHBOARD-GLOSSARY-REGISTER: Check the words my app has been taught

**As a** business owner operating my app,
**I want to** see every word and rule my assistant has been taught, with what each means and what
it stands for,
**so that** I can spot a word that is wrong and ask my assistant to correct it.

**Status**: `[x]` Complete

### Shape

One page, `/_admin/glossary`, in the console shell, bound to `GET /api/admin/glossary`: one row per
entry in the order the owner taught them, showing the word or rule, its meaning, what it stands for
in the app's own labels, and the words avoided. The page says where a word is changed (by asking the
assistant) where an operator would look for a button, and an empty glossary has an empty state that
says how a word gets there.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                   | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-GLOSSARY-001        | GIVEN an app whose glossary holds two words, WHEN the operator opens the Glossary page, THEN one row per word, in taught order, shows its meaning, what it stands for and the words avoided | ✅     |
| ADMIN-DASHBOARD-GLOSSARY-002        | The register offers no way to add, edit or delete a word, while it lists the words                                                                                                          | ✅     |
| ADMIN-DASHBOARD-GLOSSARY-REGRESSION | The words read, and no control to edit one, in one run                                                                                                                                      | ✅     |

### Implementation References

- The read it binds: `GET /api/admin/glossary`, wire contract `src/domain/models/api/admin/glossary/catalog.ts`.
- The sibling register: the Decisions page.
