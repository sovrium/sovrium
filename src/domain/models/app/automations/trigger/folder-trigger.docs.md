# Folder Trigger

> Starts a run when a file has finished arriving in a granted folder of the person's computer.

Use when the person asks: "file each scanned receipt as it lands", "when a statement is downloaded, import it", "every new PDF in Scans goes to the accountant's bucket".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
buckets:
  - { name: receipts }
automations:
  - name: file-receipt
    trigger: { type: folder, folder: scans, fileTypes: [pdf, jpg] } # a folder name, never a path
    actions:
      - name: keepIt
        type: computer
        operator: import
        props:
          folder: scans
          path: '{{trigger.data.file.path}}'
          bucket: receipts
          key: 'scans/{{trigger.data.file.name}}'
```

<!-- sovrium:options FolderTriggerSchema -->

The run reads the file at `{{trigger.data.file}}`: `{ folder, path, name, extension, size, modifiedAt }`. The folder is bound like a step's folder: granted under Folders in the desktop app, or `SOVRIUM_COMPUTER_FOLDER_<NAME>` on a server (**Computer Files**).

Each automation keeps its own record of the files it handled, in the app's database: each file's name in the folder and its version, outside the app's export. Two automations on one folder each run once per file. A file's entry goes once the file has left the folder. A watch's whole record goes at the next start once the config no longer declares it: an automation removed or renamed, or a folder its triggers no longer name. Switched off (`enabled: false`), an automation keeps its record, so switching it back on handles no file twice.

## Constraints

- One run per file that finished arriving: its size and modification time stopped changing for a few seconds. A file copied in bursts starts one run, once whole.
- A file changed after its run starts one more run; the same version never starts a second.
- Only files directly in the folder: no subfolder, no hidden file (`.DS_Store`), no partial download (`.crdownload`, `.part`, `.download`, `.tmp`), no office lock file (`~$`).
- `fileTypes` lists extensions without the dot, matched in any case (`pdf` takes `SCAN.PDF`). Without it, every file runs. Refused: `.pdf` or a value holding `/`; write `pdf`.
- Refused: a template in `folder`. Write the folder's name.
- Files already in the folder when the automation first sees it start nothing. At startup, files that arrived while the app was stopped each start their run; so do files that arrived while the automation was paused, once it is resumed.
- An unbound folder, a folder that is not there now, or the family off leaves the trigger inert with one warning (`folder_not_bound`, `folder_unavailable`, `computer_unavailable`), and the app still starts. A folder granted later is watched without a restart; the files already in it start nothing.
- `computer` or `computer.files` in `SOVRIUM_AUTOMATION_DISABLED_ACTIONS` refuses to start an app holding a folder trigger.
- Whoever fills the folder names its files, so in a place prop a step may read only the arriving file: `{{trigger.data.file.path}}` as the `path` of a `read`, `move`, `copy` or `import` in the trigger's own folder, and `{{trigger.data.file.name}}` as the last segment of a literal `to`, `key` or `export` `path`. Anything else is refused at validation.
- Refused at validation: `replace: true` on a step placing the arriving file. A file named with `..` reaches the run as data, and a path built from it that leaves the folder fails `path_refused`.

## Prove it live

With Scans granted, drop a PDF into it: within seconds the automation's run history shows one run whose trigger data names the file, and the bucket holds `scans/<name>.pdf`.
