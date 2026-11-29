# Architecture

## Shared PDF typography — 7 November 2026

All CLASSIFIRE-authored PDF text uses the four bundled static Montserrat faces
through `estimator/pdf_fonts.py`. Registration is shared, idempotent and locked;
paragraph bullets, canvas labels, report headers and drawing overlays use the
same family without replacing ReportLab's global defaults. Imported drawings,
cover sheets, manufacturer reports and previously issued PDFs retain their
original content and fonts. The desktop resource allowlist includes all four
faces so exports work offline in the frozen application.

The New estimate control is 42 by 42 CSS pixels at every breakpoint, scoped to
that control. Quote acceptance fields remain in saved data and the PDF but are
not rendered in the editor; commercial rates remain editable.

## PDF presentation and reusable SWMS people — 7 November 2026

Projects uses flat rows while the commercial document boards retain their Kanban
layout. Status is an accessible radio menu using the existing Document disclosure
behaviour; its trigger remains labelled Status. Search, sorting, estimate selection
and optimistic saved-file status checks are unchanged.

Quote PDFs use red grids, white labels on red detail/totals columns and ruled main
section headings. Terms retain their two-column text flow with the same company
header as preceding pages. These presentation changes apply to new exports only.

The application SWMS database stores reviewer and consultation defaults in
`swms_people_defaults`, with separate optimistic versions for each section.
Only name, position and validated signature graphics are copied. Explicit edits
persist these defaults; the first explicit statement Save can seed them from an
existing statement. Loading or restoring a project never writes shared defaults.
Existing statement snapshots remain authoritative for their own people. Pending
default writes and validation failures participate in navigation and save guards.
No passive-fire calculations, commercial totals or payroll rules change.

## Navigation, project identity and document refinements — 7 November 2026

Projects follows Home in the header and owns saved projects, Quotes, Work Orders
and Purchase Orders. Documents owns Documentation, SWMS and Certification. Its
first click opens a three-card hub; later clicks restore the last document page
visited in the current session. Projects and Documents keep independent memory.
Scheduler is a separate clock-icon destination. Cover-sheet settings retain their
existing IDs and persistence but now appear in Documentation.

`project_details.py` owns numbering preferences and the first-save journal in a
sibling `<application-database-stem>-project-details.sqlite3` database. New
projects receive a server-assigned reference (initially PN-00001) shared by all
their estimates. Prefix/start settings affect future projects. Existing and
imported references remain unchanged and read-only; an opened project's Save As
is a copy of the same project identity. Client suggestions come from the bounded
saved-project scan, including inactive estimates, while still allowing free text.
Allocation and file-writing acknowledgements are distinct so cancellation,
concurrent saves and lost replies cannot accidentally reuse an issued number.

Quote selection caches derivation only within its current editor, keyed by each
complete captured estimate. Changed estimates invalidate their own result; Save
and PDF generation still validate all selected inputs through the server.
Collapsed scope tables populate their cells when opened. Editable Schedule of
Rates and PDF-only acceptance fields are separate from Scheduler payroll settings and do
not affect the estimate or Quote totals. Terms use the supplied quotation's
two-column Montserrat layout and hanging clause labels without changing saved
wording or the company identity from Settings.

SWMS high-risk conditional tables are transcribed from the verified Dashpivot
template into `data/swms-high-risk.json`. Hidden branch edits remain saved.
Employee sign-off sections and template identifiers remain readable as legacy
data but are omitted from the editor and new PDFs. Site sign-off is retained.
Emergency response formatting follows the reference, with an overflow appendix
when user-entered text outgrows the flowchart boxes.

## Project estimates and commercial documents - 6 November 2026

A project can hold up to 50 named estimates. Each estimate owns its estimating
inputs, frozen pricing configuration, calculator inputs, Firestopping draft,
Takeoffs and project library drafts. The optional `estimates` collection and
`active_estimate_id` extend the portable project format. Top-level workspace
fields mirror the active estimate. Legacy projects open as one estimate.
Certificate history, document history and commercial documents belong to the
project. Save validates every estimate and preserves inactive evidence sessions.
Older save requests that omit a stored estimate or owned workspace are rejected.

`commercial_documents.py` maintains capability-bound Quote, Work Order and
Purchase Order drafts. Portable project snapshots retain these drafts. Existing
Documentation archives retain the issued PDFs. Optimistic versions guard edits,
and transactions allocate document numbers separately for each document type.
Repeated requests with the same request identity return the original PDF.
Portable number counters preserve the sequence after a project is restored.

`commercial_estimates.py` validates linked workspaces through the existing
project and calculation code. Quote unit prices use each selected estimate's
displayed Grand Total, rounded to two decimal places. Quantity times unit price
produces each line total. GST defaults to 10 percent, matching the supplied
quotation. Source fingerprints include the estimate name and canonical input
snapshot. Issuance rejects changed sources until the quote is saved again.
Quote scope tables reuse the Full Schedule column and cell projections. Quote
PDFs use A4 portrait schedules with all columns fitted within each page's width.
Schedule diagrams and report links remain attached to
their items. The existing standalone report builders retain their default page
formats. Totals follow the quote summary, before Schedule of Rates and Scope of
Works. Allowances and editable Terms and Conditions follow the schedules. Clause labels and definition names are
emphasised during PDF rendering, including for previously saved terms.

