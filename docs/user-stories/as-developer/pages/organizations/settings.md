# Organisation Settings

> **Feature Area**: Pages - Customer Organisations
> **Schema**: `src/domain/models/app/pages/components/component-types/specialty/organization-settings.ts`
> **API Routes**: `PATCH /api/organizations/{id}`, `GET /api/organizations/{id}/export`, `POST /api/organizations/{id}/close`
> **E2E Specs**: `specs/pages/organizations/settings.spec.ts`
> **Decision**: DEC-2065 (points 1 to 6, 13)
> **Status**: `[x]` Complete, on SQLite and on PostgreSQL

---

## Overview

An owner renames her organisation, takes away everything it holds, and closes it. The `organization-settings` block draws the three, on a page the author opens to owners.

What closing ends and what the ZIP holds is [Organisation Lifecycle](../../account/organization-lifecycle.md); this story draws it.

---

## US-PAGES-ORGANIZATIONS-SETTINGS: An owner renames, downloads and closes her organisation herself

**As a** developer whose customers may leave,
**I want to** place one block that hands them their data and lets them close,
**so that** a departure needs nobody from my side, and never happens by accident.

### Configuration

```yaml
pages:
  - name: organisation-settings
    path: /settings
    access: { require: [organization:owner] }
    components:
      - type: organization-settings
```

The access of the page is what keeps it, and its line in the menu, from a member.

### What it is drawn with

The settings sections, the field and the confirmation with a typed name that exist. No action renames, exports or closes an organisation, so no `form` or `button` does.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                     | Status |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ORGANIZATION-SETTINGS-001        | An owner sees three sections: the name, her data and the closing, each naming the organisation she works in                                                                                                                   | ✅     |
| APP-PAGES-ORGANIZATION-SETTINGS-002        | She renames it: the page says it is saved, the switcher of the same page reads the new name without a page load, and a member reads it on her next page                                                                       | ✅     |
| APP-PAGES-ORGANIZATION-SETTINGS-003        | An empty name and one of more than 100 characters are refused under the field, and the name is unchanged                                                                                                                      | ✅     |
| APP-PAGES-ORGANIZATION-SETTINGS-004        | "Download" gives one ZIP with the records, the files and the people of this organisation and nothing of another                                                                                                               | ✅     |
| APP-PAGES-ORGANIZATION-SETTINGS-005        | A download being prepared says so, and to keep the page open; pressed again, it does not start twice; one that did not finish says so in the same place and can be asked for again                                            | ✅     |
| APP-PAGES-ORGANIZATION-SETTINGS-006        | Closing opens a dialog that says how many people lose access, what stops, that nobody can open it again and that the data must be downloaded first; the number is the true one                                                | ✅     |
| APP-PAGES-ORGANIZATION-SETTINGS-007        | The button of the dialog stays off until the name is typed as it is written; another name closes nothing. Renamed meanwhile, it is not closed: the dialog stays, says so and puts her in the field that asks for the new name | ✅     |
| APP-PAGES-ORGANIZATION-SETTINGS-008        | Cancelled, the dialog closes and the organisation stays open                                                                                                                                                                  | ✅     |
| APP-PAGES-ORGANIZATION-SETTINGS-009        | Closed, she lands on the page that says which organisation was closed and lists her others; the browser's back button shows nothing of it                                                                                     | ✅     |
| APP-PAGES-ORGANIZATION-SETTINGS-010        | A member finds the page missing and no line for it in the menu, and the block placed on a page she opens draws nothing for her                                                                                                | ✅     |
| APP-PAGES-ORGANIZATION-SETTINGS-011        | An owner made a member while the page is open is refused the rename and the closing, and nothing changes                                                                                                                      | ✅     |
| APP-PAGES-ORGANIZATION-SETTINGS-012        | In an app in French every word of the block and its dialog is French                                                                                                                                                          | ✅     |
| APP-PAGES-ORGANIZATION-SETTINGS-013        | The page sends no request after it has loaded until she acts, a rename is 0 document loads and a closing is one                                                                                                               | ✅     |
| APP-PAGES-ORGANIZATION-SETTINGS-REGRESSION | An owner renames her organisation, downloads it, fails to close it with the wrong name, then closes it and chooses another                                                                                                    | ✅     |

### Words

The key of each sentence in the engine's words, in both languages. A part in braces is filled in.

