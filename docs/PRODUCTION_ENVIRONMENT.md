# CLASSIFIRE environment reference

The full browser edition can start with no application-specific environment variables. Export settings into the server process environment before launch. Restart the server after changing them. Existing shell, installer and Python entry points read that environment directly. The blank [.env.example](../.env.example) is a reference for operators.

## Application settings

| Purpose | Variable | Requirement and default | Effect |
| --- | --- | --- | --- |
| Australian address lookup | `CLASSIFIRE_GNAF_URL` | Optional. With both G-NAF variables unset, the keyless national feature layer is used. | Base URL or existing `/suggest` endpoint of a compatible gnaf-autocomplete instance. Use HTTPS for a remote instance. Plain HTTP is supported on loopback. |
| Australian address lookup | `CLASSIFIRE_GNAF_API_KEY` | Optional. Required by providers that authenticate requests. | Sent in the server-side API key header. With only this variable set, the app uses the hosted gnaf-autocomplete endpoint. |
| Travel calculations | `CEASEFIRE_GOOGLE_MAPS_API_KEY` | Optional for startup. Required for a Google driving-route lookup. | Enables Google Routes on explicitly requested journeys. Restrict the key to the required API and keep it in the launching process environment. |
| Estimate driving distance and time | `OPENROUTESERVICE_API_KEY` | Optional provider override. | With this unset, Access & Travel uses G-NAF (Australia) or LINZ (New Zealand) for address coordinates and public FOSSGIS OSRM for driving distance and time. Setting the key selects HeiGIT geocoding and openrouteservice directions. |
| Calculator evidence | `CEASEFIRE_CALCULATOR_EVIDENCE_DIRECTORY` | Optional override for source runs. | Absolute path to reviewed calculator evidence. Calculators check the dataset identity and digest. The frozen edition uses its bundled evidence. The Windows packager takes an explicit `--calculator-evidence` input. |

## Operating system

| Variable | Requirement and default | Purpose |
| --- | --- | --- |
| `LOCALAPPDATA` | Required for the installed Windows desktop edition's default data directory. Normally supplied by Windows. Optional for source browser mode. | The desktop stores per-user state below this directory. The Windows launcher and forms PDF renderer also search it for installed software. |
| `USERPROFILE` | Optional for the Windows launcher's fallback runtime search. | Finds an existing per-user bundled Python when the launcher has not found a suitable installation elsewhere. |
| `PROGRAMFILES`, `PROGRAMFILES(X86)` | Optional Windows-provided paths. | Additional Edge and Chrome search locations when a forms PDF needs browser-assisted text shaping. |
| `SystemRoot` | Optional Windows-provided path. Defaults to the standard Windows directory. | Looks up installed CJK fonts for forms PDFs. |
| `XDG_CONFIG_HOME` | Optional on Linux. Defaults to `~/.config`. | Locates `user-dirs.dirs` for the downloads folder. `XDG_DOWNLOAD_DIR` is read from that file. |
| `PATH` | Normally supplied by the OS. | Enables executable discovery for the source launcher, CLI commands and browser-assisted PDF rendering. |

## Build, test and offline tools

| Variable | Requirement and default | Purpose |
| --- | --- | --- |
| `CEASEFIRE_BUILD_CONFIG` | Required by the PyInstaller spec. Set automatically by `scripts/build_windows.py`. | Path to its generated packaging configuration. |
| `RUNNER_TEMP` | Supplied by GitHub Actions for the Windows smoke build. | Temporary installer, frozen build, user-data and smoke-report paths. |
| `CEASEFIRE_PYTHON` | Optional. Most browser fixtures default to `python`. | Selects the Python interpreter for browser QA and fixture subprocesses. |
| `CEASEFIRE_BROWSER_EXECUTABLE`, `CEASEFIRE_BROWSER_PATH` | Optional, supported by individual browser tests. | Each points to the executable supported by that test. The default is Playwright's Chromium. |
| `CEASEFIRE_BROWSER_CHANNEL` | Optional for tests that accept a named browser channel. | Selects an installed Chromium channel for those tests. |
| `CEASEFIRE_BROWSER_OUTPUT` | Optional for tests that support it. | Overrides the test's default evidence/output directory. |
| `CEASEFIRE_COLUMNS_OUTPUT` | Optional for the schedule-columns browser test. | Selects a new evidence directory for that run. |
| `CEASEFIRE_CALLOUT_VIEWPORT` | Optional for the free-callouts browser test. | Selects its supported smaller viewport. The default is the larger test viewport. |
| `CEASEFIRE_QA_LIBRARY_SNAPSHOT` | Optional for browser library fixtures. | Uses a prepared workstation library snapshot in place of synthetic sample records. |
| `PROFILE_COMMERCIAL_EDITOR` | Optional, unset by default. | Enables extra browser profiling in the commercial-volume test. |
| `ESTIMATOR_WORKBOOK_DIR` | Optional. Required for the original-workbook extraction checks. | Directory of original private workbooks used for parity verification. |
| `ESTIMATOR_CALCULATOR_SOURCE_DIR` | Optional. Tests try the importer's default source directory. | Overrides the location of original calculator workbooks for parity verification. |
| `CLASSIFIRE_TRACKING_PDF` | Optional, unset by default. | Destination path for the PDF produced by the work-order tracking test. |
| `OPENPYXL_LXML` | Set by a pricing-workbook test subprocess. | Selects openpyxl's XML backend for the compatibility check. |
| `CODEX_THREAD_ID` | Required only for tools that validate the current checkpoint process against its owner. Provided by the tool host. | Used by the offline checkpoint and recovery tooling. |
| `PLAYWRIGHT_BROWSERS_PATH` | Optional Playwright setting. | Selects an existing browser cache when running browser tests. |
| `TMP`, `TEMP`, `TMPDIR` | Optional OS/tool settings. | For verification, choose a writable directory outside the checkout. Assessment fixtures exercise the same external-evidence boundary used in production. |
| `PYTHONPATH` | Optional interpreter setting for local verification. | Some test modules import neighbouring test helpers. For named unit-test runs include the checkout's `tests` directory. Standard discovery sets its own import path. |

## Storage, networking and access

The source server accepts `--database`, `--library-directory` and `--port`. By default it opens `.runtime/estimator.sqlite3`, uses `.runtime/reference-library` and listens on loopback port 8765. A separate local server port is suitable for QA. The loopback address in the launcher and desktop bridge is part of their security contract.

Complete the one-time administrator setup on the intended workstation before giving staff access. The application uses named Scheduler staff accounts and stores authentication and role data locally. The CLI and launchers use no database connection string, OAuth callback or environment-provided administrator credentials. See [local staff access](CRM.md#local-staff-access-and-signer-recovery).

The app uses public address and business-register services alongside local lookup data. The optional G-NAF and Google Routes connections above are the only application-managed provider environment settings. New Zealand's local address index and postal imports use file paths and CLI arguments. Browser PDF.js and Tesseract OCR assets are bundled for local use. Review the [production readiness report](PRODUCTION_READINESS.md) before choosing a release artifact.
