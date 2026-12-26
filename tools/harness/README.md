# Noira Windows harness

Run from the repository root with Node 24, PowerShell 7, Edge, FFmpeg, the
Windows SDK and MSVC x64. Use an interactive Windows desktop with process
loopback support (build 20348+). Build and register the [isolated Debug integration app](integration/README.md) from this worktree first. Set `NOIRA_CHROMIUM` to an installed Playwright Chromium executable to use that browser for Web checks. The harness refuses a warm
Noira process. Do not interrupt a user's active session. Keep the window
visible and at a fixed size. A short test tone is audible. Install Web dependencies
in `src/NoiraPlayer.Web` and restore the Core test project first. Keep one runner
active. Application runs **play pinned media and update progress**. Full regression includes SDR, HDR10 and pure DV Profile 5. Remote checks reopen each selected item from its returned position. Independent window capture verifies motion and audio, not the absolute frame ID available on the numbered fixture. Neither path simulates an Xbox hardware run.

## Select once, run through the same harness

`node tools/harness/run.mjs --full --target qa --plan` prints the schedule, required file presence and pending device checks. A present file is not proof of a valid account or media selection. This command never opens private files. Only `--target qa` enables [local account lookup](../../docs/qa/private/README.md). Without that option remote slots use an existing session in the isolated integration app. `--local-only` skips remote media and cannot certify missing remote cases.

| Arguments to run.mjs | Scope |
| --- | --- |
| `--module routes` | Run the Web form and route tests, then the real bridge against five loopback addresses in Release and Debug, plus Core recovery, account isolation and playback tests. Debug must also expire the isolated in-memory directory without writing user settings or credentials. No package required. |
| `--case routes-live --target qa` | Authenticate once on main. Add and select each alternate, verify the same account, authorization and library, then return to main. |
| `--module routes --target qa` | Add live checks and a packaged SDR route round trip to the offline checks. |
| `--case playback-route --target qa` | Switch to the first configured alternate and back after reopening the pinned SDR version. Compare each resume point with the preceding audio clock and elapsed time as well as the new clock. |
| `--case remote-dv5 --target qa` | Verify the actual pure Profile 5 decoder, hardware and PQ RGB output on both opens. No alternate app, slot or fallback. |
| `--module playback` | Run the packaged playback cases and native matrix. Use `--target qa` for protected account input. |
| `--full --target qa` | Run the full application plan. The route round trip shares the SDR attempt. The codec matrix reuses all three real media attempts. |

`--module focus` and `--module native` select existing checks. Narrow results never approve the whole application. The local application cases use the existing [Emby lab](../../docs/qa/local-emby-lab.md) and its searchable movies library. The same marked clip covers navigation, synchronization, pause, jump and return. Additional controlled clips cover HDR, two audio tracks and subtitles, ten minutes of continuous playback with memory samples and a local stream disconnect. Recovery requires the next request to resume at the interrupted byte and transfer data before the first pause. Missing prerequisites stay unverified. Do not send injected faults to remote servers.

