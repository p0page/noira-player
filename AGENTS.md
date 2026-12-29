# Noira development rules

## Worktrees and reviews

- Keep the primary checkout on `main`. Fetch `origin` and start each task from `origin/main` in one linked worktree under the primary checkout’s ignored `.worktrees/<task>`. Check `git worktree list` first. Reuse the task’s worktree across sessions. Do not create sibling checkouts, nested repositories or extra clones.
- Name new branches `<type>/<short-kebab-case-description>`. Use a conventional prefix such as `feat/`, `fix/`, `docs/`, `test/`, `refactor/`, `perf/`, `build/`, `ci/` or `chore/`. Never prefix a branch with `codex/`.
- Review the diff and test results yourself and obtain an independent review before merging. Push only the task branch and use a pull request into `main`. Resolve review findings and required checks. Never push directly to `main`, force-update it or bypass protection.
- After confirming the merge on GitHub, fast-forward the clean primary checkout. Keep the task worktree until the user explicitly says the task is finished or authorizes cleanup. A passing test, commit or merged PR alone does not authorize removal.
- Once authorized, check for unmerged commits, local changes, untracked and ignored files, active processes and installed app layouts. Preserve unique work and evidence locally. If ownership or safety is unclear, leave the worktree intact and report the blocker. Otherwise remove only that task’s worktree with `git worktree remove` and verify the remaining list. No second confirmation is needed.
- For temporary research checkouts, keep reusable findings and links pinned to upstream revisions in the relevant guide. After verifying the references and checking for unique local work, clean up redundant source copies and archives within the authorized scope.

## Shared contracts

- Define WebBridge messages and shared Emby data in `contracts/` before adding a second consumer. Register operations and responses in `contracts/manifest.json`. Run `node tools/contracts/run.mjs generate` and commit schemas, generated C# and TypeScript, adapters and redacted fixtures together. Never hand-edit generated code or rewrite compatibility expectations to pass tests.
- Use the typed bridge and Emby adapters. Keep authorization, query policy, playback decisions, UI state and input handling in their existing owners. Follow the [development workflow](docs/development-workflow.md) and [interaction checks](docs/qa/design-conformance-checklist.md) for affected surfaces.

## Verification

- Start with `node tools/harness/run.mjs --plan`. Select affected cases from the [harness guide](tools/harness/README.md). Keep performance benchmarks separate from regression results. Distinguish simulation, real hardware and unverified coverage. For contracts, install Web dependencies and run `node tools/contracts/run.mjs check --web` and `node --test tools/contracts/guard.test.mjs`.
- For every UI change, run the relevant tests and personally open and inspect [screenshots of the rendered change](docs/qa/design-conformance-checklist.md#ui-变更完成条件) against the intended result. Cover at least the scenarios likely to change visibly, including affected uses of shared components. You need not capture every branch. Report what you saw and where. If screenshots are unavailable, mark visual verification incomplete. Passing tests or saving images alone cannot establish visual correctness.
- Only `readAccount()` in `tools/emby.mjs` reads [Emby QA](docs/qa/private/README.md) credentials. Point `NOIRA_QA_CONFIG` at the primary checkout’s ignored `.private/emby-qa.json` from a linked worktree. Never inspect, print, copy or commit secrets, signed URLs or private server data. If missing, ask for local setup. Never request credentials in chat or switch targets on failure.
- Real playback changes viewing progress. Use the verified installed Release package, external UI Automation and read-only diagnostics. For authorized testing or updates, check the target Noira app's foreground, running and playback state. A resident process alone does not mean the app is in use. Close an idle or suspended Noira instance as needed without waiting for the user. Preserve active playback and application data. Do not install a separate QA package or substitute a Debug host. Keep DV5 enabled unless explicitly testing the review contingency.
