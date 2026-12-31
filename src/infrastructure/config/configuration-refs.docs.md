# Multi-File Configs with `$ref`

> `$ref` splits a YAML or JSON config across as many files as you like, without changing the resulting object.

Use when the person asks: "where is my clients table written", "split my config into several files".

An object whose only key is `$ref`, pointing at a path, is replaced by that file's contents.

```yaml
name: crm-workspace

auth:
  $ref: ./config/auth.yaml

design:
  $ref: ./config/design.yaml

tables:
  - $ref: ./config/tables/companies.yaml
  - $ref: ./config/tables/contacts.yaml

pages:
  - $ref: ./config/pages/sign-in.yaml

automations:
  - $ref: ./config/automations/welcome.yaml

components:
  - $ref: ./config/components/hero.yaml
```

Each partial holds exactly the object it stands in for:

```yaml
id: 1
name: Companies
fields:
  - { id: 1, name: name, type: single-line-text, required: true }
  - { id: 2, name: website, type: url }
```

## The rules

- A path resolves relative to the file that holds it.
- A YAML file may include a JSON partial, and the reverse.
- A reference replaces a whole object value or a whole array element.
- Every reference is resolved before validation, so rules across files (an automation naming a table elsewhere) are still checked.
- A path contains a `/`, a `\` or a `.`. A bare name (`plan-card`) places the component template of that name instead.
- In a TypeScript config, use ordinary imports; `$ref` means nothing there.

:::details When a reference is refused

- A file that includes itself, directly or through a chain: `Circular $ref detected`.
- A bare name that matches no component template. The error shows the file form to write instead (`./plan-card.yaml`).
- A path outside `SOVRIUM_PROJECT_DIR`, when it is set. It is refused before the file is opened:

```text
$ref resolves outside the project directory: ../../secrets.yaml
The project directory is /srv/my-app, and the whole config graph must stay inside it.
```

A path counts where it really lands: a link inside the project that leads outside it is outside. Leave `SOVRIUM_PROJECT_DIR` unset when you run the binary yourself.

:::

## Folders shared by several apps

A `$ref` may point into a folder outside the app once the app lists it under `sharedFolders`. **Shared Folders** has the rules.

## Errors name their file

`sovrium validate`, `start` and `build` list each problem under the file it is in, by its path from the root config's folder:

```text
Error: Validation failed.

2 problems

app.yaml
  Missing key
    at ["tables"][0]["fields"][0]["name"]

config/pages/sign-in.yaml
  Unknown property 'elemnt' on component type 'text'
    at pages[0].components[0]
    Did you mean 'element'?
    Accepted here: type, children, props, content, interactions, responsive, visibility, i18n, session, element, required
```

The `at` path is a position in the assembled config, so the heading tells you which file to open. A field-type error names its file at the start of the line: `companies.yaml: Unknown field type "web-site" in field "website"`.

## The `config/` layout

Keep one purpose per file. `sovrium init`, templates, edit operations and imports write a YAML app this way:

- A collection, one file per member, `config/<key>/<name>.yaml`: `tables`, `pages`, `forms`, `automations`, `components`, `agents`, `connections`, `signatures`, `buckets`, `actions`, `readModels`, `systemSources`, `decisions` (named by `id`).
- A singleton, one file, `config/<key>.yaml`: `auth`, `design`, `languages`, `analytics`, `consent`, `notifications`, `llms`, `install`, `palette`, `postgres`, `env`, `redirects`, `links`, `assets`, `glossary`.
- In the root file: `name`, `displayName`, `version`, `description`, `badge`, `admin`, `sharedFolders`, and a key set to one word (`analytics: true`).
- A part added gets its file, and a `$ref` line where its key is written.
- A line added to `env`, `redirects`, `links`, `assets` or `glossary` goes where that list is written.
- What is already written never moves, even inside the root file. A renamed part keeps its file.
- A name already used by a file, letter case aside, takes the next: `clients-2.yaml`.
- A removed part takes its file with it, unless another uses it. Going back in the desktop's History puts it back and takes away files operations created since; yours stay.
- A JSON or TypeScript root keeps its parts there. Any layout is accepted.
- Completion inside a partial: **Editor Setup**. Design imports: **Importing Design Tokens**.
