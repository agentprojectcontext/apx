# Request-time file reads

## Unreleased isolated readers

`services/file-reader.ts` runs filesystem work in a disposable Node child, not the core's event loop or its libuv
thread pool. One reader session has an eight-second wall-clock deadline, including startup, path checks and reads.
An abort signal supplied by the caller kills that child. Attachment snapshots without a propagated signal still
expire at their session deadline and cannot publish after their run is stopped. This is a per-session bound, not an eight-second bound on a whole tool call:
preflight, file reading, attachment authorization and attachment snapshots may use successive sessions. The tool's
own deadline still bounds the complete call (and audio transcription has a separate longer deadline).
At most four sessions may exist per core; a slot is held until the child actually
closes. A kernel call that does not exit after termination therefore cannot create unbounded orphan readers.
Further requests fail with a busy error rather than waiting indefinitely. The parent does not wait for an
uninterruptible child to exit before returning the timeout.

The child is a fixed implementation, not an agent-provided program. It has no database, protocol listener or model
connection. Filesystem and OS privacy permissions still apply to the child; it does not grant access or dismiss a
privacy prompt. A child process is isolation from a stalled syscall, **not** a new security sandbox.

Reads open nonblocking and without following a final symlink, check the opened descriptor is a regular file,
allocate no more than the requested limit (at most 20 MiB), and detect truncation or size changes. Authorized local
paths may first resolve links as before; stored media never follows a final link. Local attachments also check
containment and `.git` exclusion in the child. Documents retain the smaller protocol limit and UTF-8 validation.
Authorization pins the canonical destination, device/inode and file revision; the reader checks the resolved path
and opened descriptor before and after reading. It rejects replaced files or changed resolutions across IPC rather
than following a newly substituted destination. This is not a lock against external filesystem mutation.
Before exposing a snapshot, `file_read` checks that the folder policy still matches. Attachment persistence also
rechecks the active run, owner audience and source access without another yield before saving; generated images
recheck their active owner chat too.

Metadata requests/replies have a 1 MiB IPC limit. Directory scans stop at 8,192 entries or 512 KiB of names, and
worktree pointer files must be regular files of at most 16 KiB. These limits fail closed instead of omitting a
protected worktree. Text pagination counts newlines in the buffer without splitting the whole file; selected
content has a 128,000-byte page budget and keeps the existing 2,000-character line truncation.

### Covered paths

- `tools/files.ts`: `file_read` folder policy, cwd checks, file metadata and text content. Images and audio use
  `media.attach` before display/transcription. The eight-second filesystem deadline does not replace the separate
  transcription deadline. Text reads now reject files over 20 MiB rather than allocating the entire file.
- `rpc/composer.ts`, `engine/permissions.ts`: `media.attach` path authorization runs through the isolated folder
  policy; stored media copies use the isolated reader.
- `services/attachment-files.ts`: local attachment snapshots, including generated images from `engine/turn.ts`.
  Attachment persistence (`saveUpload`) remains synchronous and takes place only after a completed snapshot.
- `tools/folder-policy.ts`: a generator contains the shared root/access policy. Legacy synchronous callers drive
  the same policy with `runFilePolicy`; isolated callers execute its disk operations in their reader child. This
  does **not** make every consumer of `folderAccess` asynchronous.

No wire method, database schema, authorization grant or external dependency is added. The child source is included
by the existing core-source packaging rule. Roll back the change as a unit: async call sites must stay in sync
with the attachment helper and permissions signatures.

## Remaining synchronous I/O inventory

This is a scoped repair of verified reachable reads, not a claim that all daemon filesystem I/O is asynchronous.
The following production call sites remain candidates for follow-up. Read the current code before migrating them;
some are startup-only, while others run within synchronous database transactions.

| Area | Representative paths | Boundary / remaining work |
|---|---|---|
| Task evidence | `rpc/task-assets.ts`, `services/attachment-files.ts:readStoredAttachment` | Stored attachments are read inside a synchronous transaction. Stage bounded snapshots before the transaction, then revalidate authorization and source revisions before committing; do not make the transaction callback async. |
| Other media consumers | `services/registry.ts`, `uploads.ts`, `images.ts`, `codex-images.ts`, `video-poster.ts`, `greetings.ts`, `channels/imessage.ts` | Media retrieval, transformation, reference uploads and channel sends still have direct reads. Preserve consumer-specific limits and lifecycles. |
| Other tools | `tools/browser-evaluate.ts`, `browser-recipes.ts`, `skills/skills.ts`, `skills/import.ts`, `skills/runtimes.ts` | Script, recipe and skill loads are request-reachable; filesystem policy and size bounds must remain intact. |
| Project context / writes | `tools/files.ts` (write/edit), `apc/read.ts`, `apc/write.ts`, `apc/folder.ts`, `apc/org.ts`, `tools/folders.ts`, `paths.ts` | Legacy folder checks and project context scans still perform synchronous metadata or content operations. File mutation durability and optimistic revision checks require a separate design. |
| Protected records | `domain/contact-source-state.ts`, `domain/agent-migration-files.ts`, `domain/artifact-memory.ts` | No-follow bounded readers exist but are still synchronous; preserve their private-record checks. |
| Configuration / lifecycle | `config.ts`, `identity.ts`, `access.ts`, `secrets.ts`, `account/client.ts`, `engine/profiles.ts`, `core-log.ts`, `surface-kit.ts`, `server-wiring.ts`, `environments/*`, `nodes/chrome-*`, `services/voice-*`, channel state loaders | Classify startup versus request-time execution before moving I/O. Some reads are cached or only happen during installation; this does not establish that their disks can never stall. |

Inventory command (excluding tests):

```bash
rg -n 'readFileSync|openSync' apps/core/src --glob '!*.test.ts' --glob '!*.test-support.*'
```

### Evidence and limits

`services/file-reader.test.ts` stalls a child at the filesystem-open and metadata boundaries. Its manual clock
expires the reader while an isolated real core continues serving health, protocol calls and a real CLI `status`.
The tool ends in a persisted error and the core remains responsive afterwards. Separate cases cover normal bytes,
size limits, special files, containment, document validation and cancellation. The FIFO case never opens a FIFO
on an active owner service. Existing file, image and audio tool tests exercise successful consumers.

A pending macOS privacy prompt cannot be reproduced portably without changing privacy permissions. The reported
main-thread `open()` sample is incident evidence, not an independently reproduced OS prompt. No owner daemon is
restarted or deployed by these tests; no result here attributes unrelated historical hangs to this cause.
