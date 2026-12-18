# AGENTS.md

零屿笔记 / ZeroIsle Notes. React Native 0.75.5 app + Django 4.2 backend + a **separate** admin system
(`admin_system/`, its own Django project + CRA React app). Docs and UI copy are Chinese; keep them that way.

## Layout: three independent stacks

| Path | What it is | How to verify |
|---|---|---|
| `src/`, `index.js`, `android/`, `ios/` | RN app (`index.js` → `src/App.js` → `src/navigation/AppNavigator.js`) | Jest, ESLint, bundle |
| `backend/` | Main REST API (Django project `backend/backend/`, apps at `backend/<app>/`) | pytest from repo root |
| `admin_system/backend`, `admin_system/frontend` | Admin console; **not** imported by the RN app | own pytest / `react-scripts` |

`web/` is a static marketing page; `electron/` wraps a `web-build/` output. Neither is part of app builds.

## Commands (verified on macOS)

Python: Conda env `ZeroIsle` at `/opt/anaconda3/envs/ZeroIsle`. Use that interpreter directly; do not use
system Python or a repo `.venv`. Always pass `-X utf8`.

```bash
export PATH=/opt/anaconda3/envs/ZeroIsle/bin:$PATH

# main backend — MUST run from repo root (pytest.ini pins backend.settings.testing + pythonpath).
python -X utf8 -m pytest -q                    # only backend/tests (fast gate)
python -X utf8 -m pytest -q backend/notes/tests # per-app suites live here, not under backend/tests
```

- Run pytest **from the repo root**, not from `backend/`. CI uses `working-directory: backend`, but that clone has
  no untracked dumps; locally `cd backend` collects `backend/test_output*.txt` logs and dies with
  `UnicodeDecodeError` (24 collection errors, 380 collected). The root `pytest.ini` is what makes the root run work.
- Root `pytest.ini` `testpaths = backend/tests`, so a bare root run only covers ~23 tests. Module suites under
  `backend/<app>/tests/` must be named explicitly (`backend/notes/tests`, `backend/users/tests`, `backend/sync/tests`).
- Do **not** combine `backend/tests/test_enhanced_search.py` with other suites in one pytest invocation: its
  `setUp` calls `mongoengine.disconnect_all()` and reconnects to db `test_db`, so later tests see the wrong database
  (notes tag/serializer tests then fail with missing data). Run it separately, or that file last.
- Likewise run each `backend/<app>/tests` suite in its **own** pytest invocation. Sharing one mongomock process across
  apps leaks users/indexes and produces dozens of unrelated failures; individually they pass (2026-12 verified).
  `backend/conftest.py` installs the UUID shim, but does not reset collections between apps.

```bash
# admin backoffice — MUST run inside admin_system/backend (own pytest.ini, admin_backend.settings)
cd admin_system/backend && python -X utf8 -m pytest   # 496 passed, ~3 min
```

```bash
# RN app — no node/npm on the default PATH; export Homebrew first
export PATH=/opt/homebrew/bin:$PATH

npm run lint              # = eslint . (root only, see the ignore note below)
npm run bundle:verify     # the exact CI bundle check
npm run test:e2e:jest     # Detox specs via e2e/jest.config.js
npm test                  # plain `jest`; NOT CI-like, add flags for that

node node_modules/jest/bin/jest.js --runInBand --watch=false --ci   # 100 suites / 985 tests (~100s)
node node_modules/jest/bin/jest.js src/tests/minimal.test.js --watch=false   # single file
node scripts/check_native_command_reachability.mjs   # handwriting protocol gate, see below
```

Root `jest.config.js` has **no** `roots` restriction, so it also collects `admin_system/frontend/src/__tests__` —
admin frontend tests show up in the RN run. Jest ignores `e2e/` (Detox, separate `e2e/jest.config.js`), but
ESLint still lints it via the `e2e/**/*.js` override that declares the `by`/`device`/`element` globals.
`.eslintignore` excludes `admin_system/`, `backend/` and `web/`, so root `npm run lint` says nothing about those
stacks — lint them with their own toolchains.

## Environment gotchas

- `node`/`npm`/`yarn` are not on the default shell PATH here; Homebrew Node lives at `/opt/homebrew/bin/node`
  (v22). There is no root `package-lock.json`; `yarn.lock` is canonical. Clean install:
  `npm install --registry=https://registry.npmmirror.com --legacy-peer-deps`.
- CI installs with `yarn install --frozen-lockfile`, so any `package.json` dependency change must also update
  `yarn.lock` (run `npx yarn` / install yarn once) or the frontend-build job fails before tests run.
