# dsh-new-session-fix

Fixes "clicking **+** after creating a workspace does not create a new session in that workspace" in DSH Desktop / dsh web. A host-side plugin (Node half only, no browser code).

## Background

- After creating a workspace, the flow lands you on the workspace's **auto-created blank session** (the *current* session).
- Clicking sidebar **+ / New Session** then hits `WorkspaceRuntime.connectWorkspace`'s blank-session reuse scan, which matches the *current* session itself (blank ∧ cwd match ∧ workspace member ∧ not archived) and returns it; `sessions.open(current)` is a no-op → **nothing happens**.
- The existing runtime spec only covered the "explicit → current-workspace → recent-workspace" targeting order, never the create-then-+ sequence, so it slipped through.

## The fix

The reuse predicate in `connectWorkspace` now requires `summary.id !== current`:

- The **current blank session is never the reuse hit** → New Session always mints a fresh one via `session.create`;
- Other *parked* blanks stay reusable (anti-pile behaviour and failed-prompt recovery are untouched).

Upstream change lives in `packages/client/runtime` (`workspaces/service.ts` + regression test + README).

## How it works (pure route shadow, nothing written to disk)

The plugin registers an **exact webserver route** for `/plugins/@deepseek-ai/dsh-client-runtime/client.js` (exact routes beat the `client-modules` `/plugins` prefix route) and serves the fixed bundle text to the browser:

1. Resolves the bundle path via `ctx.clientModules.clientPath('@deepseek-ai/dsh-client-runtime')` — the very file the official module route serves, so it adapts to any install layout;
2. Reads and inspects the text:
   - already contains the fix marker `summary.id !== current` (e.g. upstream later merged it) → **serve as-is**, the plugin becomes a no-op;
   - old buggy shape → applies one **deterministic text patch** (tsdown output keeps readable identifiers, byte-reproducible);
   - unrecognisable shape → logs a warning and serves untouched, **never breaks boot**;
3. Serves with `cache-control: no-cache`, so every page refresh gets the patched content.

## Install

```sh
# inside your profile dir (e.g. $DSH_HOME/profiles/web)
dsh plugin --profile web add /path/to/dsh-new-session-fix
```

or register this package directory as a plugin source for the profile and restart `dsh web`. It mounts at host startup — no build, no client bundle to compile.

## Verify

```sh
node test/patch.test.mjs
```

On startup the log prints one of:

- `patched <path> … (reuse rule excludes the current session)` — old bundle fixed and served;
- `<path> already contains the fix, serving as-is`;
- `bundle shape unrecognised …` — check whether your version is too old/new.

Browser check: open the GUI → create a workspace → click + → a brand-new session should appear immediately (not a silent no-op on the current blank).

## License

MIT