# CPU voice package provisioning

The CPU profiles `portable_mouth`, `portable_ears` and `portable` use separate requirements locks under
`apps/core/src/voice/locks`. MLX and configured-service profiles retain their existing installation policy.
The inline script metadata describes intent; the reviewed platform lock determines the installed CPU versions.
Updating inline dependencies requires regenerating and reviewing these locks in the same change.

## Installation boundary

- Resolve no new package versions on the owner's machine. Install the matching platform lock using
  `uv pip install --require-hashes --only-binary :all: --default-index https://pypi.org/simple --no-config`.
  All transitive requirements are exact versions. The allowed hashes come from PyPI's release metadata,
  include only wheels (never source distributions), and may include wheels for other platforms of that exact
  version. uv selects a compatible wheel and verifies it against this allowlist.
- CPU Python is managed CPython 3.12.12. `python.json` pins the 20260211 standalone build's URLs and SHA-256
  values from [uv 0.11.25's download metadata](https://github.com/astral-sh/uv/blob/0.11.25/crates/uv-python/download-metadata.json).
  `uv python install` uses this local table, without adding executable aliases or Windows registry entries.
  Environment creation cannot auto-download a different Python. An existing managed installation of the same
  version is reused: this is not a fresh integrity audit of executables already trusted on the host.
- Both invocations ignore uv config files. The existing environment allowlist excludes index, Python mirror,
  alternate download-table and pip/uv resolution overrides. Proxy, certificate, offline and cache settings
  remain intentional host controls. An existing uv executable remains trusted to enforce the policy. Before a new
  CPU environment is made, APX checks that the executable accepts all three installer commands with their required
  options. If neither the host nor the cached APX copy passes, it downloads the pinned, checksum-verified build
  into APX's own folder without changing the host executable.
- Script metadata, package lock and Python table contribute to environment identity. Changed locks cannot reuse
  an old readiness marker. Ready environments are reused without running an installer.
- Packaging copies these text locks with the core source. It does not bundle Python, wheels or voice environments.

## Installation lifecycle

Without a `part`, `voice.install` and `voice.set` with `enabled` install whichever of speech and transcription
is missing; a `part` installs only it, and calls prepare themselves when one starts. Opening APX never downloads: when
the voice is on and a part is missing the owner is told once (news `voice-models-missing`, D-303).

`services.test` only reports local readiness; it never starts or retries a download. Local activation uses
`voice.set`, and an explicit install or retry uses `voice.install` with the requested capability. Both are effect
methods requiring an idempotency key. `voice.install` returns the current progress without awaiting a cold download;
clients observe `voice.status` and retry explicitly after failure. The settings voice preview uses `media.speak`
(an effect method) and is offered only after speech is installed. Provider test deadlines are not download budgets.

Speech, transcription and full-call requests share one installer queue. Repeated requests for the same capability
coalesce; a different capability waits rather than being dropped. A capability already made ready by an earlier
full installation is skipped. A model-tier change finishes the original marker and then queues the newly needed
models. Queue entries use the tier selected when they start.

The readiness marker is written to a unique sibling file and renamed only after the prefetch process closes
successfully. A directory, write or rename failure is reported as a failed install, does not notify readiness
listeners and can be retried with an explicit installation request. Temporary marker files are removed on failure.
No subsequent download starts before the preceding child closes.

`whenInstalled` defaults to full-call capability for native calls. Explicit `media.speak` requests aimed at
`apx-voice` wait for speech only and never fall back to a remote service. Generic speech and transcription do
not provision local voice. The waiter observes installer transitions without polling. A failure rejects waiters
for that capability until `voice.install` explicitly retries it; it does not block a different queued capability. Aborting one waiter leaves
shared installation work and other waiters intact. Closing the engine cancels queued work and kills its active
prefetch child. The download deadline remains 15 minutes and can be driven by an injected clock in tests.

## Updating locks

Run `node scripts/lock-cpu-voice.ts` with a reviewed uv installation. The generator queries PyPI and produces
separate locks for macOS arm64/x64, glibc Linux arm64/x64 and Windows x64. Review version changes and hashes;
then install each reachable profile from a clean environment and verify reuse. Resolution failure is reported,
not replaced by an unpinned runtime fallback. The generator does not update Python's download table.

Windows x64 uses CTranslate2 4.7.1: its Windows loader no longer imports `pkg_resources`, which the locked
setuptools no longer provides. Other platforms keep 4.6.0 so merged Linux locks retain the glibc 2.17 wheels.
Windows ARM64 is not covered by these CPU locks: the Windows CTranslate2 release has no `win_arm64` wheel, and the pinned
CPython 3.12.12 standalone table has no native Windows ARM64 build. eSpeak's own ARM64 wheel does not solve
those two missing prerequisites. Configured remote speech services remain available; using APX's x64 core under
Windows emulation is a possible alternative, not a verified native ARM64 runtime. Linux musl is not covered by
the glibc locks. Linux arm64 eSpeak requires glibc 2.28 or newer; macOS Intel package resolution alone is not
physical-hardware execution evidence.

## Provenance and licensing limits

A wheel hash identifies reviewed published bytes. It does **not** establish reproducible source-to-binary builds,
upstream publisher identity, an attestation, or an independent audit of bundled native code. This applies to all
CPU wheels, including CTranslate2, ONNX Runtime and eSpeak NG.

`espeakng-loader==0.2.4` is fetched from [PyPI](https://pypi.org/project/espeakng-loader/0.2.4/) at user install time.
Its [loader source](https://github.com/thewh1teagle/espeakng-loader/tree/146599e29be31bf17d99f0bcb7dbb2f92aef3d95)
points to eSpeak NG 1.52.0, whose [COPYING](https://github.com/espeak-ng/espeak-ng/blob/1.52.0/COPYING)
is GPLv3. The loader's PyPI metadata does not declare a license expression. These references do not prove that
those exact sources reproduce its six published wheels. Do not infer a permissive license for the bundled native
library from the Python wrapper or from the installation mechanism.

This staging change distributes manifests and installer code, not these binaries. It makes no legal determination
about combined-work obligations. Before redistributing wheels, shared libraries or a preinstalled environment,
review all license notices, corresponding-source obligations and the actual linkage/distribution model; obtain a
verifiable source-to-binary chain rather than treating PyPI hashes as that chain. Keeping package installation
separate is not a universal exemption from license obligations. A separately installed eSpeak CLI or an already
configured remote TTS service are potential alternatives; no CLI fallback is introduced by this change.