- `postinstall` runs `npx jetify && node patch-bcrypt.js && node node_modules/patch-package/index.js`.
  Skipping it leaves `react-native-bcrypt` unpatched and the `patches/` (react-native-voice, skia, detox) unapplied.
- Android/iOS native modules are hand-written and registered manually (`android/app/src/main/java/com/zeroisle_notes/`,
  `ios/NativePDFView`, `ios/NativeInfiniteCanvasView`, …). New native module = edit `ZeroIsleNotesPackage.java` /
  the Xcode project too; `react-native.config.js` autolinking will not find them.
- `metro.config.js` blocklists `backend/`, `admin_system/`, `docs/`, `e2e/`, `web/`, `ios/`, `android/` and root-level
  `*.png|*.xml|*.log`. JS placed there silently never reaches the bundle. It also aliases `fs` → `react-native-fs`
  and stubs Node core modules; keep Node-only APIs out of `src/`.
- The RN app expects the main API at `http://127.0.0.1:8001` (`src/config/index.js`), overridable via
  `ZEROISLE_API_URL` or `ZEROISLE_API_HOST`/`ZEROISLE_API_PORT`. The admin frontend expects its API at
  `http://localhost:8000/api` (`REACT_APP_API_BASE_URL`, `admin_system/frontend/src/config.js`) — a different
  server on a different port. When a request 404s or hits the wrong data, confirm which backend is running.

## Native command channel (high-risk area)

JS → native handwriting/canvas commands are routed through `src/config/nativeCommandMap.js`
(`HANDWRITING_PROTOCOL_COMMANDS` + per-surface `LEGACY_ALIASES`) to three native surfaces: `NativePDFView`,
`NativePagedNoteView`, `NativeInfiniteCanvasView`.

- On iOS the reachable commands are the **`RCT_EXPORT_METHOD` names**, in declaration order —
  `constantsToExport`'s `Commands` dict is overwritten by RN and is dead code. A visually complete command table
  once produced only 5 working commands because of this.
- Any change to a command name must update the JS alias table, both native platforms, and pass
  `node scripts/check_native_command_reachability.mjs` (currently 24/24 per surface on both platforms).

## Backend conventions

- Responses use the envelope `{code, message, data}`; error codes are `backend/common/error_codes.py`
  (1xxx auth, 2xxx resource, 3xxx business, 5xxx server). Don't return bare DRF payloads from new views.
- Mongo via MongoEngine (`backend/*/mongodb_models/`), not Django ORM. Settings are split:
  `DJANGO_ENV` selects `backend/backend/settings/{development,testing,production}.py` (default `development`).
- DB env naming: **`MONGO_DB_NAME` is the current name, `MONGO_DB` is deprecated-but-supported** (fallback + warning
  in `settings/base.py`). Both backends now default to db `ZeroIsle_Notes` (`MONGO_DB_NAME` takes precedence in both);
  if the two stacks still seem to see different data, check for a stale `MONGO_DB`/`.env` override or a different
  `MONGO_URI`.
- `DJANGO_ENV=testing` uses mongomock and unmounts `common.middleware.*`, including `DevAuthMiddleware`. A dev token
  proves nothing about real auth; only `DJANGO_ENV=development` loads dev login.

## API endpoint contract (common source of "works in tests, 404 in prod")

Two endpoint tables exist and drift:
- `src/config/api.js` — relative paths, correct style.
- `src/constants/api.js` — historically absolute `/api/v1/...`; consumed only by `notesApi.js`,
  `searchApi.js`, `knowledgeGraphApi.js`.

Rules that are easy to get wrong:
- `apiClient`/`services/config.js` baseURL is `${API_URL}/api/v1`. A path starting with `/api/v1/`
  becomes `/api/v1/api/v1/...` (axios `combineURLs`) → 404. **Never put `/api/v1` in a path.**
- The backend mounts `notes.urls` at `api/v1/notes/` **and** the router registers resource `notes`, so notes
  are at `/api/v1/notes/notes/`. Same doubling for reminders: `/api/v1/reminders/reminders/`. `/api/v1/notes/`
  hits the DRF router root (returns a link dict, not data).
- `src/constants/api.js` must keep every key the three services reference; a missing key makes
  `API_ENDPOINTS.X.Y` undefined and `instance.get(undefined)` throws.
