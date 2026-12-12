---
name: n8n-builder
description: Build, deploy, update, debug and activate n8n workflows through the n8n REST API, using a library of tested node snippets. Use when asked to create or change an n8n workflow, wire nodes, fix a failed execution, or turn an automation idea into a working n8n workflow.
allowed-tools: Bash, Read, Write, Edit, Glob
---

# n8n builder

Build workflow JSON from tested node snippets, deploy it with the API, and verify it.

## Setup (once per machine)

The deploy script and all API calls read these environment variables. Never write a key into this skill or into a workflow file.

| Variable | What it is |
|---|---|
| `N8N_BASE_URL` | `https://<your-instance>/api/v1` |
| `N8N_API_KEY` | n8n Settings > n8n API > Create an API key |
| `N8N_PROJECT_ID` | optional, the project new workflows move to |
| `N8N_WORKFLOW_INDEX` | optional, a markdown file the deploy script appends `| name | id |` rows to |

If `N8N_BASE_URL` or `N8N_API_KEY` is not set, tell the user which one is missing and stop.

## Credentials

Snippets carry the placeholder `YOUR_CREDENTIAL_ID`. Find the real ids:

1. Try `GET /credentials`. Many n8n versions have no list endpoint and return 404 or 405.
2. Then read the `credentials` blocks of an existing workflow that uses the same service (`GET /workflows?limit=50`, then `GET /workflows/{id}`).
3. Else ask the user for the credential name and id (n8n UI > Credentials, the id is in the URL).

Put the matching `id` and `name` into each node's `credentials` block. If a credential the workflow needs does not exist, tell the user to create it in the n8n UI. Do not invent one.

## Build a new workflow

1. Glob `references/nodes/*.json`. If a snippet exists for a node type, copy it and change only name, position and parameters. Build from scratch only when no snippet exists.
2. Write the workflow JSON (structure below) to a temp file.
3. Deploy: `bash scripts/deploy.sh <file>.json`. It creates the workflow, moves it to `N8N_PROJECT_ID` if set, checks that the stored node count matches, and stops with the HTTP error if any step fails.
4. Activate only when the user asks: `POST /workflows/{id}/activate`. Turn off with `POST /workflows/{id}/deactivate`.
5. Save any new node type you built as `references/nodes/<node-name>.json`, with credentials set back to placeholders.

## Change an existing workflow

1. `GET /workflows/{id}`. Never edit from an old copy.
2. Change only the nodes and connection entries the task needs.
3. Build the PUT body from only `name`, `nodes`, `connections` and `settings`. Remove from `settings` the keys the API rejects (see `references/api_rules.md`). Sending the GET body back as it is fails on read-only fields such as `id`, `active` and `createdAt`.
4. `PUT /workflows/{id}`, then `GET` again and confirm the change is there.

## Debug a failed run

`GET /executions/{id}?includeData=true`. Without `includeData=true`, `data.resultData.runData` is empty. Find the first node with an error, fix it with the change steps above, and ask the user to run it again or trigger it yourself if it has a manual or webhook trigger.

## Workflow JSON

```json
{
  "name": "Clear descriptive name",
  "nodes": [],
  "connections": {},
  "settings": { "executionOrder": "v1" }
}
```

Connections use node names, never ids:

```json
"Source Name": { "main": [[{ "node": "Target", "type": "main", "index": 0 }]] }
```

1. One source to many targets: put all targets in the same inner array.
2. IF node: `"main": [[true targets], [false targets]]`.
3. Merge node: first source uses `"index": 0`, second uses `"index": 1`.
4. AI sub-nodes connect from the sub-node to the agent with type `ai_languageModel`, `ai_tool`, `ai_memory` or `ai_outputParser`.

## Rules

1. Prefer the native node for a service over an HTTP Request node. The canvas then shows the service logo.
2. No `active` field in a POST or PUT body. It is read-only; use the activate and deactivate endpoints.
3. Write Code node JavaScript to a `.js` file first and read it into the JSON. Shell and Python quoting can turn `!` into `\!`.
4. Give workflows plain names. No tags like `[DEMO]`.

## References (read when the condition applies)

1. `references/api_rules.md`: before any PUT, when an expression in an HTTP Request body fails, or when you need a retry loop or stored state.
2. `references/node-types.md`: when you build a node that has no snippet, or a parameter in a snippet is unclear.
3. `references/nodes/`: always, before you build any node.

---

Made by AIforOperations (https://aiforoperations.io).