Estimate Outputs includes the Firestopping Schedule and Firestopping Breakdown
tabs. They use the current estimate's shared Firestopping state and existing
renderers, with independent tab selection in each workspace.

Rich text uses a restricted formatting vocabulary. Company details and ABN come
from Settings. Default terms are copied from the supplied quotation. Commercial
downloads bind both the workspace capability and saved-file capability to the
same project identity before writing a file.

## Scheduler — 5 November 2026

Scheduler includes a weekly schedule, team management, time entries and settings.
`scheduler.py` owns transactional SQLite records in a sibling
`<application-database-stem>-scheduler.sqlite3` database. The HTTP adapter reuses
the local application's Host, Origin and JSON checks. Local Scheduler accounts
use salted scrypt passwords and expiring server-side sessions delivered through
HttpOnly, SameSite cookies. Administrators manage members, shifts, settings and
time corrections. Workers see their own entries and published assignments.
At first launch the workstation requires a one-time administrator setup before
exposing project data. Returning staff sign in with their Scheduler credentials.
Administrators can reset other members' passwords. Recovery without a working
administrator account and remote multi-user hosting require a separate deployment design.

Clock events use server time, enforce one active entry per member, and preserve
raw timestamps. Manual entries reject overlaps. Versions prevent stale edits.
An audit trail retains record mutations, and entries retain their captured base
rate when a member's rate changes. Sydney local times are converted to UTC for
duration calculations. Ambiguous and nonexistent daylight-saving times require
an explicit valid offset.

The initial user-supplied and confirmed company rules apply the highest matching
multiplier once. Daily overtime is 1.5× after eight paid hours and 2× after ten.
Saturday is 1.5× for the first two hours and 2× thereafter. Sunday is 2×.
Weekly overtime is 1.5× after forty paid hours, with a Monday week start.
Shifts beginning from 13:00 to before 15:00 receive the afternoon 1.5× rate;
those beginning from 15:00 to before 23:00 receive the night 1.5× rate. These
shift rates continue for the whole shift as confirmed by the user. Paid breaks
count toward thresholds, and unpaid breaks are excluded. Rounding settings
affect calculated endpoints while preserving raw records. Gross pay is a
calculation from these company rules and the captured hourly rate.

Administrators can edit or add daily, weekly and time-window rules, including
days, thresholds, multipliers and pay-item labels. Calculations identify the
current settings version. Changing rules recalculates entries using the current
rule set while retaining original timestamps, captured base rates and the
settings audit history.

Break rules support member assignments, paid or unpaid time, automatic shift
thresholds, weekdays and repetition, plus manual minimum lengths and automatic
ending. Automatic thresholds use elapsed shift duration. Repeated middle-of-shift
breaks are spaced evenly across the completed shift. Each matching manual break
satisfies one automatic entitlement. Derived breaks remain separate from raw
clock evidence. Existing break choices start with automatic deductions disabled.
New or changed project assignments require Accepted status and default the
location to the project's Site Address. A custom location remains editable.

Location recording requires an explicit per-session choice and browser
permission. Submissions belong to the signed-in member's active clock entry,
and only that member may read their location history. Pins include timestamps
and accuracy, with a coordinate trail and individual street-map links. Browser
suspension, a closed tab or denied location permission can leave gaps. The
server does not infer locations from scheduled job addresses.

## Current architecture map — 5 October 2026

The calculation and pricing sections below retain their original decisions. The
current Takeoffs, physical drafts, companion evidence, capability-bound Save and
planned search/call-out extension are documented in
[Takeoffs architecture](docs/TAKEOFFS_ARCHITECTURE.md).
[ROADMAP.md](ROADMAP.md) separates delivered behaviour from planned features.
Publication and activation are established by current release receipts, not older
checkpoint prose. The local-server and immutable workbook boundaries still apply.

## Library illustrations in downloads - 31 October 2026

`ReferenceLibrary.asset()` remains the fingerprinted original-evidence reader,
including sources retained in `images_old`. `display_asset()` selects a registered,
visually reviewed replica when one exists and verifies both original and replica
bytes. Otherwise it returns the original. A published but missing or changed
replica fails explicitly rather than silently exporting an old image.
Technical item PDF/XLSX exports and Firestopping managed diagrams share this
selection. Firestopping item PDFs, schedule thumbnails and project draft captures
therefore use the current illustration. Saved custom and explicit unsaved item
images retain priority; explicit image removal remains authoritative. Thumbnail
caches include the selected image hash. This changes new exports only; stored
Documentation revision bytes and source evidence remain immutable.

## Verified starting point