- `apiClient` returns the **payload** for normal responses (a bare array/object), but returns the
  axios response for `{code,message,data}` envelopes. Never assume `response.data`; use
  `unwrapResponse` from `src/services/api/unwrapResponse.js` (axios response = has `config` and a
  numeric `status`). Assuming `.data` silently yields `undefined` (empty lists, undefined fields).
  `error.response.data` is different and stays as-is.

Gate (do this after any endpoint/service change):
```bash
python -X utf8 scripts/api_contract.py                                  # resolve every client path
python -X utf8 -m pytest -q backend/tests/test_api_contract.py          # ratchet vs baseline
```
Known gaps live in `backend/tests/api_contract_baseline.json` (currently 0 miss + 1 `root_only` false positive)
— adding unreachable endpoints fails the test; fix paths, then `--update-baseline` to shrink it. Full defect ledger: `docs/API契约缺陷池.md`.

The gate also checks HTTP **method**: a path that resolves to a DRF action with only `put` is reported as
`METHOD` when the client calls `.patch(...)`, and router detail routes shadowing fixed paths (e.g.
`speakers/merge/` swallowed by `speakers/<pk>/`) are caught the same way. Resolve only proves the path exists.

When auditing "is this feature real?": a green unit test that asserts a URL string proves nothing. Fallbacks
that `catch` and return `{success:true}` hide 404s/500s. `tagApi` now rethrows whenever online and only falls
back to the local adapter offline; treat any remaining unconditional local-success fallback as broken.

## Admin system caveats (read before touching it)

- `admin_system/backend/admin_backend/settings.py` uses `DATABASES ENGINE = django.db.backends.dummy`, so
  `manage.py migrate` / `createsuperuser` / `authenticate()` cannot work. The auth chain is documented as broken in
  `docs/管理后台宿主与鉴权隔离评估.md`; the README's migrate instructions are stale.
- Its `conftest.py` deliberately rebinds `mongoengine.connect` to mongomock **before** settings import, because
  settings connects at import time and would otherwise block ~30s on a missing mongod. Preserve that ordering.
- Admin frontend builds with `CI=false` in CI on purpose: CRA turns pre-existing ESLint warnings into errors.

## Secrets & release safety

- Never commit `.env*` (except `*.env.example`), `*.keystore`, `*.jks`, `*.p12`, `google-services.json`.
  CI (`security-scan` job) greps tracked files and fails on hardcoded `mongodb+srv://user:pass@`.
- Dev passwords only via `ZEROISLE_DEV_PASSWORD` (client) / `ZEROISLE_DEV_USER_PASSWORD` (backend middleware).
  Never in code, docs, screenshots, logs, or test fixtures.
- Release builds must not enable dev-skip-login or dev auto-login (`__DEV__`-gated in `src/config/index.js`).

## Docs are the control plane — keep them in sync

`docs/DOC_GAP_TRACKER.md` is the single gap ledger (32 tracked GAP-* entries); other docs must reference its
GAP IDs rather than restate status. When closing work, update in the same change: `docs/开发记录.md`,
`docs/测试证据索引.md`, `docs/风险与阻塞清单.md`, `docs/发布门禁报告.md`, and the relevant matrix
(`docs/上线验收矩阵.md`, `docs/页面能力矩阵.md`). Release gate is currently `NOT_READY`; don't claim release readiness.

- `docs/开发与测试总控提示词.md` is the round entry prompt; `docs/当前开发指引.md` holds the current
  environment/device口径. Read both before a new round.
- Markdown in `docs/` must be strict UTF-8 without BOM. `scripts/tools/check-doc-encoding.ps1` enforces it but is
  PowerShell and defaults to `D:\ZeroIsle_Notes\docs`, so on macOS pass `-DocsPath` explicitly or check with
  `python -c "open(p,encoding='utf-8').read()"`.
- Device evidence goes to `.local/android-evidence/` (git-ignored). Capture with
  `node scripts/android/capture_emulator_round.js --round <name> [--tap testID:x] [--assert a,b]`.
  Emulator results must be labelled `PASS_FOR_EMULATOR`; only Android tablet hardware counts as final acceptance.

## Working rules

- Do not run `git reset --hard`, `git clean`, or force-overwrite; the working tree carries uncommitted user work.
- Work lands on `main` via `feature/*` branches (see `git log`), not direct pushes of untested changes.
- Prettier: `singleQuote`, `bracketSpacing: false`, `trailingComma: 'all'`, `arrowParens: 'avoid'`.
  ESLint keeps `no-unused-vars` active on purpose; ~1200 warnings are known debt and must not be "fixed" wholesale.
