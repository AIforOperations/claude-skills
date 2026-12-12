# n8n API rules and known problems

## PUT body

1. Send only `name`, `nodes`, `connections` and `settings`. Fields from GET such as `id`, `active`, `createdAt`, `updatedAt`, `versionId`, `tags`, `shared` and `pinData` make the PUT fail.
2. In `settings`, keep what the user set: `executionOrder`, `timezone`, `executionTimeout`, `errorWorkflow`, `callerPolicy`, `callerIds`, `saveDataErrorExecution`, `saveDataSuccessExecution`, `saveManualExecutions`, `saveExecutionProgress`.
3. Remove keys the public API rejects. Known ones: `binaryMode`, `availableInMCP`, `timeSavedMode`. If a PUT fails with "must NOT have additional properties", remove the key it names and try again.
4. `callerPolicy` accepts `any`, `none`, `workflowsFromAList`, `workflowsFromSameOwner`.

## Safe edits

1. GET the current workflow before every change. An old copy can delete nodes someone added since.
2. Change only the connection entries the task needs. Do not rebuild the whole `connections` object.
3. GET again after the PUT and check the change.

## Activate and deactivate

`POST /workflows/{id}/activate` and `POST /workflows/{id}/deactivate`. There is no `active` field to set in a POST or PUT body.

## Moving a workflow to a project

`PUT /workflows/{id}/transfer` with `{"destinationProjectId": "<id>"}`. The deploy script does this when `N8N_PROJECT_ID` is set.

## Expressions in an HTTP Request JSON body

1. Works: `={{ ({ key: $json.value }) }}`, the object in parentheses, full expression mode.
2. Fails: `={{ JSON.stringify({...}) }}` gives "invalid syntax".
3. Fails: `{{ }}` placed inside a static JSON body is not evaluated.
4. To read another node inside the body, `$item(0).$node["Node Name"].json.field` works where `$('Node Name').first()` can fail.

## Form and checkbox values

Some form tools send a checkbox as the string `"true "` with a trailing space. Use `.toBoolean()` in IF and Switch expressions.

## Retry loop

Do not use Loop Over Items for a conditional retry. On the second pass its loop-back input replaces `$json` with the output of the last node, and the original data is lost. Use this instead:

1. Code node: read the source with `$('Source').all()` and the try count with `$json.index || 0`.
2. Set node on the retry path: add 1 to `index`.
3. IF node: `index >= maxRetries` goes to the exit, otherwise back to the Code node.

## Stored state on n8n Cloud

Do not use `$getWorkflowStaticData` on n8n Cloud. Runs can hang on its write lock. Keep counters and state in a database table, for example `UPDATE run_counter SET count = count + 1 WHERE id = 1 RETURNING count`.