GitHub `Slayde91/estimator` contained only README.md at `18d5058` (Initial commit). `C:\ESTIMATOR` contained the two workbooks and an Excel lock file, with no Git checkout or application files. A clean clone was created at `C:\ESTIMATOR\app`; source workbooks were preserved outside the repository. No local commits or divergent implementation existed to reconcile.

## Implementation decision

The initial architecture decision introduced a small local Python application with explicit calculation functions, JSON baseline data, SQLite persistence and a browser interface. The reason was to reproduce the workbook without Excel at runtime while keeping business rules independently testable and avoiding unnecessary dependencies.

Consequences: Python 3.11+ is required; there is no frontend bundler, server framework or remote service. The original Excel files are permanently imported rather than required at runtime. Later PDF and pricing-workbook extensions add the dependencies described below. The built-in HTTP server is intentionally restricted to a single local computer. Multi-user hosting would require a separate reviewed authentication/deployment design. Migration impact: initial application creation only; no user database existed. The initial SQLite schema was version 1; the workbook calculator extension below adds version 2.

## PDF reporting extension

Previous architecture: Calculator results and pricing snapshots existed in the local application, with a browser print view. The reporting extension adds server-generated PDF reports using ReportLab 4.4.9 and the user-supplied Ceasefire logo. The reason is to provide a downloadable branded document that retains the quote's calculation evidence and can be generated without a print dialog. PDF download is now the application report action; the separate Print UI action has been removed.

Consequences: install `requirements.txt` before running PDF generation; `requirements-dev.txt` adds pypdf for report inspection in tests. Report generation consumes existing calculated or stored results and does not change Calculator formulas. The original logo bitmap is packaged unchanged and scaled proportionally for presentation. Migration impact: no database schema change or quote rewrite is required.

`POST /api/quote-report` builds a report from captured current inputs and pricing without saving a quote. Edited saved quotes include their source quote ID so the server can preserve the original source hashes when pricing is unchanged. `GET /api/quotes/<id>/report.pdf` renders the stored quote's result and source lineage directly, so an unchanged saved report remains available after catalogue changes. The UI selects the saved endpoint only when a saved quote has no unsaved edits. It captures its request before awaiting the response, validates the PDF response and starts a file download through a temporary blob URL.

Both Estimator PDF routes use `CEASEFIRE-Estimate.pdf`; the browser uses the same
safe fallback when a valid filename is absent. Quote-only rendering omits Work
summary, the Material pricing and quantities heading/three paragraphs, the
masking-allowance explanation and the duplicate B12 Estimator notes subsection.
The measurements heading is NOTES. All financial tables, generated `result.notes`,
stored inputs and calculation errors remain. Shared PDF formatting helpers and
the separate calculator schedule/summary PDFs are unchanged.

## Portable project files and shared report identity

The existing estimate and calculator workflows remain separate local saves. A
versioned, values-only JSON project file combines one active estimate, its full
pricing snapshot and the three calculator input maps for transfer between users.
`estimator/project_file.py` validates the exchange; `POST /api/project/export`
captures supplied browser drafts and falls back to local saved/default inputs for
unopened calculators. `POST /api/project/import` returns validated new drafts and
field metadata. Neither endpoint writes SQLite or replaces global pricing.

Project files are limited to 256 MiB and reject duplicate fields, unsupported versions,
unexpected/calculated inputs, nonfinite values and mismatched calculator source
hashes. Imported files cannot nominate trusted reference exceptions. Results are
recalculated through the existing quote and calculator engines; imported quote
IDs and computed results are not accepted. The browser prepares all calculator
definitions before applying the replacement and rejects stale loads if any draft
changes during validation or confirmation. Imported drafts require ordinary
explicit saves to persist locally. No database migration or dependency is added.

The project bar shares the active estimate's Project No., Client and Site Address
with both PDF actions for each calculator. Requests capture those details with
the input snapshot. All PDF pages use the company contact header, and all PDF
families include the three identity labels. Source filename/hash footnotes are
omitted only from PDF presentation; internal lineage and XLSX contents remain.
The Steel (spray) summary additionally omits the two requested summary headings.

Whole-number entry applies only to the named Estimator fields: B4, B8, B9,
B15:B23, E15:E23, B26, B27, F27 and F28. B28 displays as currency. This is an
editing constraint, not a calculation or data migration: untouched historical
fractions remain exact, invalid edits block saves/downloads, and other quantities
retain their previous precision. Calculator settings choosers retain their
existing disclosure behavior with folder-tab presentation.

## Components

On Windows, `Start-Estimator.cmd` invokes the adjacent PowerShell launcher. It reuses a healthy local app or starts the existing server as a hidden, detached process, waits for readiness, and opens the browser. Runtime discovery checks Python 3.11+ and every package pin in `requirements.txt`, currently ReportLab 4.4.9 and openpyxl 3.1.5; it can use an already-installed Codex runtime as a fallback. Startup logs remain in `.runtime`. There is no Windows service, login task or automatic package installation. After restarting Windows, the user runs the launcher again.

