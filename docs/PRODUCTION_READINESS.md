# CLASSIFIRE production readiness

Reviewed 29 November 2026 for the full local browser edition and the separately packaged Windows standard edition.

## Deployment decision

The supported deployment is one trusted workstation, one CLASSIFIRE process and locally controlled storage. Treat an internet-facing or shared multi-tenant service as a separate design requiring approval. The server binds IPv4 loopback, opens native file dialogs, and keeps document capabilities and workspaces in memory. Reverse proxying the workstation server, changing its bind address or starting multiple workers would invalidate those assumptions.

The review branch is `feature/production-readiness-20261129`. Its starting checkout at `1cb01347a36fd17c5d23ab5746e91e9df96881a8` already had 551 modified tracked paths and 228 untracked status entries. The commit alone cannot reproduce the reviewed application. Release only from a reviewed, clean commit that includes the intended working changes, then record the exact archive digest and edition.

## Configuration

The full environment table covers runtime, build, testing and platform settings. A source install reads the process environment. The example file is a reference for the operator. [Environment reference](PRODUCTION_ENVIRONMENT.md) · [Example](../.env.example)

## Changes applied

| Area | Implementation and evidence |
| --- | --- |
| HTTP boundary | `estimator/server.py` applies a 15-second idle socket timeout before header parsing and adds loopback `GET /healthz`. Its structured access events identify the method, canonical route class and status. Tests in `tests/test_server.py` cover headers, privacy and access to protected data. |
| Dependency advisories | `requirements.txt`, `requirements-import.txt` and `requirements-desktop.txt` pin Pillow 13.0.0, pypdf 6.21.4 and build-only setuptools 84.1.0. `estimator/takeoff_image_worker.py` forwards the parser's safety budget when extracting exact inline-image bytes. The previous pins matched advisories. An exact-version review of 34 declared Python, JavaScript and bundled dependency entries found zero OSV matches after the updates on 29 November 2026. Repeat at release time. [OSV query method](https://google.github.io/osv.dev/post-v1-querybatch/) · [Pillow](https://pypi.org/project/Pillow/13.0.0/) · [pypdf](https://pypi.org/project/pypdf/6.21.4/) · [setuptools](https://pypi.org/project/setuptools/84.1.0/) |
| Release packaging | `scripts/build.py --release` builds from committed Git blobs only, checks the revision and clean working state, and emits the commit and archive digest. The builder excludes common private file types and links. `tests/test_takeoff_distribution.py` exercises publication boundaries and failure handling. `.gitignore` protects local environment overrides. |
| Documents | `static/documentation.css` and `tests/browser/document_controls.cjs` cover PDF and XLSX section headings. `static/index.html`, `static/theme.js`, the locale packs and `estimator/document_theme.py` expose six independent PDF palettes. Authored exports, reference exports and explicit form colours are covered by the theme, reference and PDF suites. |
| Spreadsheet exports | `estimator/pricing_workbook.py` applies the existing spreadsheet accent when exporting the standard pricing template and edited workbooks. Tests cover original default bytes, the configured colour, edited pricing and NZD round-trips. |
| Staff and editor workflows | `static/scheduler-only.html` and `static/theme.js` restore the theme helper needed by technician forms. The access journey covers opening a form and preserving its draft. Browser verification also caught an open register menu closing during a refresh and a low-contrast keyboard focus outline on light Estimate tabs. |
| Takeoff interactions | `static/takeoffs.js` preserves the exact original PDF anchor when a callout corner stays fixed during a resize. `static/takeoffs.css` keeps the inspector’s Add menu reachable on short screens. The regression journeys use disposable projects and cover saved geometry and PDF output. |

## Deployment

