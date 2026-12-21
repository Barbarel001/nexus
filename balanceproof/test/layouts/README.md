# Scrambled layouts of real statements

`npm test` runs every `*.layout.json` in this folder (and in `private/layouts/`, which git ignores).

A layout file is made by the "Report it" link in the converter or by `node tools/scramble.mjs statement.pdf`.
Names, account numbers and descriptions in it are random, but **amounts and dates are real**. This repository
is public: only put a file here if its owner agreed to publish it. Otherwise use `private/layouts/`.

To say what the right answer is, add to the file:

```json
"expect": { "status": "reconciled", "rows": 52 }
```

Without `expect`, the test checks that the parser still gives the result recorded in the file.