| Component | Responsibility |
| --- | --- |
| `scripts/import_workbooks.py` | Developer-only OOXML extraction, shared formulas, original lookup-filter reconciliation and source hashes |
| `data/baseline.json` | Original inventory records, stored selling prices, dimensions/yields and linked Calculator dropdowns |
| `data/calculator.json` | Original editable-field metadata, formulas, default inputs and cached expected values |
| `estimator/catalog.py` | Immutable baseline, validated replacement catalogs, separate overrides, supplier/markup propagation and explicit rate precedence |
| `estimator/pricing_workbook.py` | Values-only XLSX export/import, complete-list validation, stable IDs and replacement preview; no persistence |
| `estimator/project_file.py` | Versioned JSON project exchange, complete pricing snapshots and three calculator input maps; no persistence |
| `estimator/calculator.py` | Explicit cell-addressed formula evaluation, dependency/error propagation and unrounded binary floating-point results |
| `estimator/presentation.py` | Named business labels and error descriptions shared by the UI API and PDF presentation |
| `estimator/quote_details.py` | Bounded project/client/site metadata, deterministic quote naming and work-summary formatting over existing calculated values |
| `estimator/storage.py` | Current library/settings, quote metadata/work summaries, saved full inputs, complete catalog/rate/yield snapshots, result evidence and source hashes |
| `estimator/report.py` | Branded PDF presentation of quote details, financial tables, retained notes and existing results using business labels |
| `estimator/server.py` | Loopback-only allowlisted HTTP/JSON interface and request validation |
| `static/` | Accessible estimate-details controls, automatic quote names, draft pricing editor/import review, Excel export, quote persistence, named cost breakdown, original logo and PDF download |

## Pricing library extension

Previous architecture: a fixed workbook-derived catalog plus separately persisted user overrides. Proposed and implemented change: configuration JSON gains an optional `catalog` containing the active inventory and all 14 rate groups; the existing `inventory` and `rates` override maps remain separate. openpyxl 3.1.5 reads and writes the exchange workbook. This enables requested additions/removals and new prices while extending the existing calculator, configuration and SQLite boundaries.

`POST /api/pricing/export` serializes the entire effective draft into Inventory & Rates and Instructions sheets. The compact layout uses one row per product and 27 columns A:AA: Item code, Product name, Supplier price, Markup, Sell price, Group, Selection name, Price source, Sell rate, Yield type, Yield, Pricing mode, Sales description, Inventory ID, Rate ID, Use order and eleven product properties. Product Sell price and each use's Sell rate have separate ownership.

Eight parallel use fields (Group, Selection name, Price source, Sell rate, Yield type, Yield, Rate ID and Use order) use positional semicolon CSV for multiple uses. Empty slots are retained, quoted delimiters/doubled quotes preserve names, and every field must contain the same number of entries. Malformed CSV or mismatched counts fail before catalog replacement. Each use retains its Rate ID; Use order preserves dropdown order independently of product sorting. A new product with a blank Inventory ID receives one ID for that row, and all its uses link to it. Standalone rate rows leave all product fields blank.

`POST /api/pricing/import` adapts compact rows into the existing inventory/rate validation path. It also accepts the preceding combined Inventory/Use row layout and legacy separate Inventory and Rates sheets. It returns a replacement configuration with added/removed/updated counts and never writes settings or quotes. The user reviews the replacement in the draft editor and applies it through Save pricing. A removed record is removed from the active catalog after saving, while empty rate categories remain explicit. Unsupported category keys, duplicate choices, dangling inventory links and malformed values are rejected.

Existing IDs retain identity; blank IDs receive new IDs. Legacy layouts still use explicit matching Inventory IDs when linking separate new product/use rows. A rate's `price_mode` distinguishes inventory-linked pricing from an explicit rate. Per-rate overrides still take final precedence. Its `uses_yield` flag derives from the fixed category rules, so new products do not need artificial worksheet references.

Consequences: `.xlsx` is a values-only exchange format with exact headers, a 5 MB file limit, 5,000 inventory records and 5,000 uses, and bounded archive contents. Formula cells, macro-bearing files, external links and unexpected data sheets are rejected; filtered/hidden rows still participate. Export preserves numeric values and literal strings, including unrounded numbers serialized within use lists. Exact serialization restores in-memory text before XML carriage-return escaping, preserving mixed line endings with either openpyxl writer backend. Pricing import reads canonical OOXML text after archive preflight and decodes escapes once, including Excel-saved carriage returns. Pricing export protects literal `_xXXXX_` text from interpretation as an escape; this option does not alter calculator templates. Shared archive preflight retains the schedule import envelope; each format still validates its exact headers and schema. Import reconciles unchanged Excel-precision values with the existing catalog to avoid incidental price drift. Inventory dimensions may include descriptive ranges, while calculation yields retain their numeric/blank/empty-text semantics.