| Key                                     | English                                                                                                                              | French                                                                                                                                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organizations.settings.title`          | Settings                                                                                                                             | Paramètres                                                                                                                                                                                |
| `organizations.settings.name.title`     | Name                                                                                                                                 | Nom                                                                                                                                                                                       |
| `organizations.settings.name.help`      | Everyone in the organisation sees it.                                                                                                | Visible par toute l’organisation.                                                                                                                                                         |
| `organizations.settings.name.save`      | Save                                                                                                                                 | Enregistrer                                                                                                                                                                               |
| `organizations.settings.name.saved`     | The new name is saved.                                                                                                               | Le nouveau nom est enregistré.                                                                                                                                                            |
| `organizations.settings.name.empty`     | Give your organisation a name.                                                                                                       | Donnez un nom à votre organisation.                                                                                                                                                       |
| `organizations.settings.name.tooLong`   | A name has at most {count} characters.                                                                                               | Un nom compte au plus {count} caractères.                                                                                                                                                 |
| `organizations.settings.data.title`     | Your data                                                                                                                            | Vos données                                                                                                                                                                               |
| `organizations.settings.data.lead`      | Download everything                                                                                                                  | Tout télécharger                                                                                                                                                                          |
| `organizations.settings.data.help`      | One ZIP: the records, the files, the people.                                                                                         | Un seul fichier ZIP : les enregistrements, les fichiers, les personnes.                                                                                                                   |
| `organizations.settings.data.download`  | Download                                                                                                                             | Télécharger                                                                                                                                                                               |
| `organizations.settings.data.preparing` | Your download is being prepared. Keep this page open.                                                                                | Votre téléchargement se prépare. Gardez cette page ouverte.                                                                                                                               |
| `organizations.settings.data.failed`    | The download did not finish. Check your connection, then try again.                                                                  | Le téléchargement n’a pas abouti. Vérifiez votre connexion, puis réessayez.                                                                                                               |
| `organizations.settings.close.title`    | Close {organization}                                                                                                                 | Fermer {organization}                                                                                                                                                                     |
| `organizations.settings.close.lead`     | Everyone loses access at once. Nothing is deleted at that moment.                                                                    | Tout le monde perd l’accès aussitôt. Rien n’est supprimé à ce moment-là.                                                                                                                  |
| `organizations.settings.close.help`     | Download the data first. You cannot once it is closed.                                                                               | Téléchargez d’abord les données. Ce ne sera plus possible après la fermeture.                                                                                                             |
| `organizations.settings.close.open`     | Close the organisation                                                                                                               | Fermer l’organisation                                                                                                                                                                     |
| `organizations.close.title`             | Close {organization}?                                                                                                                | Fermer {organization} ?                                                                                                                                                                   |
| `organizations.close.stops`             | Its {count} people lose access at once. Its API keys, connected apps and waiting invitations stop working. Nobody can open it again. | Ses {count} personnes perdent l’accès aussitôt. Ses clés d’API, ses applications connectées et ses invitations en attente cessent de fonctionner. Personne ne pourra la rouvrir.          |
| `organizations.close.stopsOne`          | Its only person loses access at once. Its API keys, connected apps and waiting invitations stop working. Nobody can open it again.   | La seule personne qui y travaille perd l’accès aussitôt. Ses clés d’API, ses applications connectées et ses invitations en attente cessent de fonctionner. Personne ne pourra la rouvrir. |
| `organizations.close.keeps`             | Its data is kept until {app} erases it. Download it first: you cannot once it is closed.                                             | Ses données sont conservées jusqu’à ce que {app} les efface. Téléchargez-les d’abord : ce ne sera plus possible après la fermeture.                                                       |
| `organizations.close.type`              | Type {organization} to confirm                                                                                                       | Saisissez {organization} pour confirmer                                                                                                                                                   |
| `organizations.close.confirm`           | Close it                                                                                                                             | La fermer                                                                                                                                                                                 |
| `organizations.close.renamed.title`     | Its name changed meanwhile                                                                                                           | Son nom a changé entre-temps                                                                                                                                                              |
| `organizations.close.renamed.body`      | Nothing was closed. Type its new name to close it.                                                                                   | Rien n’a été fermé. Saisissez son nouveau nom pour la fermer.                                                                                                                             |

`organizations.close.stopsOne` is `stops` when she is the only person in it. `{count}` under `name.tooLong` is the limit the server holds.

**While the download is prepared**, `data.preparing` takes the place of the help line from the first press. It asks her to keep the page open because the file arrives in it: leaving the page ends the download. One that did not finish says `data.failed` in the same place, and can be asked for again.

**An organisation renamed while the question was open** is not closed (`400`): `close.renamed.title` over `close.renamed.body` stands in the dialog, whose title and field then name the new one.

**A closing that did not go through** otherwise says so in its dialog with `organizations.failed.title` and `organizations.failed.body`, and what she typed stays. An owner made a member meanwhile reads `organizations.people.noLongerOwner`: these three are among the words of [the people block](people.md#words).

**The French the specs read**: Vos données, Enregistrer, Télécharger, Fermer l’organisation.

### What a write redraws

| Write    | Concerned                               | Refresh                    |
| -------- | --------------------------------------- | -------------------------- |
| Rename   | Every element of the page that names it | In place, 0 document loads |
| Download | Nothing                                 | None                       |
| Close    | Everything on the page                  | One page load              |

### What may not grow

A page that does not place the block: not by a byte of its HTML, a statement or a request, except for the name of the app's one stylesheet, which carries the look of the block (`APP-PAGES-ORGANIZATION-SWITCHER-015` proves it for the four blocks). With it, the page reads the name and the number of people, and nothing of what the ZIP would hold.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/specialty/organization-settings.ts`
- **The writes and the download**: `src/presentation/api/auth/organization-routes.ts`, `src/presentation/api/auth/organization-lifecycle-routes.ts`

### How it is drawn

- **In a narrow block** "Save" stays beside the name, and the button that closes goes under its text.
- **A name** saved is said in a message, and the focus stays on "Save". One refused takes the focus, and typing clears the refusal.
- **A download** on its way keeps its button, which starts nothing again; one that failed is told in place.
- **The question that closes** focuses the field of the name. Escape and "Cancel" close it and forget what was typed.
- **Dark mode** is the colours of the app, with nothing of the block's own.
