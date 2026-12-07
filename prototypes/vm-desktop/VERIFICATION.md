# Protected computer verification

The original prototype and its runtime are retained independently. Integration starts from the current `release/v2` and preserves the concurrent desktop installation/authentication changes.

## Boundaries exercised

- Fresh isolated Debian VM, distinct from the original lab disk. Worker UID 1001 has no sudo or administrative groups. Lima administrator home, cloud-init media and administrator runtime remain inaccessible.
- Root-owned nftables blocks direct worker IPv4/IPv6 egress except guest loopback. The user service requires the firewall. Firewall reload replaces only its own table atomically; repeated setup does not duplicate rules.
- A host proxy reached through a private SSH reverse forward permits public HTTP(S). Every DNS answer must be public, the socket uses a pinned IP, and current host interfaces/subnets are excluded. Policy changes close existing connections. Request, socket, header, idle and lookup limits constrain resource use.
- Real guest probes refused direct host/LAN/public sockets and private HTTP/CONNECT destinations. A harmless host HTTP canary received zero requests; public HTTPS succeeded.
- Real `environments.command` ran as UID 1001 in `/home/apx-worker/work`. Guest work survives shutdown/restart; closing the core disconnects networking without deleting or stopping the guest disk.
- Protocol regressions cover owner-only activation, incompatible task-chat binding, stopped-chat deletion/rebinding, guest-only tools, no host fallback, control transfer, local process teardown, and device revocation of pending/live displays and established RPC sockets.
- Mounted browser regressions cover guest browser references, control/appearance/stop/restart, an old status response arriving after shutdown, and office startup when optional VM status fails.

## Reproduce

```sh
node --test apps/core/src/environments/*.test.ts apps/core/src/rpc/environments.test.ts apps/core/src/transport/rfb-input.test.ts
python3 prototypes/vm-desktop/test_guest_session.py
pnpm preflight
pnpm test:coverage:all
pnpm perf
node prototypes/vm-desktop/verify-security.ts /tmp/apx-vm-lab-example
node prototypes/vm-desktop/verify-lifecycle.ts /tmp/apx-vm-lab-example
```

Use a separately launched lab for the last two commands. Security verification refuses an unready guest or a lab with active agent turns. Lifecycle verification writes only lab files, checks theme/persistence, and leaves its VM stopped. Neither command is intended for the owner's original working VM.

## Scope

The backend supports macOS Apple Silicon. One VM is shared by every allowed agent, each as its own Linux user on its own screen, with the core's ledger of who holds each screen (rules/DECISIONS.md#d-152). An agent uses it only with the owner's grant (rules/DECISIONS.md#d-151). The per-user screens, private VNC sockets, X cookies, widened firewall and the agents' loopback isolation (`verify-security.ts` checks agent A's listener refuses agent B and serves A) were written after the original runs recorded above. The focused restart verification below covers desktop availability and loopback isolation, not every original boundary. Host folders, SSH agents, browser profiles, external harnesses and MCP tools are not shared with the guest. File/Git synchronization and VM pools are outside this implementation.

## Persisted firewall rules on restart (issue #157)

A separate Ubuntu 26.04 ARM64 guest under Lima/VZ reproduced the reported nftables diagnostic: starting an empty
`user-<uid>.slice` immediately returned it to inactive with `StopWhenUnneeded=yes`; loading the generated loopback
rules then failed with `cgroupv2 path fails: No such file or directory`. Reinstalling the previous security helper
and cold-booting this existing guest with two persisted screen rules reproduced the same diagnostic in the failed
firewall service. Reapplying the fix recovered that installation. This establishes a failure mechanism, not the
reporter's exact guest state or a first affected release.

The firewall helper now pins only the slices named by persisted rules using per-slice `StopWhenUnneeded=no`
drop-ins before starting them and loading nftables. This keeps their kernel identity stable after a screen stops;
it does not restart an agent's user manager or desktop. A helper checksum check causes prepared installations to
install the corrected helper on their next explicit Computer start. Verification also requires an executable helper,
an active firewall service and a live loopback table when screen rules are persisted: copying the new helper is not
proof that an interrupted restart completed. After installing the replacement, setup resets only this service's failed
state before restarting it, so failures of the old helper at boot cannot prevent recovery through systemd's start limit.

`verify-firewall-restart.ts` passed against that real guest: two screen desktops were provisioned, stopped and
reopened; the VM was stopped and started with persisted rules; no agent manager returned at boot; X displays and
private VNC sockets became available after reopening. An agent reached its own IPv4/IPv6 listener and the other
agent could not connect. Deliberately invalid nft input preserved the previous loopback table and blocked a user
manager start until the firewall was repaired. The test also replaced an outdated helper through `ensureSecured`.
The extended regression reproduced a false positive with the prior verifier: a restored helper with the correct
hash was accepted while the service remained failed. It now requires rejection and recovery of that interrupted
migration, a non-executable helper and a missing live loopback table. It also cold-boots with the previous helper,
checks the actual cgroup diagnostic and administrator access after the failed boot, installs the fix and cold-boots
again. The test leaves the disposable guest stopped on success. See the README for the dedicated-guest command.

A second disposable guest used the pinned Debian 13 ARM64 image and the actual managed Computer configuration of
an isolated running core. The CLI status confirmed the worktree build. Protocol calls enabled the Computer, started
an allowed agent's screen, took owner control and ran a guest command that returned UID 2001 and the private VNC
server's RFB greeting. The Computer was then stopped, restarted with its persisted rules and exercised the same way
again; both cycles passed, and the guest and isolated core were shut down afterward.

The panel, WSL and the reporter's guest were **UNVERIFIED** in these runs. Earlier broad verification claims above
remain historical; these narrower runs do not revalidate the public proxy or all host/LAN boundaries. No link to
the separate JSON response error was established.

The boundary assumes the host core, Lima administrator, guest kernel and hypervisor remain trusted. It does not defend against kernel/hypervisor exploits or turn publicly reachable third-party services into private resources. Offline public destinations and a closed core fail closed rather than falling back to host execution.