The unified browser presentation replaces the former Inventory/Rates switch with
one product list and a filter based on actual rate-group membership. Restored
native Used in details show each linked category, selection name, sell rate and
yield when expanded. Open state persists during draft rerenders; filtering a
product retains all its sibling uses. Product pricing has one editor, and each
use keeps its own rate/yield editors. Unused inventory and unlinked rates remain
accessible, with independent product, rate and yield resets.
The existing inventory and rate models, override precedence, fixed field-to-group
mapping and name-within-group lookup remain unchanged. The workbook adaptation
and presentation add no runtime dependency, SQL migration or alternate calculation
path. Imports remain reviewed drafts and saved quotes retain their snapshots.

The compact exchange replaces separate Use rows; optional product properties
occupy Q:AA. The prior worksheet-view repair remains: `_format_sheet` receives each sheet's
final freeze point once (C2 for Inventory & Rates, A2 for Instructions) and
reinitializes matching, unique pane selections. This fixes stale duplicate and
nonexistent pane records caused by changing an earlier E2 freeze. It changes
worksheet views only. Compact CSV adaptation changes the exchange layout while
reusing the same validated catalog and override model.

Migration impact: no SQL schema change or eager quote rewrite. New and revised quotes embed the base catalog and freeze all effective prices/yields. Older configurations without `catalog` continue to resolve against the immutable original baseline, not the new global library. Their signature guard remains. Source hashes identify the catalog used and the imported pricing file; an unchanged saved quote retains its original lineage. Stored reports continue to use stored results directly.

## Estimate details and formatting extension

Previous architecture: quote JSON stored a manual title, workflow, notes, calculation result and pricing snapshot. The current change adds optional `project_no`, `client` and `site_address` fields and a server-generated `work_summary`. A small `quote_details.py` module extends the existing domain/presentation boundary. It does not add a service, AI dependency, business-rule engine or alternate calculation path.

Metadata is trimmed and bounded to 100 characters for project number, 200 for client and 400 for site address; control characters are rejected. The quote name joins nonempty project/client/site values with the exact separator `- `, giving `Project No.- Client- Site Address` and a maximum of 704 characters. The server derives the name rather than trusting a manually supplied title when metadata is present. Omitted metadata retains previous values during updates; explicit empty strings clear them. Legacy manual names remain available for records without metadata, and a new empty record uses `Untitled quote`.

`compile_work_summary(workflow, result)` reads only the given workflow, inputs and calculated cells. It describes active products and coverage, quantities/yields/wastage, labour teams and days, masking, selected services, extra labour and adjustments. It shares existing material and addition labels and reads calculated values without reimplementing their formulas. Calculation responses and quote saves retain the summary; the Estimator browser panel and PDF section omit it. PDF rendering does not regenerate a missing summary. A summary is a description of entered estimating facts, not technical product approval or geometry inference.

New-estimate initialization explicitly sets the existing Notes input B12 to an
empty string. The immutable workbook field default remains `Allowances`;
backend normalization and saved-quote loading keep their existing semantics.
Explicit saved notes, including `Allowances` and blank text, are preserved.
The Job and access B12 editor is omitted from browser field rendering, and its
duplicate PDF subsection is omitted. B12 remains in draft/save/report payloads
and in unchanged generated material notes. The separate measurement textarea
retains its NOTES label and stored identity. This presentation change requires
no stored-data migration or pricing/calculation change.

The Estimator's Labour breakdown is an additive `result.labour` projection of
stored calculation cells, produced by `labour_breakdown(result)`. It reuses the
existing task mapping and display labels. The table explains source F10 total
project days: eight task-day outputs, masking, adjusted extra days and
`0.5*C112` mobilisation days. B37 pinning mirrors meshing and is excluded from
the task subtotal. F10 remains the authoritative displayed total; F2 remains
the separate labour-money calculation. Missing cells and Excel errors remain
missing/errors rather than becoming zero.

Fresh calculations include this projection. A saved-quote response lacking it
gets a result copy enriched from its own stored cells, without recalculation,
current-price reads or a write to the saved record. The browser clears the
table while calculating or after failure and ignores stale responses through
the existing revision guard. Existing PDF calculations and layout are unchanged.

Display formatting uses two decimal places for numeric app controls, generated numeric descriptions, PDF values and XLSX numeric formats. Untouched original values stay in raw client/server state and exported cells; all calculation arithmetic remains unrounded. An intentional edit in a numeric app control records two displayed decimal places, including conversion from a displayed percentage to its stored fraction. This distinction prevents merely opening or saving an old quote from changing its totals. Literal product labels, IDs and notes are preserved.

Consequences: metadata, naming and summaries use the existing quote JSON in SQLite; current library configuration JSON remains unchanged. No database schema or schema-version change, bulk rewrite or quote migration is needed. The official logo remains unchanged, and the interface update uses its red/orange brand colours with clearer estimate-detail grouping. Final UI/PDF visual verification belongs to the current feature checks rather than earlier screenshots.

## Workbook calculators extension

Previous architecture: an explicit 151-formula Quote calculator, immutable JSON
pricing baseline, SQLite, local HTTP server and plain JavaScript. The three new
sources add 161,566 formulas with large interdependent technical tables. The
implemented extension packages their complete source graphs in compressed JSON
and adds a bounded, allowlisted scalar Excel interpreter. This avoids manually
duplicating thousands of lookup rules while retaining source-cell traceability.
The existing Quote calculation engine, pricing semantics and PDF path are reused
unchanged; there is no new server, database, framework or runtime dependency.

