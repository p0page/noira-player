# Noira Windows harness

Run from the repository root with Node 24, PowerShell 7, Edge, FFmpeg, the
Windows SDK and MSVC x64. Use an interactive Windows desktop with process
loopback support (build 20348+). Build and register the Debug NativeAOT
application with the existing UWP scripts first. The harness refuses a warm
Noira process. Do not interrupt a user's active session. Keep the window
visible and at a fixed size. A short test tone is audible.

| Command | Scope |
| --- | --- |
| `node tools/harness/run.mjs --plan` | List coverage from tracked and untracked changes, without opening the app. |
| `node tools/harness/run.mjs --full` | Check the installed Web bundle, compile the observer, run negative controls and a clean synthetic playback. |
| `node tools/harness/fixture.mjs normal` | Rerun one synthetic scenario after building the observer. Alternatives: navigation, freeze, mute, late. |
| `node --test tools/harness/evaluate.test.mjs tools/harness/policy.test.mjs` | Check detectors, coverage, evidence identity, failure policy and baseline decisions without opening Noira. |
| `node tools/harness/discover.mjs` | Explicit, one-time, read-only real catalog query. No streams or watch updates. Stops if a local selection already exists. |
| `node tools/harness/discover.mjs hdr 40` | Query one page of unplayed movies, at the supplied offset. Hints only; inspect actual decoder evidence before accepting a title. |
| `node tools/harness/remote.mjs hdr` | Exercise the pinned real HDR version via search → card → details → native playback → pause/resume → +10 s seek → back. Also supports the pinned `sdr` and optional `dv` slots. |
| `node tools/harness/fixture.mjs hdr` | Run the numbered PQ/BT.2020 10-bit HEVC fixture and check the DXGI pipeline as well as the external markers. |

The aggregate command returns **2** for incomplete acceptance, **1** on
diagnostic failure, and reserves **0** for full acceptance. Single-scenario
exit 0 means only that the diagnostic or negative control behaved as expected.
Never convert it into release approval. Check the top-level JSON first, then
inspect individual run IDs in `artifacts/harness`. A navigation error before
`navigated` did not reach first frame. The play-click receipt can arrive
after the native bridge because ExecuteScriptAsync returns asynchronously.

## Evidence boundary

- Playwright serves the installed assets locally with signed-out auth bootstrap.
  It checks geometry in Edge, not credentials, the software keyboard, or Xbox.
- Synthetic Debug activation uses an in-memory dummy session with a loopback-only HTTP
  fixture. A fixed DOM driver clicks the actual card and details button;
  it does not simulate pointer coordinates or test gamepad routing.
  Return uses the native frame stack and checks the restored Web focus.
- The native counters and out-of-process Windows Graphics Capture / WASAPI
  observer are separate. The observer cross-checks two inverse rows of a generated
  640×360 30 fps Gray-code clip and a 997 Hz tone with a short quiet interval
  each second. It records no raw pixels or audio. Only a central ten-second
  region is evaluated. The thresholds are smoke-test bounds, not calibrated
  quality targets. Capture gaps, invalid timing and missing markers cannot pass.
- Navigation is injected in the Debug dispatcher; other negative controls
  change the sample itself, not the decoder. Do not attribute an injected
  source fault to Noira. The same detector is used for the normal control.
- Real discovery reads the existing app session inside Noira. Candidates
  stay in ignored `.private/harness/`. With authorization for watch-state changes,
  pin a slot once using e.g. `node tools/harness/remote.mjs hdr hdr-40 0`
  (candidate file stem, zero-based index). This starts playback immediately.
  Existing slots cannot be replaced by that command. The normal session API
  reports progress. The next run accepts zero progress or a match within two
  seconds of the previous test's last audio clock and restarts the same excerpt.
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
- Local Emby, deep interactions, calibrated
  baseline persistence, and Xbox still need integration. The current runner
  reports these cases missing, even when all diagnostic checks passed.
