import assert from "node:assert/strict";
import { ensureSecured, verifyGuest } from "../../apps/core/src/environments/guest-security.ts";
import { limaProcess } from "../../apps/core/src/environments/lima-process.ts";
import { agentLoopbackRules, LOOPBACK_RULES } from "../../apps/core/src/environments/loopback.ts";
import { provisionDesktop, screenDriver } from "../../apps/core/src/environments/provision.ts";
import { screenArgs, screenUser } from "../../apps/core/src/environments/worker.ts";

// This test changes the guest's firewall and reboots it; never use a personal Computer instance.
const instance = process.argv[2] ?? "";
assert.ok(
  process.env.LIMA_HOME && instance.startsWith("apx-firewall-test-"),
  "Use a dedicated LIMA_HOME and apx-firewall-test-* guest",
);
const run = limaProcess(() => "limactl", process.env);
const admin = (args: string[], input?: string) =>
  run(["shell", instance, "--", "sudo", "-n", ...args], { input, timeout: 90_000 });
const driver = screenDriver(run, instance);
await ensureSecured(false, run, instance);
await provisionDesktop(run, instance);
for (const screen of [1, 2]) await driver.start(screen, "light", [1, 2]);
const inode = () => admin(["stat", "-c", "%i", "/sys/fs/cgroup/user.slice/user-2001.slice"]);
const original = await inode();
for (const screen of [1, 2]) await driver.stop(screen);
await admin(["/usr/local/libexec/apx-computer-firewall"]);
assert.equal(await inode(), original, "Stopping a screen must not invalidate a loaded cgroup rule");
assert.equal((await admin(["systemctl", "show", "user-2001.slice", "-p", "StopWhenUnneeded", "--value"])).trim(), "no");

// A copied helper alone must not certify an interrupted restart or a missing live table.
const helper = await admin(["cat", "/usr/local/libexec/apx-computer-firewall"]);
await admin(["tee", "/usr/local/libexec/apx-computer-firewall"], "#!/bin/sh\nexit 1\n");
await assert.rejects(admin(["systemctl", "restart", "apx-computer-firewall.service"]));
await admin(["tee", "/usr/local/libexec/apx-computer-firewall"], helper);
await assert.rejects(verifyGuest(run, instance), "A matching helper hash must not accept a failed firewall service");
await ensureSecured(true, run, instance);
await admin(["chmod", "644", "/usr/local/libexec/apx-computer-firewall"]);
await assert.rejects(verifyGuest(run, instance), "The installed helper must be executable");
await ensureSecured(true, run, instance);
await admin(["nft", "delete", "table", "inet", "apx_loopback"]);
await assert.rejects(verifyGuest(run, instance), "Persisted screen rules require a live loopback table");
await ensureSecured(true, run, instance);

// The previous helper must fail at cold boot, yet leave the administrator able to install its replacement.
await admin(
  ["tee", "/usr/local/libexec/apx-computer-firewall"],
  `#!/bin/sh
set -eu
load() {
 if nft list table inet "$1" >/dev/null 2>&1; then
  { printf 'delete table inet %s\\n' "$1"; cat "$2"; } | nft -f -
 else nft -f "$2"
 fi
}
load apx_computer /etc/apx-computer/egress.nft
chmod 700 /mnt
if [ -f /etc/apx-computer/agents.nft ]; then
 for slice in $(grep -o 'user-[0-9]*\\.slice' /etc/apx-computer/agents.nft | sort -u); do systemctl start "$slice"; done
 load apx_loopback /etc/apx-computer/agents.nft
fi
`,
);
await admin([
  "python3",
  "-c",
  `
from pathlib import Path
for uid in (2001,2002):Path(f'/etc/systemd/system/user-{uid}.slice.d/apx-loopback.conf').unlink()
`,
]);
await admin(["systemctl", "daemon-reload"]);
await assert.rejects(verifyGuest(run, instance));
await run(["stop", instance], { timeout: 120_000 });
await run(["start", "--tty=false", instance], { timeout: 180_000 });
assert.equal(
  (await admin(["systemctl", "show", "apx-computer-firewall.service", "-p", "ActiveState", "--value"])).trim(),
  "failed",
);
assert.match(
  await admin(["journalctl", "-b", "-u", "apx-computer-firewall.service", "--no-pager"]),
  /cgroupv2 path fails/,
);
await ensureSecured(true, run, instance);
await run(["stop", instance], { timeout: 120_000 });
await run(["start", "--tty=false", instance], { timeout: 180_000 });
await ensureSecured(true, run, instance);
assert.equal((await admin(["systemctl", "is-active", "apx-computer-firewall.service"])).trim(), "active");
for (const uid of [2001, 2002]) {
  assert.equal(
    (await admin(["systemctl", "show", `user@${uid}.service`, "-p", "ActiveState", "--value"])).trim(),
    "inactive",
  );
}
for (const screen of [1, 2]) await driver.start(screen, "light", [1, 2]);
const restarted = await inode();
await driver.stop(1);
await driver.start(1, "light", [1, 2]);
assert.equal(await inode(), restarted, "Reopening a screen must keep the cgroup referenced by nftables");

