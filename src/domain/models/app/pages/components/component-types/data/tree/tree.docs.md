# Trees

> The `tree` component: the records of one table, nested by a relationship that points back at the same table.

Use when the person asks: "show the folders inside their parent folders", "a chart of accounts as a tree", "show sub-tasks under their task", "click a folder to see its files".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: folders
    fields:
      - { id: 1, name: name, type: single-line-text }
      - {
          id: 2,
          name: parent,
          type: relationship,
          relatedTable: folders,
          relationType: many-to-one,
        }
      - { id: 3, name: file_count, type: integer }
pages:
  - name: folders
    path: /folders
    components:
      - type: tree
        dataSource: { table: folders }
        parentField: parent # a relationship from folders to folders
        labelField: name
        countField: file_count # a figure after each name
        sortBy: { field: name }
        expanded: 2 # roots, children and grandchildren open at first
        onSelect: { type: navigate, path: '/folders/$record.id' }
```

<!-- sovrium:options type:tree -->

## Constraints

- A record with no parent is a root. One level is open at first unless you set `expanded`.
- A search box sits above the tree, and a match keeps its parents in view. `search: false` removes it.
- `onSelect` runs `navigate` to the record's page, or `openSheet` to show it in a drawer on this page.
- With `publishes`, the selected id goes out on a shared-filter channel, so a `table` beside the tree narrows to that branch.
- Refused on save: a parent that would make the record its own ancestor. A batch update whose moves close a loop together is refused whole.
- A record whose parent a view hides is drawn as a root.

## Prove it live

Open `/folders`: the root folders with two levels open under them, each name followed by its file count.
