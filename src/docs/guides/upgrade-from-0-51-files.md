# Upgrade from 0.51: files, forms and request sizes

> What Sovrium 0.52.0 does with the same config when a file is replaced, when a form is sent with files, and when a request is large.

Use when the person asks: "the old file is still there after I replaced it", "the form refuses the file since the update", "my import answers 413", "our signing program gets a 404".

## Operation

No operation ships for this yet: open the bucket's rule where people must replace each other's files.

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
buckets:
  - name: documents
    permissions: { delete: authenticated } # omitted: the uploader or an admin
```

## Upgrading from 0.51: files of records

- Clearing or replacing a file changes the field, and deletes the old file only when the person may delete it under the bucket's `delete` rule and nothing else names it. Set `delete: authenticated` to let colleagues remove each other's files. In an app without sign-in, set `delete: all`.
- Nothing lists the files kept this way. The uploader or an administrator deletes one through the files API.
- A batch write that gives a column more files than its `maxFiles` answers `400`.
- A file of a received email that a record names stays with the record, past `retentionDays`. When a `single-attachment` field holds that file and no other record names it, purging the record deletes both: `DELETE …?purge=true`.

## Upgrading from 0.51: forms with files

- An answer that names a stored file is refused (`400`) unless the sender may download it from the question's bucket. Let her download from that bucket, or have her send the file.
- A question mapped onto a file column follows that column's types, size, number and bucket.
- A question takes one file, or its `maxFiles`. A file under a name the form does not declare refuses the submission. Correct your own programs that post extra files.
- A refused submission or edit keeps none of its files.

## Upgrading from 0.51: who a bucket answers

- To a person who may not use it, a bucket answers as one that does not exist: `404` signed in, `401` signed out for an upload, a delete or a signing request.
- A file is sent to a chat only by a person who may use the agent there, from a page that shows the chat.
- A signature is accepted only from a page the signer may open; a program that names another page gets `404`.

## Upgrading from 0.51: large requests and refused updates

- A body over `API_BODY_LIMIT_BYTES` (1 MB by default) answers `413` on every address that reads one: form answers, record imports, your own programs. Send it in parts, or raise the variable.
- On addresses that read a sign-in token, a passkey answer or the answer to a connection request, the bound is 64 KB.
- The value of a `json`, `array` or `multi-select` field is held to the same size. A larger one is refused, naming the field.
- A live connection that sends a larger message closes with `1009`.
- An update refused because another record already holds a unique value names the field, as a create does. It never says which record holds it.

## Prove it live

Send each form that takes a file once, and replace a file as a member: the record shows the new one.
