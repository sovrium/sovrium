# Writing a page's config

Routes, components, data, forms, tokens, planning, states and copy: the detail behind the entry file's rules.

## Contents

- What a bare agent gets wrong
- Routes and layouts
- Picking components
- Binding data
- Forms
- Design tokens
- Plan before you build
- States and forms
- Copy
- Anti-patterns

## What a bare agent gets wrong

A bare agent builds a Sovrium page the way it would build a React page: it invents a `hero` component that does not exist, writes colours inline, uses the removed `theme` block, binds nothing to data and hard-codes sample rows, leaves every list without an empty state, and ships the same centred-gradient landing page every model produces. In Sovrium a page is configuration: components come from a fixed catalogue, data comes from tables through bindings, and the look comes from the app's `design` block.

## Routes and layouts

- Each entry in `pages` has a `name`, a `path` and `components`. Paths with a `:param` render one record. Manual: `sovrium docs pages/pages-routing`.
- Shared chrome (a sidebar, a header) belongs in a page `layout`, not copied into every page. Manual: `sovrium docs pages/pages-layouts-access`.
- `access` decides who may open a page: `all`, `authenticated`, a role list, or `{ require, redirectTo }`. A visitor who may not see a page gets 404.
- In a multilingual app, every page exists under each language prefix; see `sovrium docs app-schema/languages`.
- A signing flow's page is a page like any other with a `:token` segment in its path (`/sign/:token`), named by the flow's `surface.page`. It opens only through a signing link, without an account; its components read `$signing` (the statement, the signer's name, the fields `surface.fields` lists), and its `signature-pad`, given the signer's `field` and `statement: $signing.statement`, signs as the person the link was sent to. Give it no navigation into the rest of the app: the signer has no account there. Manual: `sovrium docs signatures/signing-flows`.

## Picking components

- The catalogue is fixed and grouped by category; list it with `sovrium docs components` and read the category article, `sovrium docs components/<category>-components` (for example `layout-components`, `content-components`, `navigation-components`, `overlay-components`). Data components have their own section: `sovrium docs data-components`; form controls theirs: `sovrium docs form-controls`.
- There is **no `hero` type**, no `section` type, no `navbar` type. Compose them from `container`, `flex`, `grid`, `text`, `image`, `button` and `card`. An unknown type fails `sovrium validate` with the accepted list.
- Reusable pieces are declared once and referenced; see `sovrium docs components/reusable-components`.
- Every component type and option, generated from the binary: `references/component-catalogue.generated.md`.
- The catalogue follows shadcn/ui's names and anatomy, so reach for the shadcn part by its name before composing one by hand: `aspect-ratio` holds an image, video or map at a fixed shape; `label` names a control; `collapsible` shows or hides one region behind its trigger; `calendar` picks a date, a range or several dates inline; `drawer` slides up from the bottom of the screen while `sheet` slides in from a side; `marker`, `attachment`, `message` and `message-scroller` build a conversation; `questionnaire` asks one question per screen.
- Prefer a component's own slots and options to wrapping it in containers: a `card` has `title`, `description`, an `action` on the title row, a `footer` and a small `size`; an `item` has `media`, `title`, `description`, `actions`, `header` and `footer`; a `field` takes an `orientation`, a `legend` and a list of `errors`; a `combobox` takes `multiple` and draws the choices as `chips`; a `select` groups its options and draws a clear control unless its field is required; a `sidebar` folds (`collapsible`), takes a `header`, a `footer` and a loading skeleton; `dialog` and `sheet` take a `footer`; `breadcrumb` collapses a long trail; a `chart` also draws `radar` and `radial`. Each option is described in the category article, `sovrium docs components/<category>-components`, and `sovrium validate` names the accepted values.

## Binding data

- Lists, tables, cards, boards, calendars and charts read records through a data binding; never paste sample rows into a page. Manual: `sovrium docs pages/pages-data-binding`.
- A record page (`:param` path) binds one record; a collection generates one route per record or per markdown file. Manual: `sovrium docs pages/pages-collections`.
- Operational data that is not a table (the current user, runs, system lists) comes from system sources. Manual: `sovrium docs pages/system-sources`.
- A view that reads across tables (each client with what it still owes, a pipeline per owner) is a read model: declare it under `readModels` and bind it with `dataSource.readModel`, before reaching for a webhook automation that answers rows. A page already bound to such an automation keeps working. Manual: `sovrium docs records/read-models`.
- A bound component refreshes itself: a signed-in reader's page follows its tables, and a write refreshes what it changed. Never add a refresh setting to a page.
- A binding respects the table's permissions: what a visitor sees is what the API would give them. Test each page as the role it is for.

## Forms

- Forms are declared under the top-level `forms` list and placed on pages by name. Manual: `sovrium docs forms/forms-overview`.
- **To add a record from a page, declare the form in `forms` with `submitTo.table` and place it with a `form` component carrying `formRef: <name>`** — on the page, in a dialog, in a tab. The page `form` component never creates a row on its own: it edits the record a page shows (a `crud` update action), posts to an endpoint of yours, or signs someone in or up. Never give it a create action; that mode was removed and is refused. Manual: `sovrium docs data-components/data-components-forms`.
- Who may submit is set on the form: `sovrium docs form-delivery/form-access`. Anti-spam, availability windows and file uploads are in the same section.
- Every field has a visible label, a helpful error message, and a success state that says what happens next.
- A form's `signature` field stores a drawn or typed signature through `bind`: `{ column }` writes it into a `signature` field of the row the form creates, `{ flow, signer }` signs for a signing flow when the form sits on that flow's page. A `signature` field is never filled by a value the page sends, so never map a signature into `submitTo.mapping`. Manual: `sovrium docs forms/form-fields`.

## Design tokens

- Read the app's brief before touching anything (`sovrium design-system <config>`) and use its tokens, voice and principles as they are; never a colour, size or font written inline on one component.
- Adding or changing a token, the palette, dark colours, fonts, the voice, or the style of every instance of a type is the `sovrium-design` skill.
- A design agent's proposal (from the project's `DESIGN.md`) is input, never output: rebuild it as page config from existing components, with the app's tokens, and send any new colour or face to `sovrium-design`.
- A request for a visual world ("a purple gradient like modern SaaS sites", "glassy", "make it look premium") is a question to answer before composing, not a spec to copy. The components are shadcn/ui's and the app's character lives only in its `design` block: if `design` does not already carry the look, name the generic pattern it is (`references/anti-slop.md`), build the page on the app's own tokens, and offer the version that fits them. Adding the look anyway is a `design` change the person confirms, made through `sovrium-design`, never inline on the page.

