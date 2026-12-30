# Flows

A Flow is project-owned, event-driven work. A published drawing starts from one trigger: an incoming webhook or a
schedule ([Schedules, Run now and Stop run](#schedules-run-now-and-stop-run)); a legacy definition only takes webhooks.
The core runs deterministic filtering and table operations first; an optional fixed action is admitted only for new, matching, nonempty data.

## Operate a Flow

Open **Flows** in the global sidebar beside Tasks and Resources. It lists all projects; the project menu narrows it. **New flow** opens the full-screen editor (blank or from a starter) and the new Flow starts disabled in the chosen project (the active filter prefills it); editing keeps the saved project fixed and the identifier is derived from the name once. See [Panel editor](#panel-editor) for how a drawing becomes the definition. Direct panel links use `#view=flows`, `#view=flows&scope=<project-id>`, `#view=flows&flow=<flow-id>` (its runs) or `#view=flows&flow=<flow-id>&edit=1` (its editor); chat links use `apx:flows`, `apx:flows/<project-id>`, `apx:flows/<project-id>/<flow-id>` or `apx:flows/<project-id>/<flow-id>/edit`. The project's Routines tab has a shortcut to the same global screen, not an embedded second screen. Choose a stable identifier, name, equality predicates, a destination table key and an action:

- **Table only:** persist matching data without calling a model.
- **Agent:** a fixed agent and fixed prompt. Each event gets its own ordinary chat; incoming data is framed as an untrusted external request, never as the owner's instruction.
- **Routine:** a fixed manual-only routine in the same project. Existing scheduler admission and routine history are reused. A busy routine leaves the event pending until a run ends. The event does not change the routine's prompt or introduce a schedule. The run receives the immutable event ID, Flow ID and data/read snapshot inside an explicitly untrusted `flow_event` envelope; it never needs to guess which version of the latest table row woke it.

A global agent or an agent in the Flow's project is allowed. Cross-project bindings are rejected and checked again before admission. Public payloads cannot select an agent, routine, tool, shell command or identity. Changes require the owner, either directly or through an approved `apx_settings` change. Route token rotation and revocation remain owner-only.

The Flow detail shows, read-only, the drawing the chosen run used with what each step did (graph runs: each step's
recorded times, input, output and reason; legacy runs: the checks up to the one that stopped it, the save and the run
it linked), a log built only from recorded times, and a resizable runs rail (50 per page, **Show older runs** pages back). Selecting the save step shows up to 20 table rows,
read-only; manual row writes are CLI/protocol only (`apx flows write`). It is not a complete export or inspection view. The private `flows.rows` and `flows.events` methods page through the complete table/history with a limit up to 100 and a `nextCursor`; see the export procedure below. Retirement is available in the panel (each Flow's menu → Delete, after a confirmation that names what is lost; it turns the Flow off and discards an unpublished draft first), through CLI or approved settings changes. Equality predicates traverse own properties only; prototype-related paths are rejected. Optional `readKeys` in the protocol/CLI definition snapshots up to 16 fixed table keys before writing the matching event to `tableKey`. The agent receives those snapshots together with the event. No payload text is evaluated as code. Editing the Flow or its table does not rewrite an already accepted event's action or snapshots.

## Public entry

The shared [public ingress](PUBLIC_INGRESS.md) registers only enabled Flow paths. Each address has its own key, made in the webhook step's card ([D-182](DECISIONS.md#d-182)): `flows.token {flow}` reads it (null before it has one) and `flows.token_rotate {flow, token?}` (owner-only, idempotency key; refused for a schedule Flow) makes a new one, APX's (`apxp_` and 64 hex) or the owner's own (24–200 of `A-Z a-z 0-9 . _ ~ -`), revoking the old one at once; it works whether the Flow is on or off. Settings → Devices → Endpoints still lists enabled addresses. Configure the public tunnel independently; enabling a Flow does not publish the private panel or RPC.

```
POST /flows/<path>
Authorization: Bearer <route token>
Content-Type: application/json

{"id":"stable-source-event-id","data":{"type":"message","text":"Hello"}}
```

**Original payload** (`native: {}`) opts a webhook into provider input instead of the APX envelope. The trigger carries `method`, `query`, `contentType`, `body` and `encoding` (`json`, `form`, `text`, `base64` or `none`). It preserves JSON arrays, objects and primitives, receiving a query or form key repeated as an array. Opaque non-UTF8 or octet-stream input is base64. The stored event must fit 32 KiB including metadata; standard redaction applies. The original APX mode remains the default. See [native verification](PUBLIC_INGRESS.md#native-webhooks).

`native.reply` selects a fixed response on durable admission (`status`, `format`, `text`) or the output of the step named by `after` (`text` for scalar output or `json`). The latter requires outward approval. A skipped or failed step returns 502. No reply setting means the usual 202. A caller disconnect or the shared 15 second deadline releases the listener, not the accepted run. Only the in-memory connection waits; replies are not sent on recovery. Signed retries deduplicate on exact body bytes; otherwise use the Idempotency-Key header or receive a new event each time. Filter provider event IDs separately for batched or re-encoded deliveries.

In APX mode, a webhook step's `methods` (`["POST"]` when absent, `["GET"]` or both) are the methods its address answers; another gets `405` with `Allow`. A GET carries its event in the query: `id` is the event's id (a new random one when absent, so no dedup), every other parameter is `data` (text; a repeated name a list; `__proto__`-like names refused), the query at most 4 KiB. The key still travels only in the `Authorization` header, never the query. The same applies to the test address with the drawing being tested.

The envelope accepts only `id` and `data`. The source must supply a stable event ID, not a new random identifier on every retry. The Flow comes from the authenticated URL's path, never from event data. A Flow's path is its own ([D-178](DECISIONS.md#d-178)): from its name when made (`leads-from-the-form`, `-2` when taken), chosen in the webhook step's card before the first save, renamed there later (`flows.path_set`; the old address stops at once, its token moves with it). A Flow from before paths has its identifier as its path. Gateway authentication happens before the callback and the callback receives no bearer header.

- `202`: the event/filter result and any table write have committed durably. `state` is `ignored`, `written`, `pending` or `duplicate`. It is an acceptance receipt, not proof that the action completed.
- `400`: malformed/oversized data or an invalid envelope; fix the request before retrying.
- `401`: missing, invalid, rotated or revoked credential.
- `404`: unknown or disabled Flow.
- `413`: envelope exceeds 64 KiB; the JSON event value and combined read snapshot are each limited to 32 KiB.
- `415`: not JSON.
- `429`: gateway rate limit or Flow storage/queue capacity; retry with backoff only if the source can preserve its event ID.

The listener also enforces its shared connection/body/deadline limits. See PUBLIC_INGRESS.md. Turning off public access does not erase queued work. Disable the Flow to stop further admission; an action already admitted is an ordinary run and must be canceled through existing run controls if needed.

## Durability and retries

Event ID deduplication is scoped to the Flow. Event admission, fixed action snapshot, deterministic reads and table write share one SQLite transaction. The existing `threads.send` or `routines.run` handler links the admitted run to the event inside its run-admission transaction. A restart drains pending events, but never readmits one already linked to a run. The worker is awakened by receipt, management changes, startup or a run ending; it makes no periodic model call.

History distinguishes deterministic no-op/write, pending work, failed admission and admission with a run ID/state. Follow the run link for completion or a runtime error. Failed admission errors are generic and do not copy webhook/provider bodies into logs. Retry only a failed event with no admitted run; its original binding is preserved. Restoring a removed binding can make a retry possible. Editing the Flow does not silently redirect old pending events.

This is **not exactly-once delivery to external services**. A run can fail after an external send succeeded, or its provider can time out after accepting an operation. Do not blindly repeat the run or mint a new source ID. Reconcile the destination and use the service's own idempotency mechanism where available. Sending/posting still follows APX's normal permission and confirmation policy.

## Resource bounds and data handling

- Up to 1,000 Flow definitions.
- Up to 10,000 retained events across the install (also 10,000 per Flow); dedup IDs are not silently expired.
- Up to 1,000 table rows per Flow and 10,000 across the install; each value is at most 32 KiB.
- At most 32 pending/unfinished events per Flow and 256 across the install at public admission.
- At most 32 predicates with path depth 16 and 16 deterministic reads.

These are MVP safety limits, not a retention service. At capacity, ingestion refuses new work instead of evicting IDs and risking a duplicate effect. For explicit recovery, disable the Flow, finish/cancel its active runs, stop manual edits, then export and verify the complete table/history before using `apx flows retire <id> confirm-exported` or an approved `apx_settings` retirement with `confirm:true, exported:true`. Without both explicit acknowledgements the private protocol refuses deletion. The export acknowledgement is the caller's assertion; APX cannot verify that an external backup file exists or is readable. Retirement permanently removes its table and events (including pending work), revokes its credential and reserves its old identifier; the retired Flow cannot be re-enabled. A new Flow may reuse its custom address, but requires its own credential. Existing run chats remain under their ordinary history policy. A new Flow needs a new identifier and credential. Retired identifiers are capped at 10,000. If credential cleanup fails after the data is retired, the route remains absent and the identifier reserved; retry retirement to finish deleting the residual credential. Retirement atomically removes the active credential reference and journals its secret reference with the data deletion, including when the address differs from the identifier. Failed cleanup is retried on retirement, core startup or token rotation. It deletes the original secret reference, never a replacement credential at a reused address. If the journal cannot be saved, retirement rolls back and the disabled Flow's data remains. This is deliberate rotation, not automatic replay of the old source backlog.

**Español:** Al retirar un Flow se quita la referencia activa y se guarda la referencia del secreto pendiente en la misma transacción que borra los datos, aunque su dirección no coincida con el identificador. Si falla el borrado del secreto, la ruta retirada sigue ausente. Reintentá el retiro; el inicio del core o una rotación también reintentan esa limpieza. Se elimina el secreto original, no una credencial nueva que use la misma dirección. Si no se puede guardar el registro de limpieza, se conserva el Flow desactivado con sus datos.

Credential-named fields (including nested credential objects) and recognizable token shapes are redacted before filtering, table/event persistence or model input. This uses the shared log credential matcher, including APX tokens. Credentials in definitions or event IDs are rejected; use secret references for owner configuration. These rules cannot recognize arbitrary secrets or personally identifying prose without a known field/shape: send only necessary data and do not place credentials in otherwise ordinary fields. Table values and pending snapshots are local durable data. Transport bearer tokens live in the secret store, never in the event envelope.

Empty objects, non-object values, nonmatching events and duplicates do not invoke an action. Idle Flows make no model calls. HTTP requests and deterministic processing still have infrastructure costs. A matching action may use models and tools according to the selected agent/routine's limits.

## Protocol, CLI and tools

`flows.list` also returns `drafts`: for each Flow whose saved draft is not what runs, its version and step kinds; the
list shows those, marked **Draft**, and a Flow's page draws the draft (with **What runs** to switch when a drawing runs)
instead of the table-only definition a new drawing belongs to ([D-177](DECISIONS.md#d-177)).

All management operations use the private protocol registry: `flows.list`, `flows.set`, `flows.rows`, `flows.write`, `flows.events`, `flows.retry`, `flows.retire`, `flows.try`, and for drawings `flows.graph_get`, `flows.draft_save`, `flows.draft_discard`, `flows.validate`, `flows.outward`, `flows.publish`, `flows.run_get`, `flows.next_runs`, `flows.run_now`, `flows.cancel_run`, `flows.try_graph`, `flows.test_start`, `flows.test_stop`, `flows.path_check`, `flows.path_set`, `flows.token`, `flows.token_rotate`, and `flows.create` for a new
drawn Flow. External `chat` tokens cannot call them; see [Agents drawing Flows](#agents-drawing-flows) for the ones an
agent's tool reaches.

`flows.events` rows carry `run_started_at`, `run_ended_at` and `run_tokens` (fresh tokens, counted as in run usage:
input less cached plus output) from the linked run, `null` until the run has them. They also say which executor
admitted the event (`executor`: `legacy` or `graph`), the graph `revision` it runs, whether that is still what runs
(`current`; a legacy event of a published Flow is `false`), `stopped_at` (legacy: index of the first check the data
did not pass) and, for graph runs, `stopped_by` (the check that said no when no step doing work ran) and `ended_at`.
Graph run states are `pending`, `succeeded`, `failed`, `uncertain`, `cancelled` or `ignored`. Rows also carry `source`
(`webhook`, `schedule`, `owner`, or `agent`: one used it as a tool for someone it serves, [D-336](DECISIONS.md#d-336)), `scheduled_at` (a schedule's due time) and `cancelled_by_owner`.
`flows.list` adds `schedules` (each schedule Flow's cron, `next_at`, null while off, and `skipped`/`skipped_at`: times
skipped since it was turned on because its last run was still going) and `time_zone`. `flows.list` adds
`published`: each published Flow's revision and step kinds in run order. `flows.try {predicates, data}` is a
dry run with the admission rule (a nonempty object that matches every predicate); it reads no table, saves no event,
admits no run and calls no model. Sample data is limited to 32 KiB.

```bash
apx flows list --project p_example
apx flows set '{"id":"inbox","projectId":"p_example","name":"Inbox","enabled":false,"predicates":[{"path":["type"],"equals":"message"}],"tableKey":"latest","readKeys":["config"],"action":{"kind":"none"}}'
apx flows rows inbox
apx flows write inbox config '{"language":"en"}'
apx flows events inbox
apx flows retry inbox source-event-1
apx flows run inbox '{"type":"message"}'   # Run now (owner only; refused inside an agent's command)
apx flows stop inbox owner:<uuid>          # Stop run
# Disable the Flow, finish/cancel active runs and stop manual edits before export.
apx flows export inbox --project p_example > inbox-backup.json
# Verify the saved definition, row count, event count and file readability before deletion.
apx flows retire inbox confirm-exported
```

### Complete reads and export

`flows.rows {flow, limit, cursor?}` sorts keys ascending; its `nextCursor` is the last returned key when more rows
exist. `flows.events {flow, limit, cursor?}` sorts by creation time and event ID descending; its cursor is an object
`{createdAt, eventId}`. Pass `nextCursor` unchanged into the next request and continue until it is `null`, not merely
until a page has fewer than 100 items. Cursors are scoped by the `flow` on each request and never grant access.

The CLI `export` command follows every page and prints one JSON object containing the definition, all table rows,
all event-history metadata, the graph document (`flows.graph_get`) and each graph run step by step (`flows.run_get`;
step values over 4,000 characters are cut and marked `truncated`). It requires the selected Flow to be disabled in the selected project. Exports are
read-only, not cross-request database snapshots: finish/cancel active runs and stop manual edits for a stable backup.
Run chats and private pending-action payload snapshots are not exported or restored by this command. Retirement
still discards pending work; reconcile any work you need before acknowledging deletion. The export is not an import
or a replay mechanism, and does not remove the retained-event cap. To inspect pages manually, the optional CLI cursor
argument is JSON (a quoted string for rows, an object for events).

**Español:** El panel muestra 50 rondas por página y hasta 20 filas de la tabla, solo para leer. Para recuperar todos los datos, desactivá el Flow,
terminá o cancelá sus runs activos y detené las ediciones manuales. `apx flows export <id> --project <proyecto>`
recorre todas las páginas y emite definición, tabla e historial de eventos en JSON. Verificá el archivo y los conteos
antes de usar `retire <id> confirm-exported`; el protocolo exige `confirm:true, exported:true`, pero esa declaración
no prueba que exista un respaldo externo válido. Los cursores se devuelven en `nextCursor`; continuá hasta `null`.
No hay snapshot entre solicitudes, importación ni replay: no se exportan los chats ni los payloads privados de acciones
pendientes, que se descartan al retirar el Flow. El límite de eventos retenidos sigue vigente.

The super-agent reaches the same operations through its `apx_flow` tool (areas `flows` and `tables`), and draws
drafts there too ([Agents drawing Flows](#agents-drawing-flows), [D-181](DECISIONS.md#d-181)). No custom script
language, polling model, public RPC proxy or duplicate scheduler is introduced.

## Drawn graphs (graph executor)

See [D-167](DECISIONS.md#d-167) for what the executor keeps and what the design left out.

**Documents and revisions.** `flows.draft_discard` and `flows.publish` are owner-only; `flows.graph_get`,
`flows.draft_save` and `flows.validate` also answer an agent's tool for its project's Flows
([Agents drawing Flows](#agents-drawing-flows)). Graphs use `schemaVersion: 2`, at most 32 typed nodes (webhook, schedule, condition,
table_read, table_write, llm, agent, routine, notify, http, vars, js, sql, cmd), 64 edges, four llm nodes, eight
notify + http nodes, eight js + sql + cmd nodes and 128 KiB. Edges out of a condition carry `when`: one of its ways out
(see [Checks with cases…](#checks-with-cases-variables-code-sql-and-commands)). Bindings are `literal`, `event` (a path in the payload) or `node` (a path in an earlier
step's output); no code or expression is evaluated, and `__proto__`/`constructor`/`prototype` are refused. Drafts
(`FlowDraftGraph`) may keep a step's settings empty; what is published, run, tried or listed outward is `FlowGraph`,
complete ([D-177](DECISIONS.md#d-177)). `flowStepGap` (`packages/protocol/src/flow-complete.ts`) names the first setting a
step still needs; `flows.validate` and publishing report it as `step_incomplete` before any other check. Draft saves
use `expectedVersion` CAS; saving a drawing equal to the publication keeps no draft. `flows.validate` and publication
check the DAG, reachability from the webhook, ancestor bindings, ordered writes to one key, branches only out of
checks, agents and manual routines of the Flow's project, and llm models: one exact `provider/model` (no effort
suffix) of an active provider with its key or sign-in; CLI and ACP engines are refused.

`flows.publish {flow, expectedDraftVersion, expectedPublishedRevision}` validates the draft inside its transaction,
inserts the next revision (rows are never updated; old ones are pruned only when no event or step references them) and
consumes the draft. Publishing does not enable the Flow, rotate credentials, touch rows or wake events. A published
Flow admits new events for its graph; its legacy definition stays as history and `flows.set` changes only its `name`
and `enabled` (turning it on re-checks the published drawing's bindings). There is no return to legacy: retire and
recreate. Legacy pending and failed events keep `executor='legacy'` and drain on the legacy worker, including retry.

**Admission.** The public route authenticates, then `receive` decides in one transaction with the `(flow,event)`
dedup: it pins the revision published now, the payload (redacted, at most 32 KiB after redaction and 32 levels deep,
else `400`), an absolute deadline 10 minutes later and one pending row per step. Empty or non-object data is recorded
`ignored` with no steps. Agent and routine bindings and models are checked again at admission (a broken drawing
refuses events).

**Execution.** One run per Flow at a time, oldest admission first; four Flows advance at once. Steps are chosen by
ordinal id among the ready ones (AND joins: a step waits for every parent; a failed, blocked, uncertain or cancelled
parent blocks it, a skipped parent or the other branch of a check skips it). Database steps (webhook, condition,
table_read, table_write) commit claim, effect and output in one transaction. An llm step claims `reserved`, commits
`dispatched` synchronously right before the single gateway call (`once`: one model, one attempt, no fallback, no token
renewal; no tools; system = the step's prompt, user = `Untrusted input JSON:` + its input) and stores `{text}` only for
a complete answer before the deadline. After sending, a provider refusal fails the step; a timeout, cut connection,
overload or restart leaves it `uncertain`, never re-sent. Agent and routine steps go through `threads.create`,
`threads.send` and `routines.run` with an internal `flowEvent.graph` context (never from a transport); the run is
linked to the step in the transaction that admits it, and the step's output is that run's own final answer. A failed,
canceled, cut or silent run fails the step. The routine admission reuses the legacy one (owner actor inside the core
only, binding re-checked against the pinned revision) and keeps the routine's usual delivery.

**Deadlines and restarts.** Each llm step stops at its `timeoutMs` (≤ 120 s) or the run's deadline. At the deadline,
pending steps are cancelled, a sent model call stays uncertain, waiting runs are asked to stop (repeated on every wake
until they end) and late answers are ignored. Disabling a Flow stops new steps; the deadline keeps running. On start
a `dispatched` step without output becomes `uncertain`; a `reserved` one, or a run step that admitted no run, goes back
to pending. Clock and timers are injected (`runTimers`).

**Records.** Each step keeps `started_at`, `ended_at`, its input and output (redacted, ≤ 32 KiB), a reason code
(`missing_value`, `table_full`, `model_unavailable`, `model_refused`, `model_cut`, `model_uncertain`, `not_started`,
`run_failed`, `run_canceled`, `run_silent`, `deadline`, `value_too_large`) and its run/thread. `flows.run_get {flow,
event}` returns the run's revision graph, whether it is current, its state and times, and each step with input and
output cut to 4,000 characters for display. Logs carry no payload or provider text.

**Retirement.** A Flow retires once disabled, with no run going, no linked run still active and no unpublished draft
(publish or discard it first), after the owner's `confirm-exported`.

**Español:** Un dibujo publicado corre tal cual. Publicar (`flows.publish`, con CAS sobre la versión del borrador y la
revisión publicada) crea una revisión inmutable y consume el borrador; no enciende el Flow ni toca eventos. Cada evento
queda fijado a la revisión con la que entró; los eventos legacy pendientes o fallidos siguen en el ejecutor legacy. Las
condiciones tienen caminos **Sí** y **No**; los pasos reciben lo que llegó o el resultado de un paso anterior. Un paso de
modelo se manda una sola vez, sin herramientas ni reintentos: si después de mandarlo no llega respuesta (tiempo,
corte, reinicio) queda **para revisar** y nunca se reenvía. Cada ronda tiene 10 minutos desde que llega; al vencer se
cancelan los pasos pendientes y se piden detener los trabajos en curso. Un Flow corre un evento por vez, en orden.
`flows.run_get` muestra cada paso con sus tiempos, entrada y salida acotadas y el motivo si no terminó bien. Para
retirar un Flow publicado: apagalo, esperá que terminen sus rondas, publicá o descartá cambios sin publicar y
confirmá la exportación.

## Notify and outgoing HTTP steps

See [D-169](DECISIONS.md#d-169). Both act outside APX, so each goes out at most once and its destination is a fixed
field of the published revision.

**Templates.** `notify.text`, `http.headers[].value` and `http.body` are text with placeholders: `$trigger[.path]` (the
pinned payload), `$steps.<node>[.path]` (an earlier step's output, an ancestor as for bindings) and `$$` for `$`. Each
placeholder parses to an ordinary `event` / `node` binding (at most 32 per template, `__proto__`/`constructor`/
`prototype` refused, `template_invalid` otherwise); a string is inserted as is, anything else as JSON. Nothing is
evaluated. An HTTP body that parses as JSON is filled structurally: a string that is exactly one placeholder takes the
bound value's JSON type, other strings are interpolated, keys stay the owner's (a payload can't add keys or break the
JSON).

**notify** `{channel, to: {kind:"contact", person} | {kind:"room", room}, text, onlyIfContent}`. `channel` is a channel
config id; the person must have an address on it (the owner is a person too), the room must be listed on it; otherwise
`destination_unavailable` at validation, admission and run time. The payload only fills `text` (capped at 4,000
characters). `onlyIfContent`: every placeholder empty (absent, null, blank, `[]`, `{}`) → the step is `skipped`
(`nothing_to_tell`) and its descendants skip; off, an absent field fails `missing_value`. Sending: claim `reserved`, then
one transaction checks the Flow's hourly limit (20 rows in `flow_sends` in the last hour, else `rate_limited`, nothing
sent), records the send and commits `dispatched`; then the channel's outbox takes it (`messageContact` with an exact
channel id, or `postToRoom` by ids, never by name) and the step waits up to 60 s (none when the channel isn't running):
`sent` → succeeded with `{channel, to, owner?, text, delivery}`; refused → `send_failed`; an item no channel has taken
yet is withdrawn (`channel_unavailable`, it never goes out later), also on Stop run and at the deadline; one being sent
or uncertain → `uncertain` (`send_uncertain`). A restart after `dispatched` leaves it uncertain and the outbox may still
deliver it once; it is never sent again by the step. In a contact's chat the message is the owner's words, and that
chat's agent reads it as a user-role note ("Your owner's flow … sent this"), never as its own. Bound values lose link
and mention form (`](` → `] (`, `@` + zero-width space), so a payload can't hide a link or ping someone in the owner's
name; the owner's own text keeps Markdown and mentions. Room posts follow the room's mention rules (no `@everyone`).

**http** `{method: GET|POST|PUT, url, headers ≤ 16, body, timeoutMs 1–30 s}`. The URL is fixed: http(s) only, no
credentials, no `secret://`, no placeholders; a literal private address or a name without a dot is refused
(`url_private`, `url_invalid`, `url_secret`). Headers: token names, no hop-by-hop/`host`/`content-length`/`proxy-*`
(`header_refused`), one line each. Secrets only as `secret://name` in a header's own text (`url_secret`, `body_secret`,
`credential_literal` for a credential-named header without one or a key-shaped literal, `secret_missing` when it does
not resolve for the Flow's project). At run time references are resolved with `resolveIn(ref, project)` inside the
step, only in literal text (a payload that contains `secret://x` is sent as those words); a rendered header with
CR/LF/NUL fails `value_invalid`. The request (`flow-http.ts`): the name is resolved once (5 s), every address must pass
the egress policy (`vmAddressAllowed`: public Internet only; no loopback, private, CGNAT, link-local/metadata, ULA,
mapped, documentation ranges or this host's interfaces, else `destination_refused`), the socket connects to the checked
address through a pinned `lookup` (TLS still verifies the name) and its remote address is checked again before any
byte is written. No redirects are followed (3xx and `location` are the output), no environment proxy, `agent: false`.
A non-GET first counts against the Flow's hourly limit (60, `rate_limited`, nothing sent) and commits `dispatched` on
connect, before writing; after that, no answer is `uncertain`
(`request_uncertain`), before it `request_failed`. A GET never commits `dispatched` (a restart runs it again) and tries
once more after a network error with no answer. Any HTTP answer succeeds, so a check can branch on it: output
`{status, ok, bytes, truncated, content_type?, location?, json? | body? | binary}` — at most 256 KiB read, JSON kept
when it fits 24 KiB, else up to 16 KiB of text; binary (by type, NUL or invalid UTF-8) only said. Resolved secret values
are cut from the answer as sent, URL-encoded and JSON-escaped, in the text and in every string of parsed JSON
(`[secret]`), and the shared redactor runs on every stored value; the recorded input shows
`secret://name`. Logs carry no URL, payload or answer. `APX_FLOW_HTTP_ALLOW` (exact loopback `host:port`, comma-separated,
config-injected) lets a test core reach its own fake service; a real core leaves it empty.

**Consent.** `flows.outward {flow, graph}` lists what a drawing does outside: `sends` (channel label and kind, `to`:
a name or `you`), `calls` (method, host) and `keys` (`send:<channel>:contact:<person>` / `send:<channel>:room:<room>` /
`call:<method>:<url>`, `secret:<name>:<url>` for each secret a call sends). `flows.publish` refuses a draft with notify or http steps (`outward_unconfirmed`) unless its
`outward` equals those keys. The panel asks the owner (**Let this flow act for you?**) when a key is not in the
published revision's list, and publishes with the keys they allowed; Not now keeps the previous revision.

A body whose `Content-Type` says JSON must be valid JSON (`body_not_json`), so values are never pasted into JSON text.

**Known limit.** `apx flows run|stop` refuse when `APX_AGENT` is set, a courtesy check: the core can't tell an agent's
own loopback call from the owner's, as for every owner method; what stops an agent's shell from calling APX's API is
D-106's "APX's own API always asks".

**Schedules that outrun their interval.** A beat that finds a time due while the Flow still has a pending run skips it:
`since` moves on, `flow_schedules.skipped` counts it and `skipped_at` keeps when, logged without payload. Nothing queues
behind a slow run; Run now still queues (FIFO), since the owner asked for it.

**Español:** Avisar manda como vos a una persona o sala fija del dibujo publicado; lo que llega solo llena el texto
(`$trigger.campo`, `$steps.paso.campo`). Un webhook saliente llama a una URL fija; las claves van como
`secret://nombre` en headers. Publicar un dibujo con estos pasos exige mostrar al dueño a dónde manda y qué llama
(`flows.outward`), y `flows.publish` lo verifica. Cada envío y cada pedido que cambia algo sale una vez: si después de
mandarlo no hay respuesta, queda **Para revisar**. Nada a esta computadora ni a redes privadas, ni siquiera por un
nombre que apunte ahí, y sin seguir redirecciones. Un horario cuya ronda anterior sigue corriendo se salta, no se encola.

## Schedules, Run now and Stop run

See [D-168](DECISIONS.md#d-168).

**Schedule trigger.** `{kind: "schedule", cron}`: five fields (minute hour day month weekday, with `*`, lists, ranges
and steps, as routines), evaluated in the owner's time zone (`owner_profile.timezone`, else the machine's). `cron` may
hold up to seven such crons joined by `;` (at most 400 characters), so days can have different times
([D-182](DECISIONS.md#d-182)): the next time is the earliest any of them allows (`parseCrons`/`nextCrons`,
`domain/schedule.ts`). The panel's presets are crons: `*/5 * * * *`, `0 * * * *`, `30 8 * * 1-5`, `0 3 * * *`; its
**Fixed times** and **Every…** modes write the cron (`apps/web/src/flows/schedule-form.ts`) and read it back, and a cron
they can't read stays in **Cron** mode. Validation refuses a second trigger, a cron it can't parse (`schedule_invalid`)
and crons that together fire twice within five minutes (`schedule_too_often`).
`flows.next_runs {cron}` returns the next three times and the zone for the editor.

**Ticks.** The routine scheduler's beat (every 15 s, `officeScheduler` → `flows.tick`) is the only clock; no Flow has a
timer of its own. Each schedule Flow keeps `since` in `flow_schedules`. On a beat, an enabled published schedule Flow
with no row starts counting (nothing owed); one whose next time after `since` has passed admits a single event
`schedule:<due ISO>` with payload `{scheduled_at}` through `receive` (the same transaction and `(flow,event)` dedup as a
POST, pinned to the published revision) and moves `since` to the beat. Times missed while the core was off therefore
run once on start; the event records `scheduled_at` and the panel says it started late. A failed admission (capacity,
broken binding) spends the time too and is logged without payload. Turning a Flow off deletes its row.

**One way in.** Admission compares the source with the pinned revision's trigger: `webhook` needs a webhook trigger
(and a nonempty object, as before), `schedule` a schedule trigger; a schedule Flow has no public route and is left out
of the endpoint list. A legacy definition admits only webhooks.

**Run now.** `flows.run_now {flow, data?}` (owner-only, idempotency key required) needs a published, enabled Flow. The
event is `owner:<uuid>`, `source: "owner"`, admitted by the same path: a schedule Flow gets `{}` whatever was sent, a
webhook Flow gets `data`, redacted and bounded like any payload (an empty body is `ignored`). The panel prefills it with
the trigger step's recorded output of the last run that kept one.

**Stop run.** `flows.cancel_run {flow, event}` (owner-only) ends a pending graph run in one transaction: pending,
starting and waiting steps become `cancelled` (`owner_cancelled`), a model step already `dispatched` becomes
`uncertain` (`cancelled_after_send`, never re-sent); the run ends `uncertain` if any step is, else `cancelled`. The
executor then aborts its model call in flight and asks runs its steps started to stop (as at a deadline). An ended run
returns `{cancelled: false}`. A notify or non-GET HTTP step already `dispatched` is left `uncertain` the same way. The
CLI calls both (`apx flows run|stop`, refused inside an agent's command); they stay out of the super-agent's
`apx_flow` reach, since a run can now send as the owner.

**Simulate** (formerly *Try a run*). `flows.try_graph {graph, data}` walks the run's own planner over sample data (≤ 32 KiB): triggers and
checks are evaluated, a branch not taken is skipped, a step that does work is `would_run`, a step whose binding needs an
earlier step's answer is `unknown`, one whose event field is absent is `missing`. It reads no table, writes nothing,
calls no model and starts no run. `flows.validate` takes `project` instead of `flow` to check a drawing not saved yet.

**Test with a real event.** See [D-178](DECISIONS.md#d-178). `flows.test_start {flow, expectedDraftVersion,
outward}` (owner-only, idempotency key) tests the saved drawing, the draft or else what runs, whether the Flow is on or
off: it is checked like publishing (`step_incomplete` first) and needs the same `outward` keys, since a test sends,
calls, runs and writes for real. The drawing is pinned as a revision marked `test` (reused when the same drawing is
tested again). A webhook Flow then waits five minutes for one POST to `/flows/test/<path>` (same envelope, limits and,
once the address has one, token as `/flows/<path>`; not waiting, every test address answers the same 404 and nothing
runs); a schedule Flow runs once now (`source: "owner"`). `flows.test_stop` stops waiting. The run is `test:<uuid>`,
`test: true` in `flows.events` and `flows.run_get`, with the same deadline and terminal states as any run; it does not
count as the Flow's last run in the list and never makes a schedule skip. `flows.run_get` also returns `arrived`: a POST's
shown headers (a test's `content-type`, `content-length`, `user-agent`, `idempotency-key`; production's
`content-type` and `idempotency-key`) and its stored data. `flows.set` refuses changing a saved Flow's `path`: only
`flows.path_set` renames. Live: `flow.test`
(listening, stopped, expired, received, refused) and `flow.run` (ids and step states on every checkpoint); the panel
reads the values with `flows.run_get`.

**Español:** Un Flow publicado arranca por webhook o por horario (cron de cinco campos en la zona horaria del dueño;
hasta siete separados por `;` cuando los días tienen horas distintas). El webhook acepta POST, GET o los dos, y su clave
se crea, se ve, se reemplaza o se elige en la tarjeta del paso.
El único reloj es el pulso del scheduler de rutinas: cada horario vencido entra una sola vez, por la misma admisión que
un POST, con id `schedule:<hora>`; si el core estuvo apagado corre una vez al arrancar, no una por cada hora perdida, y
la ronda dice que arrancó tarde. Apagado no corre ni acumula. Un Flow con horario no tiene dirección pública y uno con
webhook nunca corre por horario. **Correr ahora** (`flows.run_now`) usa la misma admisión, marcada como del dueño: evento
vacío para horario, el cuerpo de ejemplo (dato no confiable) para webhook. **Detener ronda** (`flows.cancel_run`) cancela
los pasos pendientes y deja **para revisar** un paso de modelo ya mandado, sin reenviarlo. **Simular**
(`flows.try_graph`) sigue los caminos sin efectos. **Escuchar un evento de prueba** (`flows.test_start`) corre de verdad
el dibujo guardado con un evento real que llega a `/flows/test/<path>` (cinco minutos, uno solo), aunque el Flow esté
apagado; antes pide el mismo permiso que publicar. Con horario, **Probar ahora** corre una vez ya. La ronda queda marcada
como **Prueba**.

## Panel editor

The editor draws the graph schema above. **Save draft** stores the drawing as it is, unfinished steps included, with
`flows.draft_save` (`flows.create` for a new Flow, which needs a name and a project) and never publishes, also when the
Flow is on ("Draft saved. What runs doesn't change."); over an agent's draft it passes `unreviewed: true`. The leave
prompt offers it too. **Save** first asks for every step to be finished (`stepGap` in `apps/web/src/flows/complete.ts`:
the core's `flowStepGap`, plus a table for a read or save other than an old definition's own), then stores the drawing
as a draft (`flows.draft_save`); for a Flow that
still runs its legacy definition, a drawing with the legacy shape (`shapeOfGraph` in `packages/protocol/src/flow-shape.ts`:
one path, checks, at most one read, one save, then at most one agent or routine) is also saved as that definition with
`flows.set`, as before. When the Flow is on, saving also publishes the drawing; when it is off, turning it on (list or
detail switch) publishes the last saved drawing first. The core's validation runs as the drawing changes and the side
panel says *Runs as drawn* or why it can't run, in the owner's words. A brand-new Flow whose first drawing is not the
legacy shape gets a disabled table-only definition so the drawing has a Flow to belong to. Checks have **Yes** and
**No** outlets; the chip next to each connection in **Goes on to** switches its branch. **Simulate**
(`flows.try_graph`) follows any drawing. **Listen for a test event** (**Test now** for a schedule) saves unsaved edits
as a draft, names a step still to finish, asks **Let this flow act for you?** when the drawing does something new, and
shows the test address with a countdown and **Stop**; while it tests the canvas is read-only (a step's card shows its
input and output) and the log at the bottom (`RunLog.tsx`, foldable, resizable, a sheet on a phone) says what arrived
and each step as it starts and ends. **Back to editing** closes it. The webhook step's card shows the address on the
public host from the start, production or test (one copy), with its path written in place to rename it, the methods it
accepts and its key; **Starts with** switches a trigger between webhook and schedule in place (`switchTrigger`,
`packages/protocol/src/flow-edit.ts`: same id, so its connections stay). Save draft names what is left before the drawing
can run. A new Flow's drawing is validated against its chosen project before the first
save. The detail draws the revision a run used (legacy runs of a published Flow draw the old
definition) and says **Previous version** when it is not the current one. Notify picks its channel and person or room
from the owner's own lists. Every template field (message, headers, body, SQL values, command variables and input) is a
`TemplateField` (`packages/ui`): `{{`, `$`, `secret://` or its button offer the values `apps/web/src/flows/values.ts`
lists for that field, and placeholders read as badges. Secrets are offered only where the core resolves them
(`SECRET_FIELDS`: headers and command variables). What a step receives (the `input` binding of JavaScript, AI model,
direct model and routine steps, `InputPicker.tsx`) is the same `{}` field kept as a binding (`bindingOfTemplate`):
empty is everything that arrived, one placeholder its value, other text a literal; it offers no `$apx.*`, which a
binding can't hold. Instructions, code, SQL, commands and the outgoing URL stay plain text by design: values reach them
as data, parameters or variables, never inside their text. The top bar keeps the name at the left (past the window-controls
inset) and **Exit** at the right, through the same unsaved-changes guard. The project drives the side panel: the AI
step's crew is an `AgentGrid` of the project's agents plus the super-agent, the read and save steps list
`tables.list`, and steps that need a project say so until one is chosen. A variable's value and every key take a
`TemplateField`; the secrets group offers **Save a secret** (Resources' `VariableDialog`). A check's cases and a
variables step's values are a flat list (`.fe-item`), never cards inside the panel. A case (`CaseFields.tsx`) is its
name, then **Compare** or **Formula** tabs, then the inputs in place: each comparison a field (`{}` picker), a
comparison chosen from the type's list (text, number, yes or no) and a value (`{}` picker, hidden for empty), joined by
**All**/**Any** once there are two.

## Version history

See [D-179](DECISIONS.md#d-179). Every save that changes a Flow's drawing leaves an entry in `flow_graph_history`
(`domain/flow-graph-history.ts`), written in the save's own transaction: a draft saved (the owner's **Save draft** or
**Save**, `flows.create`, an agent's `flows.draft_save`), a drawing published, or one restored. A save that leaves the
drawing as the newest entry has it adds nothing; publishing the drawing the owner just saved turns that entry into the
published one (one **Save**, one entry), while publishing an agent's draft adds the owner's own entry. Test pins
(`flow_graph_revisions.test`) never appear. Each entry keeps its number (per Flow, never reused), when, `kind`
(`draft`, `published`, `restored`), who the drawing is kept as drawn by (`saved_by`: null for the owner, else the
agent), the entry a restore brought back, the revision a published entry made run, its step count and the drawing.
The newest 50 per Flow are kept, plus every published entry whose revision a run or what runs still points at; a
Flow's entries go with it.

- `flows.history {flow}` and `flows.history_get {flow, entry}`: the owner, and an agent's own tool for its project
  (D-174's reach). The super-agent reads them through `apx_flow`'s `flows.history {flow, entry?}`, asked like
  `flows.graph_get` while outside content is in the turn.
- `flows.history_restore {flow, entry, expectedVersion, confirm: true}` (owner-only, effect): the entry's drawing
  becomes the draft with the draft version read (a stale one is a conflict) and never publishes. An entry an agent drew
  comes back as that agent's draft, so turning the Flow on still opens it for review.
- Panel: the Flow page's rail switches between **Runs** and **History**; a version picked is drawn read-only with
  "Version #n · when · who", **Restore as draft** (asks first) and **Close this version**. The editor's top bar has a
  history button (`EditorHistory`, `flows/FlowHistory.tsx`) whose list restores a version into the canvas after asking,
  saying when unsaved edits will be replaced.

## AI model steps

`kind: "agent"` is the panel's **AI model** block (DECISIONS.md#d-172). Its source is `agent` (an agent of the Flow's
project or a global one) or `bot` (`{name, system}`), exactly one. `model` is an optional `engine/model#effort` ref;
`autonomy` (manual, auto, total) applies on APX's loop, `write` (ask, auto, read-only) on a CLI's, and `delegate`
(agents on APX's loop only) turns the team tools back on. Validation: `ai_source`, `ai_mode`; a native `model` must be a
set-up model API (`model_unavailable`). A drawing with any of these fields is not the legacy shape.

`planFlowAiStep` (`apps/core/src/flow-ai-step.ts`) decides the chat: a loose thread with the agent, or with the
super-agent as a worker under the bot's prompt (`flowBotPrompt`), or a code thread with `engine` for a CLI; it merges
`model_choice`, `worker` and `flow_step` into the thread's context before the first `threads.send`. `turnTools` drops
`TEAM_TOOLS` for a step's chat and keeps only `BOT_KEEPS` (and no MCP) for a bot, CLI sessions included (they reach
APX's tools through its MCP bridge); `buildContext` skips the roster and,
for a bot, recall; `permissions.agentIn` takes `flow_step.autonomy` over the agent's mode. `flows.run_get` adds
`answered: {harness, model}` from the run each step started.

Templates also read `$apx.project`, `$apx.now` and `$apx.run` (`FLOW_APX` in `domain/flow-template.ts`); every
step that renders a template passes `flowApx(store, run, now)`. A command's variables resolve `secret://name` in their
literal text (`deps.http.secret`), scrub stdout and stderr with `secretScrubber`, show the reference, and
`flows.outward` lists the names under `commands[].secrets`.

## Checks with cases, variables, code, SQL and commands

See [D-170](DECISIONS.md#d-170). None calls a model.

**Checks.** A `condition` has `input` and either `cases` (1–15: `{id, label, match: {kind: "all" | "any", rules} |
{kind: "expr", expr} | {kind: "equals", value}}`) or, as drawings before cases had, `equals` (read as one case `yes`).
A case of comparisons ([D-180](DECISIONS.md#d-180)) holds when every rule holds (`all`) or one does (`any`); a rule is
`{left, op, right, type}` (1–10 per case), both sides templates (`domain/flow-compare.ts`: one placeholder alone keeps
its value, a field the data lacks is empty, a step with no answer yet throws), `type` `text` (`equals`, `not_equals`,
`contains`, `starts_with`, exact), `number` (`equals`, `not_equals`, `gt`, `lt`, `gte`, `lte`; a side that is no number
never holds) or `boolean` (`"true"`/`"false"`), and `empty`/`not_empty` reading only `left`. `flowComparisonGap`
(`flow-cases.ts`) names a rule with no field, no right side, an op its type doesn't offer or a typed value its type
can't read, so `flowStepGap` says `cases`. Both sides are step templates (`flowNodeTemplates`), so ancestors, secret
variables and `template_invalid` are checked as for any template. `equals` cases stay valid and run as drawn; the editor
keeps showing a formula as a formula and makes new cases of comparisons. The first case that holds
names the way out, else `no` ("otherwise"); `no` can't be a case id. Edges out of a check carry `when` = a case id or
`no` (absent means `yes`); `branch_unknown` when it names a way the check doesn't have. A check with cases records
`{case}`; one with `equals` still records `{matched}`, and readers take both. `flows.try_graph` adds `branch`.

**Expressions** (`domain/flow-expr.ts`): `$trigger[.a]`, `$steps.<step>[.a]` or `$steps["my-step"]`, `$vars.<name>`,
literals (numbers, quoted text, `true`, `false`, `null`, `[…]`), `== != < <= > >=`, `&& || !` (and `and or not`),
`+ - * / %`, `? :`, field access `.a` / `[x]`, and `len lower upper trim contains startsWith endsWith number text
round floor ceil abs min max join exists`. Parsed and evaluated over JSON: nothing is run as code, a missing field or
a prototype field is `null`, arithmetic on non-numbers is `null`, text grows to 32 KiB at most, sources to 1,000
characters, nesting to 32. Steps and variables are named, never computed, so validation checks each is an ancestor
(`expr_invalid`, `binding_ancestor`).

**Variables.** `vars: [{name, value: {kind: "literal", value} | {kind: "expr", expr}}]` (1–16; names
`[A-Za-z_][A-Za-z0-9_]*` but `__proto__`/`constructor`/`prototype`) set once per run, in order; a value may read the
ones above it in the same step (`var_order` otherwise). Names are unique across the graph (`var_duplicate`). Later
steps read `$vars.name` in expressions and templates: a binding to the step that sets it, path `[name, …]`. Output:
the object of values.

**JavaScript** (`js {code ≤ 8 KB, input, timeoutMs 100–10,000}`): the body of `function (input, vars)` (`vars`: the
values of ancestor variables steps), strict mode. It runs in a child `node --permission` (it may read only its runner
file; no other files, processes or workers), `--disallow-code-generation-from-strings`, a 64 MB heap, an empty
environment, cwd the temp folder, inside a `vm` context made from `Object.create(null)` with no code from strings or
Wasm, so none of the host (no `require`, `process`, `fetch`, timers) is in reach; Node 24's permission model doesn't
cover the network, so that context is the boundary. Input in and output out are JSON text; the result must not be a
promise, is capped at 64 KiB and bounded as any value. The vm limit stops the code, the parent kills the process 1.5 s
later. Reasons: `code_failed` (with its message in `output.error`), `code_timeout`, `code_too_large`. No effect: a
restart runs it again.

**SQL** (`sql {database, mode: read|write, query, params: [{name, value}], maxRows 1–500, timeoutMs 1–30 s}`): one
statement on a SQLite file inside the Flow's project folder (relative path, no `..`, `~`, `file:` or absolute;
`database_invalid`). At run time the path must not be a link (even a dangling one), its real path must be inside the
folder, never one of APX's own files (inside APX's folder only a project's side folder counts), and a read needs the
file (`database_unavailable`). Parameters are templates bound as `:name` values (a lone placeholder keeps its JSON
type; objects go as JSON text, booleans as 0/1); `?` and a `:name` without a value are refused. It runs in a child
Node (killed at its limit) with `node:sqlite`, which ignores the permission model, so an authorizer decides: reads
(`SELECT`, `READ`, functions, recursive CTEs) on `main` only, and for a write also insert, update, delete and create
table or index; `ATTACH`, `PRAGMA`, triggers, views, temp objects, `load_extension` and other databases are denied,
the first keyword must be `SELECT`/`WITH`/`VALUES` (plus `INSERT`/`UPDATE`/`DELETE`/`REPLACE`/`CREATE` for a write,
since `VACUUM INTO` asks no authorizer), and a second statement is refused. Reads open read only with `query_only`;
`trusted_schema` is off and SQLite's heap is capped at 64 MB. Output: `{columns, rows, count, truncated}` (rows and
24 KiB cut) and, for a write, `{changes, last_id}`. A write commits `dispatched` (and its hourly count, 120) before
the child starts; a statement SQLite refused changed nothing (`query_failed`, failed); stopped, cut or killed after
that it is `write_uncertain`, never run again.

**Commands** (`cmd {command ≤ 4 KB, env: [{name, value}] ≤ 16, stdin ≤ 16 KB, timeoutMs 1 s–2 min,
continueOnError}`): the owner's command through routines' `runStep` in the project's folder (`workDir`; a project
without one gets its side folder), its own process group, stopped as a tree. Its environment is `commandEnv` (no
credentials) minus connection strings, plus the step's variables; names that change how programs run (`PATH`, `HOME`,
`IFS`, `BASH_ENV`, `LD_*`, `DYLD_*`, `NODE_*`, `*PATH`, `*_HOME`, `*OPTIONS`, `*_PROXY`, Windows profile folders…)
are refused (`env_refused`), and a `$trigger`/`$steps`/`$vars` in the command text is refused (`command_placeholder`):
values reach it only as variable values and standard input, never as shell text. Output `{exit, ok, stdout, stderr}`
(each tail-capped at 8,000 characters). A non-zero exit fails the step (`command_failed`, output kept) unless
`continueOnError`, when a later check reads `exit`. It commits `dispatched` with its hourly count (60) right before it
starts; a time limit (`command_timeout`), a signal, **Stop run**, the deadline or a core that dies leave it
`uncertain` (`command_uncertain`), never run again.

**Consent.** `flows.outward` also lists `commands {node, command, folder}` and `writes {node, database}`; their keys
are `cmd:<hash>` and `write:<hash>` of the real folder and everything the step does (command, variables, input,
continue on error; database, query, values), so any change asks again. At most eight `js` + `sql` + `cmd` steps per
graph (`process_limit`). Known limit: moving a project's folder after publishing keeps running there until the next
publish; the core opens a database by path a moment after checking it.

**Español:** La **Condición** prueba sus casos en orden (un campo *es* un valor, o una **fórmula**) y sigue por el primero
que se cumple; si no, por **No** (con más de un caso, **Si no**). Las fórmulas son datos, nunca código. **Variables**
nombra valores (`$vars.nombre`). **JavaScript** corre aparte, sin archivos, internet ni programas, con tiempo y
memoria máximos. **SQL** hace una instrucción en un archivo SQLite del proyecto con valores siempre aparte (`:nombre`);
una escritura se aprueba al publicar y nunca se repite. **Cmd** corre un comando en la carpeta del proyecto; los
valores le llegan solo como variables y entrada. Un comando o una escritura cortados quedan **Para revisar**.

## Project tables and secret variables

See [D-173](DECISIONS.md#d-173) and [D-176](DECISIONS.md#d-176). A project's tables are a catalog,
`flow_table_defs (project_id, name, columns, created_at, updated_at)`, beside their rows in `flow_tables`
(`domain/flow-tables.ts`: `list`, `get`, `create`, `rename`, `remove`, `addColumn`, `renameColumn`, `removeColumn`,
`write`, `deleteRows`, `read`, `latest`). A table exists once made, empty or not; a row saved as an object has a cell
per field, anything else is its `value` column (`tableCells`, `packages/protocol/src/table-cells.ts`). Methods
(`table-methods.ts`, `rpc/tables.ts`): `tables.list {project?}`, `tables.get {project, table, limit, cursor}` (newest
first, cursor `updated_at|key`), and, with an idempotency key, `tables.create`, `tables.rename`, `tables.remove`,
`tables.column_add|column_rename|column_remove|column_required`, `tables.write {key, values, replace?}` (merges cells; a
new field adds a column) and `tables.delete_rows`. `flow_table_defs.required` (JSON names, [D-180](DECISIONS.md#d-180))
lists required columns; `TableInfo.required` returns them in the table's order. A write whose resulting row leaves one
empty (absent, null, blank, `[]`, `{}`) throws `FlowTableRequired` (`bad_request` with `detail.columns` through the
router); renaming or removing a column carries it along. The owner reaches every project, an agent's own tool its project (`flowReach`).

`table_write {table?, key, value | columns}` and `table_read {table?, keys, latest?, columns?}` name a table of the Flow's
project (`FlowTableName`); without `table` they use the Flow's own table (`flow_rows`). Keys may hold placeholders,
filled by the executor (`rowKey` in `flow-graph-executor.ts`; missing value: `missing_value`). `columns: [{name, value
template}]` fills cells (`flowRowCells` in `domain/flow-table-cells.ts`: one placeholder alone keeps its value, absent
is null) and merges into the row; `value` saves one value whole. A read returns `{rows, row, ...columns}` for keys or
`{rows: [{key, value, updated_at}], ...columns}` for `latest`, the columns the first row's or null (`flowReadCells`);
a save returns `{key, value}`. A read with `columns` brings only those (top level and each row, `flowPickCells`); one it
names that the table no longer has is `column_missing`. A save that would leave a required column empty fails its step
with `required_empty` and `output: {required: [...]}`; `flowDraftIssues` names a save by column that fills no value for
a required column as `step_incomplete` (`requiredGaps` in `flows.ts`), so drafts keep it and publishing names it. Validation: `read_what` (neither or both of keys and latest), `read_table` (latest needs
a table), `save_what` (exactly one of value or columns, columns need a table), `column_twice`, `unordered_write` per
table and key, and in the Flow's project (`flowGraphIssues`) `table_missing` and `column_missing`: publishing is refused
and a published Flow's admission refuses events until the owner picks a table again. A table removed between admission
and its step fails that step with `table_missing`. The editor's Read and Save list every table, make one ("New table")
and add columns ("New column") on the spot (`TableFields.tsx`, `tables-data.ts`); a read ticks the columns it brings
(all by default, each with its `$steps.<read>.<column>` to copy), a save marks required columns with an asterisk and
its whole value is one `{}` field (`bindingOfTemplate`, `values.ts`); the `{}` picker offers a read's chosen columns. The Flows screen's **Tables** (`TablesView.tsx`, lazy) shows a project's tables,
their columns and rows; rows, tables and columns are added, edited, renamed and removed there, and a column's menu
marks it required. The super-agent reaches
them through `apx_flow`'s `tables` area (D-176, D-181); `tables.column_required` waits for the owner's OK.

`domain/flow-secret-vars.ts`: `flowSecretVars` finds variables whose literal is exactly `secret://name`;
`secretTemplate` parses a header or command variable and swaps each `$vars.name` part of one for a text part holding
its reference; `flowOutward`, `flowOutwardIssues` (`secretRefs`, `secretKeyText`) and both steps read those same parts.
`secret_var_text` refuses every other read (template and formula bindings, step inputs, the whole variables step,
names in unfilled texts); `secret_var_shape` a mixed literal. JS steps get their `vars` without secret variables. The panel
offers secrets in a variable's value and, through `$vars`, only where they resolve.

**Español:** **Guardar en la tabla** guarda en una tabla del proyecto, por nombre: se crea al escribirle el nombre. La
clave puede salir de lo que llegó (`$trigger.email`). **Leer tabla** elige una tabla y lee una clave o las últimas
filas. Una variable puede guardar una clave (`secret://nombre`): solo se usa en un header o en una variable de un
comando; en un mensaje, un cuerpo o una instrucción se rechaza.

## Agents drawing Flows

See [D-174](DECISIONS.md#d-174) and [D-181](DECISIONS.md#d-181). The super-agent draws through `apx_flow`'s `flows`
area (`tools/flow-tool-drafts.ts`); the step fields it needs are in the `apx-flows` skill (`skills/apx/apx-flows`), read
with `load_skill`, never in the prompt.

- `flows.list {project?}` (read): one line per Flow, on or off, its published revision and whether a draft waits.
- `flows.graph_get {flow, which?}`: `{flow, name, project, enabled, draftVersion, publishedRevision, showing, graph:
  {nodes, edges}}` without places.
- `flows.validate {flow}`: the draft (or what runs) checked as `flows.validate` does, as lines `step "id" (label):
  message [code]`.
- `flows.create {project, name, graph | edits}` → method `flows.create`: a Flow with an id from its name, off, legacy
  definition table-only, the drawing as draft version 1, in one transaction.
- `flows.draft_save {flow, edits}` or `{flow, expectedVersion, graph}` → `flows.draft_save`. Edits (`add`, `update`,
  `remove`, `connect`, `disconnect`, `tidy`) apply in order to the draft, else the published drawing, and save with the
  version read (CAS). A whole graph needs `expectedVersion`. A new step takes `newNode`'s fields (empty ones left out),
  an id from its kind and a label; `connectionError` refuses a missing step, a trigger as target, a loop or more than 64
  connections; `when` must be one of the check's ways out.

Every answer is text: what was saved and its `draftVersion`, and what keeps it from running, from `flows.validate`.
A drawing that does not parse names its step and field (`step "save" (table_write): key: …`); a conflict says to read
again. Places: `placeSteps` keeps the ones given and puts each new step right of the one before it on the nearest free
half row (`FLOW_COLUMN` 280, `FLOW_ROW` 160); with no places at all, `layoutFlow` lays it out left to right by longest
path, rows ordered by their parents. Both live in `packages/protocol/src/flow-edit.ts` with `newNode`, `removeNode`,
`connectNodes` and `disconnectNodes`, which the panel's `graph-edit.ts` re-exports.

**Who reaches it.** In the handlers (`rpc/flow-graphs.ts`): the owner (actor `human`, no client or channel) reaches
every Flow; an agent's in-process call reaches a Flow whose project is its own, or any for a global agent (another
project's is `not_found`); a call with no agent behind it (`actor: agent` over HTTP or WebSocket) is `unauthorized`.
An agent's draft may not set or change an AI step's `autonomy`, `write` or `delegate`, nor change the `agent`, `bot` or
`model` of, or remove, a step the owner limited (`ownersFieldChange`). Drafts keep `saved_by` (`draftBy`: the agent,
null for the owner); the panel's on switch (`publishSaved`) never publishes an agent's draft and opens its editor
instead. When the owner asks in the chat, `apx_flow`'s `flows.publish {flow, expectedDraftVersion}` and
`flows.run_now` do it as the owner, each after a card (`tools/flow-tool-publish.ts`, [D-184](DECISIONS.md#d-184)):
the publish card lists the draft's `flowOutward` lines and its AI steps, and on approval reads the draft again, passes
`flows.outward`'s keys to `flows.publish` and turns the Flow on; a changed draft version stops it. `flows.set` refuses
to turn on a Flow whose drawing was never published. In `apx_flow` these are `own` methods: a change and `flows.graph_get` are `confirm: "untrusted"` (they
ask the owner only while outside content is in the turn), `flows.validate` asks nobody, and all run with `ctx.call`,
never `callAsOwner`. `flows.create` revokes a route credential left under its new id.

**The card and the event.** A save or a new Flow upserts a `flow` part `{flow, project, name}` in the answer; the panel
draws it with `FlowCard` (lazy, `apps/web/src/lazy.ts`): name, project, **Draft** or **Published**, a still
`FlowCanvas` of the draft (else what runs) and **Open in the editor** (`#view=flows&flow=<id>&edit=1`). Draft saves,
discards, publications and `flows.create` emit `flow.draft {flow, project, draft_version, by}` (`by`: the agent, null
for the owner); the panel's `data/flowDrafts.ts` counts them per Flow, and the list, a Flow's detail and its chat cards
read the drawing again. The open editor takes them too (below).

**Asking from the editor** ([D-175](DECISIONS.md#d-175), `flows/useFlowChat.ts`). **Ask {name}** opens `FlowChat` (`flows/FlowChat.tsx`), a
loose thread with the super-agent in the Flow's project, in the step card's place (one `Drawer inset` card at a time;
the canvas `focus.card` makes the fit leave it out). Threads are remembered per Flow in `localStorage`
(`apx.flowChats`, `flows/flowChat.ts`). The composer's `prepare` hook runs before each message: unsaved edits go first
as the owner's draft (`flows.draft_save`, with `unreviewed: true` over an agent's draft so `draftBy` keeps the agent;
`flows.create` for a new Flow with changed steps), unfinished steps included, and the words go as typed. The chat is bound with `threads.flow_editor {thread, editor: {project, flow?} | null}`
(owner-only; thread context `flow_editor`): each owner turn there gets a `[flow editor]` line in its input
(`engine/flow-editor.ts`: the Flow's name, id, project and draft version, or for a new Flow its project and to make it
there); closing the chat unbinds it. In that chat, the `flow` card of the open Flow is the line "Updated the drawing"
(`OpenFlow` context, `flows/openFlow.ts`). While the thread's turn runs the canvas is locked (no move, join, add, step card or Save) under
"{name} is editing this flow…". A `flow.draft` with `by` set for the open Flow is read with `flows.graph_get` and
given to `takeAgentDraft` (`flows/agentDraft.ts`): `same`, `keep` (unsaved local edits stay; the bar says to reopen) or
`take` (the canvas shows it and `freshSteps` marks new and changed steps for six seconds; a phone's fit shows the new
ones). A new Flow the editor waits for adopts the next one the super-agent makes in its project. The owner's Save still
makes the draft theirs (`draftBy` null).

**Español:** El super-agente dibuja y cambia borradores de Flows desde cualquier chat con `apx_flow` (área
`flows`): crear, leer, editar por pasos, revisar. Un borrador no corre: publicarlo (guardar con el flow prendido, o
prenderlo) es del dueño en el editor, o del super-agente cuando el dueño se lo pide y aprueba la tarjeta que dice lo que
sale (mensajes, llamadas, comandos, escrituras); correrlo a mano para probarlo también pasa por una tarjeta.
Con contenido de afuera en el turno, guardar un borrador pregunta. Un agente de proyecto solo llega a los flows de su
proyecto. El chat muestra una tarjeta con el dibujo y **Abrir en el editor**; el evento `flow.draft` refresca la lista,
el detalle y la tarjeta. Desde el editor, **Pedírselo a {nombre}** abre ese chat sobre el lienzo: antes de cada mensaje
se guardan tus cambios como borrador, mientras el agente trabaja el lienzo queda quieto y los pasos que dibuja aparecen
marcados un momento; tu **Guardar** sigue haciéndolos tuyos.

**Guardar borrador** ([D-177](DECISIONS.md#d-177)) conserva el dibujo tal como está, con pasos sin terminar, y nunca
publica, aunque el flow esté prendido: lo que corre no cambia. **Guardar** y prender el flow piden terminar cada paso y
dicen cuál (`step_incomplete`). La lista y la página del flow muestran el borrador marcado **Borrador**, y la página
cambia a **Lo que corre** cuando hay un dibujo que corre.

### Agents reach it

A Flow change is not done until the super-agent can use it. `apx_flow` (`apps/core/src/tools/flow-tool.ts`, built on
`apx_settings`' `areaTool`) is the agents' one way into Flows and tables; the panel and the agent read the same
protocol. Every change to Flows checks, in the same commit:

- **A new `flows.*` or `tables.*` method**: add it to `tools/flow-tool-flows.ts`, `flow-tool-drafts.ts` or
  `flow-tool-tables.ts` (with a `does` line, and `own` if it runs as the agent's call), or place it in
  `tools/settings-reach.ts`: `OWNER_ONLY` (it changes something the owner keeps) or `FLOW_ELSEWHERE` (a read only the
  editor needs), with the reason. `flow-tool.test.ts` and `settings.test.ts` fail on one left out.
- **A new step kind** (`packages/protocol/src/flow-graph.ts`): a row in the step table of
  `skills/apx/apx-flows/SKILL.md` with its fields; `flow-tool.test.ts` fails without it.
- **A new or changed field, case, binding or template placeholder**: the skill's table and examples say it as the
  editor does, and `flow-tool-drafts.ts`' `add`/`update` keep it (a draft keeps empty ones, D-177).
- **What the owner keeps** (tests, an address and its key, an AI step's autonomy; publishing and running by hand only
  through their card): refused in the handler for an
  agent, listed in `OWNER_ONLY`, and the skill says to leave it to the owner.
- **The agent-facing words**: `engine/flow-editor.ts`' `[flow editor]` line and the skill's calls name `apx_flow`.

**Español:** un cambio en Flows no está terminado hasta que el super-agente lo puede usar. Cada método `flows.*` o
`tables.*` nuevo va en `tools/flow-tool-*.ts` o se ubica en `settings-reach.ts` con su motivo; cada tipo de paso nuevo
lleva su fila en la skill `apx-flows`; cada campo nuevo se explica ahí como lo muestra el editor. `flow-tool.test.ts`
falla si falta un método o un tipo de paso.

## Verification and rollout

Tests cover authenticated HTTP ingress, private HTTP/WS management, empty/nonmatching/duplicate zero-model behavior, concurrent duplicates, token rotation/revocation, fixed project bindings, manual routine invocation, table read snapshots, bounded queues and restart recovery. Unit and scripted-model integration evidence does not establish a real provider's webhook subscription, public tunnel availability or exactly-once external sends.

The migration is additive. The changed core must restart to load it. Keep the public tunnel off and Flows disabled until their filters, data retention and effect permissions have been reviewed. Rolling back to code without Flow support stops ingestion/dispatch but does not remove its tables or retract external effects.