| Command | Scope |
| --- | --- |
| `node tools/harness/run.mjs --store` | Local Release NativeAOT publish, MSIX pack and unpack, binary, Web bundle, notice and cached upstream input checks plus native loopback range and certificate rejection tests. No app launch or device access. Exit 2 while submission evidence is missing. See [release checklist](../../docs/store/README.md). |
| `node tools/harness/run.mjs --store --fetch-sources` | Same checks, with explicit online retrieval of missing pinned public source archives and submodule metadata. Requires Windows tar.exe. No uploads. |
| `node tools/harness/run.mjs --plan` | List coverage from tracked and untracked changes, without opening the app. |
| `node tools/harness/run.mjs` | Select L1–L3, run the checks below and report mandatory gaps. Unknown impact selects L3 with `uncertain:true`. |
| `node tools/harness/run.mjs --case focus-logic` | F0/F1: audit, all Web unit tests under src (including generated navigation graphs, session recovery and cache policy), and native input policy. No browser, package or playback. |
| `node tools/harness/run.mjs --module focus` | No registration. Audit Web scopes and playback XAML, run Web unit cases, real browser paths, layout, simulated gamepad and native policy checks. |
| `node tools/harness/run.mjs --module native` | Run loopback media transport tests and the isolated PlaybackQuality matrix, with strict report validation **and** per-case outcomes. No package activation. |
| `node tools/harness/run.mjs --emby-lab` | [Initialize once per worktree](../../docs/qa/local-emby-lab.md). Compare file and real local Emby playback under controlled HTTP faults. Starts and stops a private server, without the installed app or its credentials. |
| `node tools/harness/run.mjs --emby-lab --lab-profile=soak --lab-seconds=600` | Pin a 600 s clip for repeated interruptions and memory tracking. Use `--lab-profile=burst --lab-seconds=30` for a short diagnostic. |
| `node tools/harness/run.mjs --emby-lab --lab-reader=both --lab-repeat=3` | Rotate the launch order of matched Windows and FFmpeg trials. Inspect `timeline.html` and `statistics.json` in this run's folder. |
| `node tools/harness/emby-compare.mjs <reference-run> <candidate-run>` | Revalidate both sets, then compare matched trials. Does not write application baselines. |
| `node tools/harness/run.mjs --full` | L3 including both scopes, installed package, injected faults, SDR/HDR controls and pinned SDR/HDR/DV5 attempts. Also used by CutoverCheck. |
| `node tools/harness/fixture.mjs normal` | Rerun one synthetic scenario after building the observer. Alternatives: navigation, freeze, mute, late. |
| `node tools/harness/fixture.mjs controls` | Verify pause, merged seeks, hold/cancel, actual session POST positions and detail re-entry on the numbered clip. Compare the second start against the stop, advancing audio/video clocks and independently decoded frame numbers. Requires a rebuilt observer. |
| `node --test tools/harness/*.test.mjs` | Check detectors, coverage, evidence identity, failure policy and baseline decisions without opening Noira. |
| `node tools/harness/discover.mjs` | Explicit, one-time, read-only real catalog query. No streams or watch updates. Stops if a local selection already exists. |

The native matrix runs separate FFmpeg and Windows demux recovery challenges.
Only the headless test build routes the loopback fixture through the Windows
reader (`windows-loopback-avio`). It must resume at the cut offset with a matching
If-Range after three forced disconnects, show measured reads and bounded recovery,
and render again. This is not a successful HTTPS connection or packaged playback.
The separate transport test rejects an untrusted certificate, checks capped 206
responses and changes of representation, and compares the recovered bytes.
Neither test installs a CA or disables certificate validation.

`deep-resume` is a required native extra, not a separate acceptance path. A
generated 20-minute H.264/E-AC-3 MKV is opened at zero and at 18:59 through
Windows loopback AVIO. The server stalls a cue request, target headers or
the target body, then checks the exact retried offset and If-Range. A playback
seek is tested against the same fault. A permanent stall, changed version or
missing strong validator during a stall must fail before graph-open completes.
Trickling 1 KiB every 450 ms must not reset the landing deadline;
process timeout never counts as rejection. The 4 MiB ceiling is specific to
this synthetic clip (startup seek + first render pass), not a universal
bitrate limit. The helper reports native graph timing and A/V progression,
not a packaged app or an independent display capture.

The controls and remote detectors measure `resumeToSampleMs` from
`replay-request` to the first 500 ms playback clock sample. Limits are 3 s
for the numbered local fixture and 8 s for the remote attempt, including the
sample interval. A late sample fails even when subsequent clocks and captured
frames match. Missing evidence cannot pass. This measurement is not the
precise time at which a frame reached the display.

The native extras also run `mkv-recovery` on a generated H.264/AAC Matroska
clip with an independent local Range server. It checks both the start and
middle of the same video packet. File, clean and paced controls must advance,
and both cuts must resume from the exact next byte in one validated reconnect.
The eight-second 24 fps replay needs at least 188 frames, both clocks past
7.8 s and a maximum gap of 160 ms. A final freeze fails even if the helper exits zero
and the server has served a valid 206. Inspect the `mkv-<run>` directory in
the isolated native output. This test needs no Emby installation or user media.
For the same generator behind real Emby, see the lab's `-Synthetic` option.