## Plan before you build

Write a short design plan before adding or changing a component: which mode this is (a new page, a refinement, or a redesign), what the app's `design` block already decides, the structure in greyscale, then type, spacing and layout, and colour last. A plan is cheap to change; a built page is not, and a page built without one drifts toward the generic defaults. The steps and the plan template: `references/design-plan.md`. In design-first mode the same plan is drawn on the canvas boards instead.

## States and forms

A page is not finished when its happy path renders. Every data component needs a first-use empty state, a no-results state, a loading state sized to the wait and an error that says what to do next; every form needs visible labels, errors beside the field that keep the visitor's input, and a success state. Dark mode fails in its own ways and has its own checks. The full checklist: `references/states-and-forms.md`.

## Copy

Words are part of the interface, written in the same pass as the layout and in the app's voice (`design.voice`), not yours. No word that is not doing work, but never cut the sentence that tells the visitor what happens next. One term per concept across the app. Voice, calls to action, labels, messages and the review checklist: `references/copy.md`.

## Anti-patterns

- A `hero`, `section` or `navbar` component type (they do not exist; compose).
- Colours, sizes or fonts written on components instead of in `design`.
- A `theme` block.
- Sample rows typed into a page instead of a data binding.
- A list, table or board with no empty state.
- A page gated by hiding a link instead of by `access`.
- The same shared chrome copied into every page instead of a `layout`.
- Judging a page from the config or from one desktop screenshot.
