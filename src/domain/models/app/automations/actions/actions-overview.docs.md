# Automation Actions Overview

> The action model (a type and an operator selecting the operation, and a props object carrying its inputs), plus the base properties every action accepts.

Every action has a **`type`** and an **`operator`** that select the operation, and **`props`** carrying its inputs. Steps run top to bottom unless a branch or loop moves the run.

```yaml
automations:
  - name: enrich-signup
    trigger: { type: auth, events: [signUp] }
    actions:
      - name: fetchUser
        type: http
        operator: get
        props:
          url: 'https://api.example.com/users/{{trigger.data.userId}}'
          connection: example-api
```

| Element    | Selects                                                                  |
| ---------- | ------------------------------------------------------------------------ |
| `type`     | The action **family** (`http`, `record`, `email`), and so the capability |
| `operator` | The **operation** within that family, which decides the shape of `props` |
| `props`    | The operation's inputs; string values interpolate template variables     |

## Base properties

Every action accepts these, whatever its type and operator.

<!-- sovrium:options ActionBaseSchema -->

`name` is required and matches `^[a-zA-Z][a-zA-Z0-9_]*$`: later steps read the output as `{{name.result}}`. `timeout` (1000 to 900000 ms) fences the whole action; a `props.timeout` fences the handler's own call. The smaller wins.

## Conditional execution

There is no per-action `condition`. Use **`filter` / `continue`** to stop or skip on a condition, and **`path` / `branch`** to route into named branches.

## The families

Every family, its operators and the page that documents it. `instance` and `app` are off unless the host enables them.

| Family         | Operators                                                                                                                                                                                     | Documented in                                                                                                           |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `data`         | set, aggregate, sort, limit, deduplicate, merge, split, compare, lookup, parseCsv, splitOut, lineItems, parseXml, buildXml                                                                    | [Data & State Actions](/en/docs/automation-data-actions), [Parsing & Joining Data](/en/docs/automation-data-transforms) |
| `state`        | get, set, increment, delete, list, filterNew                                                                                                                                                  | [Data & State Actions](/en/docs/automation-data-actions)                                                                |
| `filter`       | continue                                                                                                                                                                                      | [Flow Control Actions](/en/docs/automation-flow-control)                                                                |
| `path`         | branch                                                                                                                                                                                        | [Flow Control Actions](/en/docs/automation-flow-control)                                                                |
| `loop`         | each, repeat                                                                                                                                                                                  | [Flow Control Actions](/en/docs/automation-flow-control)                                                                |
| `flow`         | stop, goto, commit                                                                                                                                                                            | [Flow Control Actions](/en/docs/automation-flow-control)                                                                |
| `crypto`       | hash, hmac, sign, verify                                                                                                                                                                      | [Crypto & Digest Actions](/en/docs/automation-crypto-digest)                                                            |
| `digest`       | collect, release                                                                                                                                                                              | [Crypto & Digest Actions](/en/docs/automation-crypto-digest)                                                            |
| `date`         | format, parse, add, subtract, diff, startOf, endOf, now                                                                                                                                       | [Date Actions](/en/docs/automation-date-actions)                                                                        |
| `automation`   | call, return                                                                                                                                                                                  | [Sub-Workflow Actions](/en/docs/automation-subworkflows)                                                                |
| `approval`     | request                                                                                                                                                                                       | [Approval & Delay Actions](/en/docs/automation-approval-delay)                                                          |
| `delay`        | wait, queue, webhook                                                                                                                                                                          | [Approval & Delay Actions](/en/docs/automation-approval-delay)                                                          |
| `code`         | runTypescript                                                                                                                                                                                 | [Code Actions](/en/docs/automation-code-actions)                                                                        |
| `browser`      | run, agent                                                                                                                                                                                    | [Browser Actions](/en/docs/automation-browser-actions), [Browser Agent](/en/docs/automation-browser-agent)              |
| `instance`     | status, usage, start, stop, restart, apply, rollback, remove, health, logs, backup, restore, seed, engineInstall, enginePrune                                                                 | [Instance Actions](/en/docs/automation-instance-actions)                                                                |
| `app`          | seed                                                                                                                                                                                          | [App Actions](/en/docs/automation-app-actions)                                                                          |
| `http`         | request, get, post, put, patch, delete                                                                                                                                                        | [HTTP & Webhook Actions](/en/docs/automation-http-actions)                                                              |
| `webhook`      | send, response                                                                                                                                                                                | [HTTP & Webhook Actions](/en/docs/automation-http-actions)                                                              |
| `connection`   | call                                                                                                                                                                                          | [Connection Operations](/en/docs/automation-connection-operations)                                                      |
| `record`       | create, read, list, update, delete, upsert, batchCreate, batchUpdate, batchDelete, batchUpsert, aggregate                                                                                     | [Record Actions](/en/docs/automation-record-actions)                                                                    |
| `calendar`     | importIcs, exportIcs                                                                                                                                                                          | [Calendar Actions](/en/docs/automation-calendar-actions)                                                                |
| `file`         | upload, download, delete, copy, move, list, getMetadata, signUrl, generateCsv, parseCsv, parseXlsx, extractText, extractAudio, transformImage, compress                                       | [File Actions](/en/docs/automation-file-actions)                                                                        |
| `document`     | generatePdf, generateImage, generateDocx, generateXlsx, convert                                                                                                                               | [Document Actions](/en/docs/automation-document-actions)                                                                |
| `pdf`          | merge, split, pages, watermark, stamp, fillForm, inspect, fromImages                                                                                                                          | [PDF Actions](/en/docs/automation-pdf-actions)                                                                          |
| `email`        | send, suppress, stats                                                                                                                                                                         | [Email & Notification Actions](/en/docs/automation-email-actions)                                                       |
| `analytics`    | track                                                                                                                                                                                         | [Email & Notification Actions](/en/docs/automation-email-actions)                                                       |
| `notification` | create                                                                                                                                                                                        | [Notification Actions](/en/docs/automation-notification-actions)                                                        |
| `comment`      | create, list, update, delete, moderate                                                                                                                                                        | [Comment Actions](/en/docs/automation-comment-actions)                                                                  |
| `link`         | create, update, delete                                                                                                                                                                        | [Link Actions](/en/docs/automation-link-actions)                                                                        |
| `ai`           | generate, classify, extract, transcribe, agent                                                                                                                                                | [AI Actions](/en/docs/automation-ai-actions)                                                                            |
| `auth`         | createUser, assignRole, banUser, unbanUser, addToGroup, removeFromGroup, inviteUser, grantAccess, revokeAccess, listGrantees, registerOAuthClient, rotateOAuthClientSecret, deleteOAuthClient | [Auth Actions](/en/docs/automation-auth-actions)                                                                        |
| `sovrium`      | validateConfig, validateBundle                                                                                                                                                                | [Validation & Schema Generation](/en/docs/cli-validate)                                                                 |
| `ref`          | none: it is the one action with no operator                                                                                                                                                   | [Reusable Actions](/en/docs/reusable-actions)                                                                           |

## A step used twice

Declare a step used by several automations once, in the top-level `actions` array, and call it with a `ref` action. See **Reusable Actions**.
