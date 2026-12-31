# Internationalization — Built-In State Microcopy

> **Feature Area**: Internationalization - The loading, empty and failure lines the data components write themselves
> **Schema**: `src/domain/models/app/languages/interpreter-ui-strings.ts` (the interpreter catalogue this story extends; no AppSchema change)
> **E2E Specs**: `specs/internationalization/interpreter-ui-strings-islands.spec.ts` (the built-in lines are specified by the [islands' words](./interpreter-ui-strings-islands.md))
> **Status**: `[~]` Partial — the built-in lines are translated by the stories named below; the rows of this story carry no spec id of their own

---

> The failure lines of the data components, their misconfiguration notices and the empty states of the gallery, timeline and chart are specified by [the filter bar's vocabulary and the data components' error states](./interpreter-ui-strings-islands.md), and the loading names by [interpreter UI strings](./interpreter-ui-strings.md).

## Context

[Interpreter UI strings](./interpreter-ui-strings.md) gives the engine one catalogue for the words it writes on an author's page: `INTERPRETER_UI_STRINGS`, English by default, French built in, and any entry renamed by an author under the `sovrium.` prefix of `languages.translations[<lang>]`. The six data components that draw their own states (`gallery`, `calendar`, `chart`, `kanban`, `kpi` and `timeline`) take their loading, failure and empty lines from it.

- **One mechanism.** The strings are resolved on the server and handed to the island in its props, as the list's loading and failure announcements are. No second catalogue, no AppSchema option.
- **An authored message wins.** Where a component takes an empty-state message (`message`, the chart's `emptyState.title`), that text is shown in every language; the catalogue only replaces the built-in fallback.
- **The error detail stays verbatim.** `{error}` is the message the read returned; only the sentence around it is translated.

---

## US-I18N-BUILT-IN-STATE-MICROCOPY: The data components' own states follow the page language

**As a** developer building an app in more than one language,
**I want to** have the loading, empty and failure lines the gallery, calendar, chart, kanban, KPI and timeline components write themselves read in the page's language,
**so that** a French reader never meets an English skeleton, failure or empty state on a page I built in French.

### Configuration

```yaml
# A bilingual app: at /fr/, every state the gallery draws reads French.
languages:
  default: en
  supported:
    - { code: en, locale: en-US, label: English }
    - { code: fr, locale: fr-FR, label: Français }
  translations:
    fr:
      # An author renames a built-in state line under the engine's prefix.
      sovrium.gallery.empty: Aucun projet pour l'instant.
tables:
  - name: projects
    permissions:
      read: all
    fields:
      - name: title
        type: single-line-text
pages:
  - name: projects
    path: /projects
    components:
      - type: gallery
        dataSource:
          table: projects
```

### Catalogue

The specs assert rendered strings, not key names. French follows the catalogue's voice (sentence case, a typographic ellipsis, a non-breaking space before `:`).

| Key                   | English (default)                             | French                                                       |
| --------------------- | --------------------------------------------- | ------------------------------------------------------------ |
| `gallery.loading`     | Loading gallery...                            | Chargement de la galerie…                                    |
| `calendar.loading`    | Loading calendar...                           | Chargement du calendrier…                                    |
| `chart.loading`       | Loading chart...                              | Chargement du graphique…                                     |
| `kanban.loading`      | Loading kanban board...                       | Chargement du tableau kanban…                                |
| `kpi.loading`         | Loading KPI...                                | Chargement de l'indicateur…                                  |
| `timeline.loading`    | Loading timeline...                           | Chargement de la frise…                                      |
| `gallery.loadFailed`  | Failed to load gallery records: {error}       | Impossible de charger les enregistrements : {error}          |
| `dataState.retryHint` | Refresh the page to try again.                | Actualisez la page pour réessayer.                           |
| `gallery.empty`       | No records yet.                               | Aucun enregistrement pour l'instant.                         |
| `gallery.emptyHint`   | Records added to this table will appear here. | Les enregistrements ajoutés à cette table s'afficheront ici. |
| `timeline.empty`      | No records on the timeline yet.               | Aucun enregistrement sur la frise pour l'instant.            |
| `chart.empty`         | No data to chart yet.                         | Aucune donnée à afficher pour l'instant.                     |

`calendar`, `chart`, `kanban`, `kpi` and `timeline` each take a `loadFailed` entry on the gallery's model, with its own English wording. `dataState.retryHint` is one key on purpose: the six components say the same thing in the same situation, and an author renaming it means it everywhere.

### Acceptance Criteria

| Spec ID   | Criterion                                                                                                                                                                                                                                                                 | Status |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| _planned_ | At a `/fr/` address, the loading skeleton of each of the six components is named in French                                                                                                                                                                                | [ ]    |
| _planned_ | At a `/fr/` address, a component whose read fails says so in French and asks the reader to refresh in French, keeping the returned error message verbatim                                                                                                                 | [ ]    |
| _planned_ | At a `/fr/` address, an empty gallery, timeline or chart with no authored message shows its built-in empty line in French, the gallery's guidance line included — delivered by [the islands sub-story](./interpreter-ui-strings-islands.md), whose criterion 056 specs it | ⏳     |
| _planned_ | An authored empty message (`message`, or the chart's `emptyState.title`) is shown as written at both addresses; the built-in line never replaces it                                                                                                                       | [ ]    |
| _planned_ | An author renames a built-in state line by writing its key under the `sovrium.` prefix, and the page shows the author's words                                                                                                                                             | [ ]    |
| _planned_ | At the default-language address of the same app, every state line reads in the default language                                                                                                                                                                           | [ ]    |

### Implementation References

- **Catalogue**: `src/domain/models/app/languages/interpreter-ui-strings.ts` (`INTERPRETER_UI_STRINGS`), resolved by `resolveInterpreterString` in `src/domain/models/app/languages/translation-resolver.ts`.
- **Same route**: the list's `list.loading` / `list.loadFailed` entries, resolved on the server and handed to the island pre-resolved; no island reads a language on its own.
- **Sites**: the shared `src/presentation/islands/parts/view-states.tsx` (loading, failure, missing and empty states), each view's skeleton (`src/presentation/islands/gallery/gallery-skeleton.tsx`, `src/presentation/islands/calendar/calendar-skeleton.tsx`, `src/presentation/islands/chart/chart-skeleton.tsx`, `src/presentation/islands/kanban/kanban-skeleton.tsx`, `src/presentation/islands/kpi/kpi-skeleton.tsx`, `src/presentation/islands/timeline/timeline-skeleton.tsx`) and the English fallbacks in each island file's `WORDS` constant.

---

## Coverage Summary

| User Story                       | Title                                                    | Spec Count | Status |
| -------------------------------- | -------------------------------------------------------- | ---------- | ------ |
| US-I18N-BUILT-IN-STATE-MICROCOPY | The data components' own states follow the page language | 0          | ⏳     |
| **Total**                        |                                                          | **0**      |        |
