# Shared Folders

> Let several apps of one repository read one brand kit and one set of shared config files, by listing the folders outside the app it may read.

Use when the person asks: "use the same brand kit in all my apps", "share templates between two apps", "my app cannot read a file outside its folder", "one logo for every app in the repository".

## Operation

No operation ships for this yet: edit the config below.

## Config

List the outside folders an app may read under `sharedFolders`, in its root config:

```yaml
# sovrium-system/apps/crm/app.yaml
name: crm
sharedFolders: [../../brand-kit, ../../shared]
design: { $ref: ../../brand-kit/design.yaml }
components: { $ref: ../../shared/templates.yaml }
```

Every command then reads the app's folder and the listed folders, and nothing else. A `../` or a symbolic link counts where it lands. TypeScript imports follow the same rule.

## Constraints on the list

- Refused: an entry that is absolute, does not exist or is not a folder. Write a path relative to the root config's folder.
- Refused: the app's own folder, a folder inside it, or a folder that contains it (the home folder and the filesystem root included). List the sibling folder itself.
- Refused: a system folder such as `/etc` or `/usr`.
- Refused: an entry inside another one, the same folder twice, or two folders with the same name. Keep one entry per folder, each with its own name.
- Refused: `sharedFolders` reached through a `$ref`. Write the list in the root config file.
- Refused: a folder named like one the app holds under its own `shared/`: the config history keeps a listed folder's files there. Rename one of the two.
- Refused: a `$ref` to any other folder outside the app; the error names the file. List its folder, or move the file into the app.
- Under `SOVRIUM_PROJECT_DIR`, the listed folders count as part of the project.

## Constraints on public files, bundles and backups

- A listed folder's `public/` is served after the app's own public folder, and copied by `sovrium build` and `sovrium bundle` by the same rules: the app's own file wins a path, and two listed folders with a file at the same path are refused, naming both files. `SOVRIUM_PUBLIC_DIR=none` serves and copies none of them.
- A bundle inlines what the listed folders contribute and carries no `sharedFolders`: a host never needs the folders.
- A backup and the config history keep the shared files the app reads under `shared/<folder name>/`. A restore never writes into a shared folder; it names each shared file it left as it is.
- The config MCP reads shared files, marked read-only, and never writes into a listed folder nor changes `sharedFolders`.

## Prove it live

`sovrium validate apps/crm/app.yaml` resolves the `$ref` into the brand kit and prints `Valid configuration: crm`. Remove `../../brand-kit` from the list, keep `../../shared`, and the same run refuses `design.yaml` as outside the app's folder and the folders it lists.