`store-upstream-inputs` reads the candidate MSIX and the pinned NuGet archive
directly. It checks the FFmpeg revision, DLL bytes and configuration, submodule
revisions, archive hashes, and license texts. Its local review tar file contains
the build project, selected dependencies, Git tree and a manifest named by MSIX
SHA-256. Reassemble for inspection by stripping each source archive's outer
directory at its manifest `path` relative to the build project. The scripts are
not executed. A missing cache yields unverified; a mismatch fails. This is
not publisher patch attestation, a public source offer, or Store clearance.
| `node tools/harness/discover.mjs hdr 40` | Query one page of unplayed movies, at the supplied offset. Hints only; inspect actual decoder evidence before accepting a title. |
| `node tools/harness/run.mjs --case remote-hdr --target qa` | Run one real HDR slot. Use `remote-base` or `remote-dv5` for SDR or pure DV5. |
| `node tools/harness/fixture.mjs hdr` | Run the numbered PQ/BT.2020 10-bit HEVC fixture and check the DXGI pipeline as well as the external markers. |

The aggregate command returns **2** for incomplete acceptance, **1** on
diagnostic failure, and **0** only when the requested scope passes. Inspect
`acceptance` for the whole app: `--case focus-logic`, `--module focus` and `--module native` cannot approve it. Single-scenario
exit 0 means only that the diagnostic or negative control behaved as expected.
Never convert it into release approval. Check the top-level JSON first, then
inspect individual run IDs in `artifacts/harness`. A navigation error before
`navigated` did not reach first frame. The play-click receipt can arrive
after the native bridge because ExecuteScriptAsync returns asynchronously.

## Evidence boundary

- Playwright serves a fresh isolated source build in Edge or the selected Chromium browser. The installed package
  is fingerprinted separately (EXE, native DLL and every WebCode file). A Web
  mismatch or source changes while running prevent acceptance. Package matching
  alone does not establish a native build's source provenance.
- See the [focus maintenance contract](../../docs/qa/design-conformance-checklist.md).
  `focus-change-contract` runs with F0/F1. It compares the working tree (including
  staged and untracked files) to HEAD, or HEAD to its first parent on a clean
  checkout. For a multi-commit change set, set `NOIRA_INTERACTION_BASE` to the
  pre-change revision. Inspect `progress.json` for the resolved base, changed
  journeys and missing assertions. Diff checks are conservative signals, not
  proof that new expectations match the design. F2 also requires observed
  first-column Left attempts for every registered poster grid.
  Application runs always include F0/F1. Web, app, input, harness, unknown
  changes and full runs also select F2. Skipping F2 does not skip required
  playback checks. The browser independently predicts rail and grid destinations from
  pre-input rectangles and keeps exact product journeys as separate assertions.
  The focus-policy receipt reports pure TypeScript tests separately from
  no-layout App route handoffs (jsdom); both are included in the Web total.
  A pass requires the historical refresh, removal, retry, favorites and search
  regressions. Native checks include transport, drawer and manual entry policy.
  Inspect `<run>/focus.json` and failed-path screenshots for each exact input,
  expected/actual key, active scope, visibility, highlighter and modal containment.
  Layout probes using pointer setup are not directional evidence. Native policy
  tests do not observe the running XAML controls. No Xbox device is implied.
- Synthetic Debug activation uses an in-memory dummy session with a loopback-only HTTP
  fixture. A fixed DOM driver clicks the actual card and details button;
  it does not simulate pointer coordinates or test gamepad routing.
  Return uses the native frame stack, checks restored Web focus, then sends
  one Right press/release through the host input adapter. It expects Restart
  when offered, otherwise Favorite. This does not validate a physical controller.
- The native counters and out-of-process Windows Graphics Capture / WASAPI
  observer are separate. The observer cross-checks two inverse rows of a generated
  640×360 30 fps Gray-code clip and a 997 Hz tone with a short quiet interval
  each second. It records no raw pixels or audio. Only a central ten-second
  region is evaluated. The thresholds are smoke-test bounds, not calibrated
  quality targets. Capture gaps, invalid timing and missing markers cannot pass.
- Navigation is injected in the Debug dispatcher; other negative controls
  change the sample itself, not the decoder. Do not attribute an injected
  source fault to Noira. The same detector is used for the normal control.