`workbook_runtime.py` derives the 1,000-row application models, titles and optional spray Location from immutable source packages. It extends copied formulas, validations, table bounds and summary ranges without shifting existing input coordinates; see [the schedule extension contract](docs/SCHEDULE_EXTENSION.md).

`workbook_catalog.py` continues to load the original source packages and original input allowlists;
`excel_engine.py` evaluates their original formulas without eval/exec or cached
answers. `workbook_calculators.py` validates typed overlays, resolves dependent
dropdowns and serves exact worksheet pages. `schedule_workbook.py` extends the
existing openpyxl/OOXML validation boundary for schedule-only template exchange.
`static/calculators.js` owns separate calculator drafts, race-safe recalculation,
precision-preserving controls, complete worksheets and explicit saving.

Consequences: a bounded engine now implements only the Excel functions present
in the supplied files. Any future formula feature requires explicit support and
new independent native Excel evidence. Calculation sessions are cached for six
exact input states; each has a lock and private dependency/lookup caches. Source
models remain immutable, and public catalog loading returns independent copies.
Original raw string text is retained when Excel's verified OOXML whitespace
semantics require a different literal value. Unsupported formula features fail
visibly, and source error/status behavior is preserved.

Migration impact: SQLite schema version 2 adds `calculator_states` to the existing
database, with one separate state per calculator. Quotes and global pricing rows
are not rewritten. Saved calculator state contains exact inputs and the source
hash; a mismatched source refuses silent reinterpretation. GET/calculate/import
remain read-only; PUT state is the explicit save. Reference databases and
calculated cells outside declared editable settings cannot be supplied through
the API. The existing loopback Host/Origin checks, request
limits and safe values-only XLSX reader remain in force.

Every visible tab is a page; hidden board SETTINGS and EXTRA BOARDS are also
exposed as required input features. Source-hidden/zero-width columns are initially
hidden. Source display notes can replace redundant addresses with exact business
labels without changing the returned formula value. Numeric input focus reveals
the exact value; intentional calculator edits keep full precision, unlike the
earlier Quote UI's two-decimal edit policy. No calculator quantity is automatically
mapped into pricing because the new workbooks do not specify that integration.

The approved duct fixing-text correction is isolated from the immutable source
and quantity formulas. See [mapping and native evidence](docs/WORKBOOK_CALCULATORS.md)
and [exception record](docs/CALCULATOR_EXCEPTIONS.md).

### Continuous worksheet presentation and schedule documents

The existing paged projection is retained for compatibility. A `worksheet` POST
returns the complete bounded source page with shared typed dropdown option sets,
visible columns and source-derived presentation roles. The browser renders every
prepared schedule row, retaining hidden/advanced input choices. Explicit
presentation omissions hide the requested vermiculite commentary and source
metadata without removing their cells from the source graph. Shared datalists
remain available. Vermiculite Section ID uses a native select whose full source
option list is materialized when opened, avoiding 553 options in each of 1,000
rows at initial render. Main-section metadata supplies stable contents anchors
and colour themes.
The quick calculator uses this same strict native section control. Its 15/45
minute comparison columns and source-reference row are omitted only through
scoped display ranges; the engine and available fire-period inputs retain them.
The manual BAGS note spans its adjacent blank spacer in display metadata.
Shared label/input-cell surrounds use the populated yellow fill, while editable
text remains normal weight and explicit diagnostic labels remain bold.
Requested board and duct choices also use native selects. Board steel choices
use the same deferred-option loading for 1,342 source sections. Where original
validation permits warning/custom input, an explicit custom-value editor remains
available; this does not tighten the source validation contract.
Non-schedule occupancy is part of the render signature, so a newly populated
formula note is not lost during an in-place output refresh. The single-member
period matrix has its own equal-width period columns rather than inheriting the
form's narrow spacer. Neither presentation roles nor display rounding change
calculated values. Read-only outputs have two value-presence highlight states:
populated and blank. Numeric zero belongs to the populated state. The published
thickness H6 has an explicit pale-blue display highlight; none of these colors
interprets a technical status as acceptable or rejected.

The same presentation metadata declares section rectangles, navigation modes
and browser `display_pages`. Vermiculite adds START and FACTOR CALCS around its
four unchanged source pages. START directly displays the operating rules from
SETTINGS; SETTINGS offers seven global/product choices and FACTOR CALCS three
helper choices. Duct PRODUCT SETTINGS retains five choices and board SETTINGS
three. Picker pages initially have no selected panel; native buttons reveal one
section and retain that selection in client memory per display page. START has
no picker. All three vermiculite views continue to request source SETTINGS and
retain SETTINGS cell keys for edits. The complete evaluated worksheet
and draft still drive validation, recalculation, save/reset and PDF/Excel-register
downloads. Column-bounded rectangles keep side-by-side duct/board tables
independent without copying inputs or creating another calculation path.

