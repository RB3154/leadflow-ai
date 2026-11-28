# Tests

| File | Purpose | Run |
|---|---|---|
| `scripts/validate-workflows.mjs` | 91 static checks on workflows, compose, `.gitignore`, scoring config | `node tests/scripts/validate-workflows.mjs` |
| `scripts/code-nodes.test.mjs` | 34 unit tests on every Code node (code taken from `workflows/*.json`) | `node --test tests/scripts/*.test.mjs` |
| `scripts/harness.mjs` | sandbox that runs a Code node with mocked n8n globals | used by the tests |
| `scripts/webhook-tests.mjs` | live HTTP tests against the running webhook (`--offline` = no Google needed) | `node tests/scripts/webhook-tests.mjs [--offline]` |
| `scripts/ollama-check.mjs` | real-model checks from inside the n8n container's network | `node tests/scripts/ollama-check.mjs` |
| `test-cases.md` | the 20 required cases with input, expected, actual and status | — |

No `npm install` is needed. Everything uses Node.js built-ins (Node 18+).

Details: [docs/testing.md](../docs/testing.md).
