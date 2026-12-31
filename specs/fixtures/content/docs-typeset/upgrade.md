---
title: Upgrade
description: Move an app to the next release without losing its data.
order: 1
category: Guides
---

# Upgrade

Read the release notes before you replace the binary.

Stop the server, swap the binary, then start it again in the same folder.

## Bump the version

The release you upgrade to is named in `app.yaml`.

Change that one line, and nothing else:

```diff
 name: my-app
-version: 1
+version: 2
```

Restart the server and open the app to check it.