1. Choose the edition. Projects containing takeoffs require the full browser edition. Use a separate clean build directory and Python environment. The source edition requires Python 3.11 or newer. CI uses Python 3.12 and Node 22.
2. Back up the existing program, complete application data directory, reference library and all project folders with companion files. Close CLASSIFIRE first so SQLite databases, journals and file-based attachments form one consistent backup. Rehearse restoration to a separate account or directory and record the prior application and dependency versions.
3. For the full edition, install the pinned `requirements.txt` in the deployment environment and use `python scripts/build.py --release` from the clean release checkout. Review the archive file list and checksum before distributing it. Extract into a new program folder. Supply the intended external library/evidence explicitly and confirm access permissions for the workstation account. For standard Windows delivery use the separate installer procedure with reviewed seed, assessment evidence, official WebView2 installers and a verified compiler. [Windows installer guide](WINDOWS_INSTALLER.md)
4. Start one instance with `python -m estimator --database <database-path> --library-directory <library-directory>` or use the Windows launcher. Keep the default loopback binding, standard content-security policy and restrictive OS permissions on the data, backups and logs. Verify account setup and the intended roles on each workstation before handing it over.
5. Check `GET /healthz` on the configured local port. Then sign in as a representative user, open a copied project, calculate an estimate, save it, issue a PDF and reopen the copy. Check an expected library item and any optional address provider that the site uses. Liveness alone checks only HTTP service availability.

## Rollback

1. Stop the application and preserve a copy of the failed release's files and data for recovery. Reconcile new user work separately if anyone used the release.
2. Restore the previous application, dependency environment, libraries, all SQLite files and project folders with attachments from the same stopped backup. The source edition uses several databases, while individual projects and supporting evidence live separately.
3. Restart the previous version and check its signed-out session endpoint, sign-in, project read/save and a PDF export against a disposable project. Older versions can lack `/healthz`. Existing startup migration code can rebuild tables and set SQLite's schema version, so a binary downgrade alone is unsafe.

## Scope and operational findings

- The central HTTP handler validates Host and Origin and delegates to session and role checks. CRM binds applicable mutations to the active member. Scheduler endpoints enforce their own access rules. Existing permission checks distinguish roles, owned records and read/write operations. A local download capability permits access to a registered file for a limited time. Shared-host ownership and tenant isolation require a separate design review.
- Login attempts are limited per account. JSON writes reject unsupported transfer encoding and enforce size limits before reading the body. Unexpected errors return a generic response. Request logs omit query strings and download tokens. The source launcher writes request events to the console, while the desktop edition uses rotating logs.
- Background library indexing and native document processing use local resources. The threaded HTTP service has no global connection budget, and workbook calculations serialize behind a bounded queue. Use the existing overload response and Retry-After handling when diagnosing heavy concurrent calculations. Measure cold catalogue startup with the intended library on the target workstation.
- Some list and import paths scale with the number of records. Examples are the full quote list in `estimator/storage.py` and per-row contact lookups during import in `estimator/contacts.py`. Profile on a representative copy before proposing pagination, indexes, retention jobs or schema changes. Audit and login history need an operator retention decision.
- The pricing store opens a SQLite connection per operation with a ten-second busy timeout and closes it after the transaction. Project saves and CRM participant history already have targeted indexes. Test contention and slow list/import queries with representative data before choosing a database or schema change.
- Address and map requests have bounded parallelism and five-second upstream timeouts. Driving-route requests have a ten-second timeout. Test each configured provider and its fallback. Native dialogs, process-local state and local file permissions are part of the deployment contract. Restrict operator access to internal diagnostic logs, which may contain exception context.
- A literal and credential-pattern scan of first-party working files found no production credentials. A separate high-confidence signature scan of matching source, configuration and documentation changes in the 1,308 commits reachable from the starting HEAD returned zero matches. Those checks cannot establish that an arbitrary password, binary asset, separate branch or private seed is secret-free. Review the release file list and any supplied private content before distribution.

## Verification method