for (const screen of [1, 2]) {
  const user = screenUser(screen);
  await run(
    [
      "shell",
      instance,
      "--",
      ...screenArgs(
        screen,
        "python3",
        "-c",
        `
import os,socket,subprocess,time
end=time.monotonic()+15
env=dict(os.environ,DISPLAY='${user.display}',XAUTHORITY='${user.home}/.Xauthority')
while subprocess.run(['xdpyinfo'],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode:
 if time.monotonic()>=end:raise AssertionError('desktop display unavailable')
 time.sleep(.05)
with socket.socket(socket.AF_UNIX) as s:
 s.settimeout(2);s.connect('/run/user/${user.uid}/apx-vnc.sock');assert s.recv(12).startswith(b'RFB ')
`,
      ),
    ],
    { timeout: 30_000 },
  );
}

const port = 47011;
await admin([
  "systemd-run",
  "--unit=apx-firewall-test-listener",
  "--slice=user-2001.slice",
  "--property=RuntimeMaxSec=90",
  "--",
  "setpriv",
  "--reuid=apx-a1",
  "--regid=apx-a1",
  "--init-groups",
  "--",
  "python3",
  "-c",
  `
import socket,threading
listeners=[]
for family,host in ((socket.AF_INET,'127.0.0.1'),(socket.AF_INET6,'::1')):
 s=socket.socket(family);s.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1);s.bind((host,${port}));s.listen();listeners.append(s)
def serve(s):
 while True:
  c,_=s.accept();c.sendall(b'mine');c.close()
for s in listeners:threading.Thread(target=serve,args=(s,),daemon=True).start()
threading.Event().wait()
`,
]);
try {
  for (const screen of [1, 2]) {
    const result = await run(
      [
        "shell",
        instance,
        "--",
        ...screenArgs(
          screen,
          "python3",
          "-c",
          `
import socket,time
for family,host in ((socket.AF_INET,'127.0.0.1'),(socket.AF_INET6,'::1')):
 end=time.monotonic()+10
 while True:
  with socket.socket(family) as s:
   s.settimeout(1)
   try:s.connect((host,${port}))
   except OSError:
    if ${screen}==2:break
    if time.monotonic()>=end:raise
    time.sleep(.05)
   else:
    assert ${screen}==1,'another agent reached the listener'
    assert s.recv(4)==b'mine';break
 print(host,'own' if ${screen}==1 else 'refused')
`,
        ),
      ],
      { timeout: 30_000 },
    );
    assert.equal(result.trim(), screen === 1 ? "127.0.0.1 own\n::1 own" : "127.0.0.1 refused\n::1 refused");
  }
} finally {
  await admin(["systemctl", "stop", "apx-firewall-test-listener.service"]);
}

// Invalid nft input must preserve the previous table and keep user managers behind the failed firewall service.
const rules = agentLoopbackRules([1, 2]);
const before = await admin(["nft", "list", "table", "inet", "apx_loopback"]);
await admin(["tee", LOOPBACK_RULES], `${rules}\ninvalid nft input\n`);
for (const screen of [1, 2]) await driver.stop(screen);
await assert.rejects(admin(["systemctl", "restart", "apx-computer-firewall.service"]));
assert.equal(await admin(["nft", "list", "table", "inet", "apx_loopback"]), before);
await assert.rejects(admin(["systemctl", "start", "user@2001.service"]));
await admin(["tee", LOOPBACK_RULES], rules);
await admin(["systemctl", "restart", "apx-computer-firewall.service"]);
await verifyGuest(run, instance);
await run(["stop", instance], { timeout: 120_000 });
process.stdout.write(
  "Verified: interrupted migration, executable helper and live table validation, recovery after a failed cold boot with the previous helper, persisted screen rules, stable idle cgroups, screen reopen, IPv4/IPv6 isolation, atomic failure and blocked user startup. Guest left stopped.\n",
);