Existing presentation-table metadata controls the BAGS order and stable anchors;
display aliases and a numeric-only suffix place mm beside the published value.
The product-order table now precedes the MATERIAL QUANTITIES heading, subtitle
and manual form. Settings/operating headings use concise aliases without their
source numbering or slash suffixes. Duct SUMMARY omits contents navigation;
vermiculite schedule note Y uses normal weight, and board Settings columns A/P
use bold reference labels.
Board purchasing dimensions and area use numeric-only mm/m² suffixes. Board
schedule titles and its live warning follow CALCULATED SUMMARY, directly before
the schedule. Duct SUMMARY groups its existing scoped tables into four section
wrappers with spacing. Vermiculite START omits the requested original-takeoff
and source-conflict blocks, carries the relocated A7 guidance, and the quick
calculator/factor views use concise titles. These changes preserve source cells.
Targeted browser text filtering removes generic success subtitles and the exact
duct copied-fixing notice while preserving failures, other warnings and source
responses. Board START expands with page scrolling. These are extensions of the
existing renderer, with no dependency, source-graph or storage migration.

Vermiculite SCHEDULE receives `product_totals` from the existing BAGS product
formulas, with net bags, pooled whole bags and order status. Its browser table
refreshes from these server results without rebuilding schedule controls. The
removed thickness/scope-block summary card remains in the source result graph.
The later display cleanup hides SCHEDULE V/W/X and requested top labels, removes
the CALCULATOR third notes section, and gives BAGS compact independent widths.
These browser omissions do not change PDF content or pooled ordering values.

`calculator_report.py` projects a normalized input snapshot through the same
workbook engine and approved exception. The former combined PDF is now two
renderings over the complete `project_calculator_report` result:
`POST /api/calculators/<id>/report.pdf` calls `build_calculator_report` for
**Full schedule**, retaining every populated main-schedule row and its status;
`POST /api/calculators/<id>/summary.pdf` calls `build_calculator_summary_report`
for **Material quantities and summary**, with **Final product and material
summary**, ancillary tables, closing totals and populated extra-board details.
The existing ReportLab/fonts/logo pipeline, captured-draft validation and
read-only/source guards apply to both endpoints; neither writes saved state.

All three schedule endpoints download as `APPENDIX A.pdf`; all three register
endpoints download as `APPENDIX A.xlsx`, with matching fixed browser filenames.
The materials/summary PDF filename and `CEASEFIRE-Estimate.pdf` are unchanged.
The toolbar places Excel register before schedule PDF; shared button styles
make schedule import Excel green, calculator/quote saves yellow and the Estimator
PDF action red. These changes reuse the existing routes and action handlers.

Only the board materials/summary PDF renderer omits the rounding explanation,
BOARD SUMMARY A8's two pictured paragraphs, EXTRA BOARDS heading/introduction/
empty message, and filename/SHA provenance paragraph. The A31/A35 notes, other
warnings, populated extra-board items, tables and totals remain. The shared
projection is untouched, so Excel retains every note, source field and extra
item. Schedule PDFs and the other materials/summary PDFs keep their content.

This output split follows the requested separate downloads without splitting
the calculation model. Settings and extra-board inputs remain in the complete
snapshot, even when a PDF omits their detail table. The duplicate detailed-item,
single-member/manual-bag and settings appendices remain excluded. Bag, sheet,
roll, surface-area and reference-box semantics remain distinct. No dependency,
API input schema or saved-data migration is introduced.

The Excel register remains another output adapter over that same complete projection.
`calculator_register.py` calls `project_calculator_report` and writes a values-only
XLSX through the existing openpyxl dependency and `_serialize_exact` helper from
`pricing_workbook.py`. This adds an Excel view of the calculated register without
creating another formula engine or redefining the PDF's quantity/ordering rules.
`POST /api/calculators/<id>/register.xlsx` accepts the same captured input payload
and read-only/source validation as both PDF endpoints and does not write state.

Every register has Summary and Schedule sheets; board registers also have Extra
boards, including an explicit empty message when no extra rows are entered.
Summary contains the overview totals, existing product/material tables, notes,
qualifications and source filename/SHA-256. Schedule retains all used report
items and incomplete statuses. Extra boards retains the summary PDF's A:K/M:N values and
item number, excluding internal column L. Populated detail tables have filters,
repeated print headings and C6 freeze panes; Summary uses B5. These are workbook
view settings, separate from the browser's horizontal scrolling behavior.

The browser's shared calculated-download action captures the draft before the
request, validates the returned file type and keeps any edits made while the
download is running. Numeric values remain unrounded with two-decimal number
formats; strings are written as literal text rather than formulas or hyperlinks.
The exported workbook is a result snapshot: changing it does not recalculate the
app's model. Users update the app inputs and download again. Existing input-only
template/import behavior remains separate. No new runtime dependency or storage
migration is required; the bundled artifact renderer is used only for local QA.

