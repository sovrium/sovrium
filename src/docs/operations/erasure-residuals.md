# What Erasure Cannot Reach

> The personal data an account's erasure leaves behind, which you act on yourself, and the storage deletes still owed after the database commits.

Use when the person asks: "a deleted user's file is still in the bucket", "the log says deletes are owed", "I retired a storage bucket and deletes are stuck".

## Operation

No operation ships for this yet: run the commands below on the server.

## List owed deletes

```bash
sovrium storage owed                    # deletes still owed on every store
sovrium storage forget-owed <store>     # after deleting a retired store's objects yourself
sovrium storage moved <old store>       # after renaming an endpoint or copying a bucket
```

## Constraints on what erasure cannot reach

- Files that name no uploader: a file stored by an anonymous form, an automation, `sovrium seed`, or before uploaders were recorded survives. Find it by key in the console and delete it. An anonymous form's files are listed under the submission's file field.
- Webhook delivery payloads copy the record and name no person. Set a delivery retention window to bound them.
- Values from outside the app: a webhook body, an anonymous form's answers, or a name typed into a text or JSON field. Erasure cannot match them, in records or in runs.
- Backups: a restored backup brings back files whose delete was still owed. Delete them from the old store yourself, and treat the archive as holding them until it expires.
- Incomplete multipart uploads in an object store: add a bucket lifecycle rule that aborts them.
- An empty file left by a crash on local disk, with no record: delete one the console does not list.
- Files written by hand into the storage directory or bucket under a name Sovrium uses can be deleted as an upload's bytes. Do not write there.

## Constraints on owed storage deletes

- File bytes are deleted after the database commits. A delete the store refuses stays owed and is retried at every erasure sweep, hourly and at each start. The log counts owed deletes without naming files, and no route serves those files.
- A delete is owed on the store that held the file, named in the log as `local:` with the folder's `.sovrium-store` id, or `s3:` with the endpoint host and bucket. Configure that store again and the deletes run.
- The store in use cannot be forgotten.
- Files stored before stores were recorded are owed under `local:unknown-location` or `s3:unknown-location`. Those never run on their own: delete the objects yourself, then `forget-owed` the store.
- Run `moved` only once the files are all there.
- One bucket reached by a virtual-hosted and a path-style address counts as two stores: keep one spelling of the endpoint. Two stores on one host whose endpoints differ only by path count as one: do not move between them while deletes are owed.
- An object-store upload that gave up after two minutes is owed a delete ten minutes later, in case the request still lands. A request held open longer can leave a file with no record.
- Moving or remounting a local upload folder is not a change of store.

## Prove it live

`sovrium storage owed` lists nothing once every owed delete has run.