- Discovery uses the integration app session by default or a one-time login with `--target qa`. Candidates
  stay in ignored `.private/harness/`. With authorization for watch-state changes,
  use `node tools/harness/discover.mjs hdr 40 --target qa` to query one page, then
  pin an approved choice with `node tools/harness/discover.mjs --pin hdr hdr-40 0`
  (slot name sdr, hdr or dv, candidate file stem, zero-based index). Pinning does not play media.
  Existing slots cannot be replaced by that command. The normal session API
  reports progress. Progress receipts and interrupted attempts are scoped to the
  pinned item and source. QA includes the main address and username in the local
  digest to isolate test accounts from each other and from the saved session.
  For a saved sign-in the isolated package also checks its own record of
  the account, item, source and exact clock at the previous replay or interrupted
  seek. Only opaque digests are stored in its local settings. An old receipt
  without an owner cannot authorize a nonzero restart.
  The next run accepts zero progress or a match within two
  seconds of the previous test's last audio clock and restarts the same excerpt.
  For a QA route run blocked by existing progress, get the operator's explicit
  permission to continue. Set `NOIRA_CONTINUE_ATTEMPT` to that blocked attempt's
  32-digit hexadecimal ID for `--case playback-route --target qa` only. The
  runner verifies the account, item and source. The app requires the exact
  observed position on the first run. It starts there and verifies the first
  live clock. Repeat runs use a separate progress receipt and performance
  profile for that excerpt. Do not edit the pin or manufacture a stop receipt.
  If a test was killed while seeking and left a different server position, an
  operator may pass NOIRA_INTERRUPTED_ATTEMPT with that exact run ID for a
  single remote invocation. This requires the same pinned slot, a seek timeout
  within 30 minutes and a measured pre-seek audio clock. The host still rejects
  a server mismatch over two seconds. A failed test is never promoted.
  Never reset history or automatically rotate titles. The aggregate runner
  uses configured slots; use `--local-only` to avoid all real playback.
- The local PQ control also samples the black and nominal 1,000-nit marker
  from a separate FP16 Windows Graphics Capture session. The expected green
  channel is about 12.5 in scRGB. This measures compositor headroom, not
  panel brightness. Build it with `tools\harness\build-observer.cmd pq`.
- Real evidence contains no media, URLs, account or catalog identifiers.
  The observer hashes two central scanlines and computes process-only audio RMS.
  This checks changing imagery and audible samples, not exact natural-content
  lip sync or panel luminance. Capture gaps and prolonged still scenes can
  yield unverified results. HDR requires PQ/BT.2020 source, active HDR, a
  10-bit PQ swap chain and validated PQ video processor conversion at every
  sample. Dolby Vision with an HDR10 base is **not** native DV rendering.
- Remote pause/resume check GamepadA, transient pause feedback and the persistent
  badge. Two right taps followed by one left tap must produce exactly one
  delayed native seek (+10 s). These require page-level input receipts, in addition
  to progress, landing, first presentation and independent output. This exercises
  the page handler, not the OS keyboard pump. The 185-second observer window
  covers two network opens. A native seek taking over 2 seconds (command
  or first presentation) fails independently of the landing and resume result. Old direct calls are insufficient.
  A selector or launch failure before playback supplies no HDR/SDR quality verdict.
  If the app returned to the login form, distinguish a server rejection
  (`session-rejected-401`) from no saved sign-in (`sign-in-required`).
  Both fail the run. Check the selected integration session or QA configuration. Do not rotate pinned slots.
- For valid remote runs the gap/drop policy persists three distinct comparable
  attempts per package, machine, slot, stream, display and policy revision in
  `artifacts/harness/baselines`. Only a stable initial sample set or unambiguously
  better set can promote. Minor regressions warn; a major outlier requires a
  repeat and two confirm failure. Absolute failures cannot be promoted. These
  are diagnostic limits, not a calibration for all media or a release baseline.
- The opt-in Emby lab covers the headless Windows reader and static streams.
  The local server, HTTP faults and native samples cannot prove packaged recovery.
  Packaged checks require their own actual application attempts. Physical input and Xbox results remain device-specific. No substitute is accepted:
  the loopback fixture is not Emby Server, scripted methods cannot prove input,
  and headless scenarios cannot prove compositor output. See the
  [capability inventory](../../docs/qa/playback-core-quality-validation.md).