Consequences: larger complete-page responses replace repeated 25-row requests;
source extents and input limits still bound the workload. No new dependencies,
storage schema, business formulas or source packages are introduced. Existing
saved states and quote/pricing snapshots require no migration. See the
[per-page presentation and output mapping](docs/CALCULATOR_PRESENTATION_MAPPING.md).

### Reviewed commercial input defaults

Previous architecture: an absent saved calculator state produced an empty input
overlay and therefore the source workbook's original defaults. The implemented
change adds `calculator_defaults.py` and a separately reviewed JSON profile for
five vermiculite products. It supplies twenty existing SETTINGS inputs: bag mass,
direct yield, inferred dry-material consumption and retained basis/reference.
The reason is the user's authorized manufacturer-evidence review of commercial
estimating assumptions. Source graphs, hashes, thickness tables and original
native Excel fixtures remain unchanged; this is not a second formula engine.

`Store.calculator_state` returns the profile only when no saved row exists and
does not persist during that read. Existing saved rows are returned exactly,
including an explicit empty overlay. Calculator definitions expose `defaults`
and `yield_review` separately from current `inputs`. Reset copies the default
overlay into the draft and restores source example rows. The separate reviewed
yield action and review panel were subsequently removed from the browser at the
user's request. The existing PUT state is the only save.

The normalizer, engine/session factory and report projection do not inject the
profile. Explicit `{}` inputs still evaluate original workbook defaults, and
caller-supplied values remain authoritative. A saved numeric direct yield is an
explicit override, so later bag-mass edits do not rescale it implicitly. The
source direct-yield precedence, blank/zero/error behavior and separate waste
application are unchanged. The latest presentation request makes material-basis
text read-only and removes visible review dates, source IDs and document names
from Settings. Existing basis overrides and full source evidence remain retained.
The HTTP and storage-save boundary rejects arbitrary new basis text. Exact
existing saved values, original source text and reviewed-default text remain
accepted so unchanged saves and Reset do not require a migration. The low-level
source evaluator still supports historical input evidence; it is not the write
authorization boundary.

Consequences: a new unsaved vermiculite calculator starts with reviewed commercial
assumptions; existing work changes only through deliberate input actions. The
underlying profile and developer review retain numeric precision and linked
basis evidence without displaying a separate review panel. Density means inferred dry-material consumption rather than
installed coating density. Migration impact: no schema/version change, saved-row
rewrite, package replacement or data migration. Source-default reconstruction
and commercial-overlay validation remain separate checks. See the
[yield review](docs/VERMICULITE_YIELD_REVIEW.md) and
[authorized exception](docs/CALCULATOR_EXCEPTIONS.md).

## Calculation and state boundaries

The UI sends values only. New or edited estimates recompute prices, calculations and totals on the server; saved PDF reports use their stored results. No expression strings are executed or evaluated. Numeric empty inputs use Excel's blank arithmetic; missing lookup text and empty-text yields retain Excel error propagation. API text selections can produce `#N/A` for imported/invalid values; the UI offers the quote's applicable catalog choices and blank affordance. Calculated cells cannot be supplied as inputs.

The original baseline never changes at runtime. A saved library replacement becomes the active catalog; edits remain separate configuration overrides. Changes to an inventory price propagate to linked rates unless a rate uses explicit pricing. Changing inventory display text alone does not alter a rate selection key; the compact use fields control choices explicitly (or Use/Rates rows in older templates). Quote saves freeze the catalog and all effective rate prices/yields so later replacements cannot silently reprice saved work. Explicitly adopting current pricing can leave removed or renamed selections unresolved; those errors require a new valid selection rather than an invented fallback.

Worksheet addresses remain in the deterministic formula engine, result snapshots, regression fixtures and developer source mappings. The estimator and PDF use named business fields and error descriptions. Removing redundant presentation references does not remove the original formula traceability or alter arithmetic.

Workbook H contains stored selling prices; P is the supplier-plus-markup formula. The application retains original H until users change supplier/markup, then recalculates the sell value as explicitly required by the product request. This is an editable-pricing extension, documented separately from formula parity.

## Test evidence

Quote configurations carry a fingerprint of lookup IDs, names and inventory links. New snapshots validate it against their own embedded catalog, so global replacements do not affect recalculation. Older snapshots without a catalog retain the original identity guard; they cannot silently reinterpret old positional rate IDs if the original baseline itself is changed. The original saved result remains in SQLite, and original source hashes remain attached until current pricing is explicitly adopted.

The committed fixture was captured by Microsoft Excel 16.0 build 20326 from verbatim Calculator formulas and saved Lists values. It covers 216 scenarios × 151 outputs. The app engine is never used to generate expected values. Source import tests independently reconcile source filters, exact strings, prices, yields and workbook hashes. Pricing exchange tests cover values-only round trips, replacements, links, invalid data and pricing precision. Quote-detail tests cover complete/partial/cleared metadata, legacy names, deterministic summaries, error handling and unchanged calculation snapshots. HTTP tests exercise real local requests; persistence tests verify restart and complete snapshot isolation, including old records. Build checks compile Python and package only allowlisted runtime files.
