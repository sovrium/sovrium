# Dependency patches

`bun install` applies these through `patchedDependencies` in `package.json`.

| Patch                  | Why it exists                                                                                                                                                                                                                | Remove it when                                              |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `cheerio-select@2.1.0` | `domutils` is overridden to version 4, the first line with its security fixes. Version 4 no longer exports `isTag`, which `cheerio-select` calls; the patch takes it from `domhandler`, already a dependency of the package. | `cheerio-select` publishes a release built for `domutils` 4 |
| `css-select@5.2.2`     | The same call, in the version `cheerio-select` depends on.                                                                                                                                                                   | The same release                                            |

Delete both patches, their two `patchedDependencies` lines and the `domutils` override together.

Both reach the product through `juice`, which inlines the CSS of templated email. Only the
ES module build of each package is patched: it is the one the source and the binary load.

`bun install` stops on a patch that is missing or no longer applies. It says nothing about a patch
whose package moved to another version. `src/infrastructure/email/email-css-inliner-live.test.ts`
fails then: without the first patch the inliner throws, without the second it leaves out the rules
whose selector looks at a parent or a sibling.
