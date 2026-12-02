# Trees

> The `tree` component: the records of one table, nested by a relationship that points back at the same table.

A `tree` nests the records of one table: folders inside folders, accounts under accounts. Each record names its parent through `parentField`, and a record with no parent is a root.

```yaml
- type: tree
  dataSource: { table: folders }
  parentField: parent # a relationship from folders to folders
  labelField: name
  countField: file_count # a figure after each name
  sortBy: { field: name }
  expanded: 2 # roots, children and grandchildren open at first
```

One level is open at first unless you set `expanded`. A search box sits above the tree, and a match keeps its parents in view. `search: false` removes it.

## Selecting a node

`onSelect` runs `navigate` to the record's page, or `openSheet` to show it in a drawer on this page. With `publishes`, the selected id goes out on a shared-filter channel, so a `table` beside the tree narrows to that branch. Reference: shadcn/ui Sidebar.

```yaml
- type: tree
  dataSource: { table: folders }
  parentField: parent
  labelField: name
  onSelect: { type: navigate, path: '/folders/$record.id' }
```

:::details When a parent is refused

- Saving a record refuses a parent that would make it its own ancestor. A batch update whose moves close a loop together is refused whole.
- A record whose parent a view hides is drawn as a root.

:::

<!-- sovrium:options type:tree -->