| Check | Command or evidence |
| --- | --- |
| Backend correctness lint | Ruff 0.17.6, `ruff check --no-cache --select E9,F63,F7,F82 estimator scripts`. Passed. The check caught an unbound legacy-reader name in `estimator/modern_root_profile_v2_adapter.py`. The adapter now uses the supplied reader namespace, preserving its existing lineage contract. |
| Backend types | mypy 2.4.1, `python -m mypy --python-version 3.12 --explicit-package-bases --ignore-missing-imports estimator scripts`, using the candidate Python environment for package discovery. Passed across 357 files. Corrections include validation of workbook XML input and isolated-worker module loading, plus annotations for heterogeneous calculator settings. No database schema changed. |
| Syntax | Compiled 802 Python source and test files in memory and ran Node 22 `--check` on 419 first-party JavaScript files. Both passed. |
| Python test suite | Ran all 406 `tests/test*.py` modules with `python -B -m unittest -v` and an external temporary directory. After the pricing workbook fix and a rerun against the original source workbooks, 4,490 tests passed and eight skipped. Six skips need Windows symlink privileges and two need the optional original estimate workbook directory. |
| Calculator source fidelity | The three workbooks in the default working folder differ from the source versions named by the packaged calculators. Pointing `ESTIMATOR_CALCULATOR_SOURCE_DIR` at the archived originals verified all three SHA-256 identities. All 14 workbook-catalogue tests then passed, including cell formulas, styles, caches and metadata. Confirm the intended version before replacing a calculator catalogue. |
| Browser integration | All 186 Playwright entrypoints listed in CI passed on disposable data across the initial run and targeted reruns. The initial sweep passed 121. The other 65 passed on recheck, including cases with corrected fixture setup, updated assertions for current workflows, or product fixes. Coverage included access roles, exact saved pricing and geometry, exports, keyboard navigation and narrow viewports. The Documents UI check exercised 30 layouts. |
| JavaScript and translations | All 442 top-level Node tests passed on both Node 22.23.5 (the CI major) and 24.22.3. The repository has no separate JavaScript type-check configuration. `python scripts/build_language_catalog.py --check` verified 5,387 messages across all 11 translations. |
| Package integrity and advisories | A fresh `npm ci` using the lockfile and `npm audit --json` reported zero advisories. `pip check` reported no broken requirements in the compatibility environment. The exact-version advisory scan also covered the bundled dependencies named above. |
| Approved image dependency upgrade | The focused image/PDF run covered 151 cases including one optional skip. Checks included image import, resizing, worker extraction and PDF illustrations. A linked/standalone invoice browser run verified claims, approvals, payments and issued PDFs. |
| Source distribution | Two consecutive strict builds from the same disposable verification commit produced byte-identical ZIPs. Verified archive integrity and started the extracted application with a disposable database. The HTTP check returned 200 for liveness and the signed-out session, and 401 for protected bootstrap data. A dirty checkout is rejected in release mode. |
| Windows standard compatibility | Built an unsigned synthetic-seed bundle with the pinned desktop dependencies and stock Windows x64 CPython 3.12.10. The unmodified executable passed all 17 native WebView2 checks. This verifies compatibility on the available stock interpreter. Select a maintained, patched build interpreter for release and repeat the native check. A separate build from the managed development interpreter lacked its vendor-specific OpenSSL data file and failed before the window opened. [Official Python Windows CI distributions](https://docs.python.org/3.12/using/windows.html#the-nuget-org-packages) |
| Machine setup | All integration work used disposable SQLite and project data. Place the QA temp directory outside the source tree so calculator evidence checks can exercise the production boundary. Use the pinned development requirements for Python tests and the package lock for browser tooling. |

## Manual launch gates

1. Select and review the exact source for distribution, commit it on the release branch, run the clean build there, record its SHA-256 and compare the delivered bytes. The large inherited working tree is unsuitable as release provenance.
2. Repeat tests on the intended OS, browser and patched Python runtime. Validate backup restoration and project read/write under the intended staff account. Use representative copies for realistic SQLite and project-library volumes.
3. For a Windows installer, obtain the approved private seed, assessment evidence, verified WebView2 installers, compiler and publisher signing arrangements. Verify the final setup executable, install/upgrade/uninstall and recovery on a clean machine. The synthetic native smoke uses different inputs.
4. Configure only the optional providers the site will use, restrict data and log permissions, and complete first-administrator setup on the trusted workstation. New public endpoints, OAuth deployment callbacks or schema migrations require a separate design and approval.

## Repeating verification

Run the following from a clean checkout with a dedicated Python environment. Use a temporary data directory outside the checkout. Where original workbook or calculator evidence checks are required, supply the corresponding directories in the environment reference.

1. Install the pinned test dependencies with `python -m pip install -r requirements-dev.txt` and `npm ci`. Run `python -m pip check` and `npm audit`.
2. Run `python -m unittest discover -s tests -v` and `python scripts/build_language_catalog.py --check`. Run the lint and mypy commands in the verification table. Ruff and mypy were run as isolated audit tools.
3. Use Node 22 for the JavaScript tests and Playwright Chromium for the browser journeys. The complete command lists are in the `verify` and `takeoff-browser` jobs in `.github/workflows/checks.yml`. That workflow also defines the separate Windows desktop job.
4. Run `python scripts/build.py --release` from the clean release checkout. Unzip into a fresh directory and repeat the workstation start, access and export checks under Deployment.
