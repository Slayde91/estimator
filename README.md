# Ceasefire ESTIMATOR

A local estimating application reproducing `Quote.xlsm`'s Calculator and `Penetration_Calculator.xlsx`, plus the three supplied ductwork and structural-steel workbooks. The bundled `data/default-pricing.xlsx` supplies the default Pricing Library and its Excel export template.

Steel also includes **Steel (intumescent)** for Nullifire SC902, FIRETEX FX5090 and FX6010. Its
SCHEDULE, SUMMARY and SETTINGS pages use each product's supplied assessment tables
and independent estimating settings. DFT is displayed in microns; A/V,
Hp/A and converted ESA/M inputs are supported. See the
[SC902 calculation and evidence policy](docs/NULLIFIRE_SC902.md).
FIRETEX DFT uses the supplied FC20571/01/C1 and FC21221-01-1-C1 tables, with separate member cases, fire periods and four-sided beam caps. See the [FIRETEX evidence and quantity policy](docs/FIRETEX_ASSESSMENTS.md). Missing or blank FX6010 kit settings automatically use the Australian two-component 18 L kit, 92% volume solids and clearly labelled nominal mass/density estimates from the Australian SDS. Saved numeric custom settings and raw saved inputs remain unchanged; no defaults button is required.

## Windows desktop edition

The separately built Windows installer opens ESTIMATOR in its own window with
the CEASEFIRE flame icon. It bundles Python, application dependencies and an
offline WebView2 installer. This standard edition includes estimating,
calculators and libraries; TAKEOFFS is excluded. Projects containing takeoff
evidence must be opened in the full edition and cannot be overwritten by the
standard edition. Installed user data is kept separately from program files
and retained during upgrades and uninstall. See [installer build and validation
instructions](docs/WINDOWS_INSTALLER.md).

## Run

For deployment, verification and rollback, see the [production readiness report](docs/PRODUCTION_READINESS.md). The [environment reference](docs/PRODUCTION_ENVIRONMENT.md) lists application settings and test and build overrides. The [.env.example](.env.example) template contains optional source-server settings.

Requires Python 3.11 or newer and the dependencies in `requirements.txt`. ReportLab 4.4.9 generates PDFs, openpyxl 3.1.5 reads and writes pricing workbooks and registers, and pypdf 6.21.4 parses takeoff drawing metadata in an isolated worker. Estimating calculations and storage use Python's standard library. Microsoft Excel and the original source workbooks are not required to run the app.

On Windows, double-click **[Start-Estimator.cmd](Start-Estimator.cmd)**. It starts ESTIMATOR in the background and opens your browser, or reopens the existing app if it is already running. Readiness uses the public signed-out session response, so staff sign-in stays protected; older versions use their bootstrap response. The launcher recognises the standard security policy and the documented annotation compatibility policy without changing the running app's mode. The app keeps running after the launcher or chat closes; double-click the launcher again after restarting Windows. One port accepts only one Estimator process, so two stale copies cannot split browser requests between different in-memory states. Shared pricing, the linked estimates-folder preference and older saves use `.runtime/estimator.sqlite3`; complete projects are separate files in the folder you choose. The launcher checks every pinned package in `requirements.txt`, prefers an installed compatible Python, and can also use the existing Codex Python runtime when available. It does not install software or register automatic startup. If startup fails, the launcher displays the problem; server startup logs are kept in `.runtime`. To select another port, run `Start-Estimator.cmd -Port 8766`; `-NoBrowser` starts or checks the app without opening a browser.

For manual installation and startup:

```powershell
cd C:\ESTIMATOR\app
python -m pip install -r requirements.txt
python -m estimator
```

Open http://127.0.0.1:8765 in a browser. Use `python -m estimator --port 8766` if the default port is occupied.

### Browser annotation compatibility (optional)

Some browser annotation tools inject an inline stylesheet into their overlay.
The normal Content-Security-Policy deliberately blocks it. In the Codex browser,
this can leave the annotation popover with the browser's white background and
black border instead of its intended transparent, borderless overlay.

For a local session that needs these tools, start the server explicitly with:

```powershell
python -m estimator --allow-annotation-styles
```

This adds only `style-src-elem 'self' 'unsafe-inline'`. It allows inline stylesheet
elements throughout that server's pages, not just the annotation tool. The
default `style-src 'self'`, inline-style-attribute restrictions, `script-src
'self'`, and all other security directives remain unchanged. The server still
binds only to `127.0.0.1`. Use this option only when annotation compatibility is
needed; it does not change estimator layout or calculations.

The flag applies to a newly started process. It cannot alter an already running
server, and `Start-Estimator.cmd` does not enable it. Save browser drafts before
stopping/restarting a server or reloading a page. After starting the opted-in
process, reload the page and check the **live** response's Content-Security-Policy
in browser developer tools. To restore the normal policy, stop that process and
restart without the flag, then reload. Browser updates may change their overlays;
verify transparency and alignment during scrolling in the browser being used.

The application opens on **Home**, with direct cards for Estimator, Libraries,
Calculators and Projects. **Help** provides a plain-English guide to the
main workflow and the meaning of each area. The browser interface uses the
bundled Montserrat font, so it does not depend on an internet font service.

**Contacts** holds the shared Leads board, Contacts and Accounts. Saving a lead links
its contact to the company account. To import people or companies, open the
corresponding page, choose **Document → Export Template**, fill in the XLSX and
choose **Import Template** on the same page.

In **Projects**, choose the estimate you want before opening a project. From the
estimate toolbar you can create a Quote or a SWMS. The **Quotes**, **Work Orders** and
**Purchase Orders** boards show documents across saved projects. A document saved
before its project has a file appears on the board immediately. The first project
save carries over edits made from other tabs. You can edit a card or change its
status while another project is open. If a project file has
moved, use **Projects → Load** to locate its current copy.
Use the quote card’s **Create WO** action to link a work order to that quote.

New PDF exports also use bundled Montserrat for all CLASSIFIRE-generated text,
including reports, headers and drawing annotations. Uploaded drawings, cover
sheets, manufacturer PDFs and previously issued documents keep their original
formatting.

**TAKEOFFS** provides manual Steel, Duct, Walls, Slabs and Penetrations workspaces.
Upload PDFs, calibrate or cite dimensions, confirm measured Steel/Duct items and
preview their transfer into an existing calculator schedule. Walls and Slabs
measure true-surface polygons and exclusions in square metres. Penetrations has
**Defect Reports** (Defect → Barrier → Service) and **Service Plans**
(Barrier → Service). Service Plans stores FRL on the barrier and requires no
defect. The Count tool places barrier markers with descriptions derived from
their barrier and services; selecting a marker opens Item Details beside the
drawing. Ordinary physical field edits apply automatically after validation;
callouts can be moved and resized at their corners. Steel and Duct also have
movable, resizable drawing legends with independent line, fill and font colours.
Steel's **Markups** button colours the current PDF's Length and Count markups
from current linked calculator thicknesses. It rounds thickness to the nearest
whole millimetre for the two-millimetre colour bands, keeps the exact result in
the register and legend, and restores the captured colours when switched off.
Missing or stale thicknesses remain unchanged and are reported. Duct thickness
comes from native spray DFT or continuous wrap layers and layer thickness;
local penetration layers are excluded. These displays do not change quantities
or calculator rules. **Visibility** hides or shows drawing markups in every
Takeoff workspace. Physical callout settings are separate from marker settings;
Ctrl+C and Ctrl+V copy a selected Defect or Barrier with its linked children,
fresh identities and retained copy provenance. Deleting a Defect callout retains
recoverable deleted records for its complete hierarchy. Steel and Duct also have
standalone counts, and Walls and Slabs have standalone calibrated lengths.
These measurements appear below calculator items and never transfer to a
calculator. Both physical registers and exports remain unapproved drafts. Source PDFs, image
originals and immutable history are retained beside the project JSON. See the [takeoff workflow, storage
and validation contract](docs/TAKEOFFS.md). It uses the normal strict CSP and does
not require browser annotation compatibility.

The **Estimates** menu contains **Main** and **Firestopping**. **Main** includes the **Firestopping
Schedule** below Material Requirements & Output, with its own totals and
PDF/XLSX downloads. **Firestopping** calculates one current item;
**Add to Schedule** copies it into the schedule using current project prices.
Editing the current item does not change existing
schedule lines. **Edit** loads a copy of a schedule line; **Update Schedule**
explicitly applies it, and **Cancel edit** restores the previous current item.
Both use the same project details and pricing library, and are saved together.
Scheduled materials, labour costs and days also contribute once to the main
quote totals and exports. The main global material and labour adjustments apply
once to the combined estimate and Firestopping cost base. Legacy per-item
Firestopping allowances and substrate, access and complexity multipliers no
longer affect estimates. The supplied workbook
formulas remain intact as the source reference.
See the [source and parity contract](docs/PENETRATION_CALCULATOR.md).
The Firestopping **Item Breakdown** is collapsed until it is needed. The
Firestopping Breakdown contains the complete schedule breakdown table followed
by its static summary, without a second nested Schedule breakdown section. Its
compact schedule PDF includes project details, totals, the
schedule and any calculation errors; Settings, Line Inputs and Calculated detail
appendices remain available in the XLSX register instead of the PDF.

Both Firestopping schedules show **Report** and **System** links. Rows retain
their Takeoffs references or inherit the Firestopping Library item's linked
Technical Library records. **Choose reports** opens a filtered, multi-selection
Technical Library search for manual items; **Change reports** edits a selection.
Selections are saved with the project and do not change calculations or pricing.
System numbers open individual library records; report links open the report.

Generated documents disclose report references without internal assessment
narratives, lookup/table/page details, source fingerprints or workbook provenance.
PDF and Excel exports retain the intended quantities and commercial content.
Original source reports and portable project/recovery files remain intact.

The **Libraries** tab has **Pricing Library**, **Firestopping Library** and
**Technical Library** tiles. The two reference libraries support search,
filters, original diagrams, report/page references and navigation between related
records. Supplier files stay in a local bundle, separate from the public source
and application ZIP. To install an inspected bundle, run
`python scripts/install_reference_library.py <reviewed-bundle-directory>`;
an existing installation requires `--replace` and is retained as a backup.
See [local reference libraries](docs/REFERENCE_LIBRARIES.md) for the data contract.
The [BOSS matrix import](docs/BOSS_MATRIX_IMPORT.md) describes the separate
source-bound preparation tool and its index-only activation boundary.

**Substrate** replaces the Technical Library's Table filter. Entries with several
recorded barrier alternatives appear under each matching substrate. The filter
uses the calculator's wall/ceiling/floor categories and keeps distinct specialist
barriers separately labelled. It does not change source conditions or calculations.

**Category**, **Services** and **FRL** filter the Technical Library across all
manufacturers. An entry can match several services, categories and explicitly
recorded ratings, including intermediate ratings in its applicable configuration
tables. Selecting several filters intersects their results. Supporting-element
ratings and unrelated source rows do not become service approvals. The requested
choices remain available; distinct source services and FRL triples add choices
only when present. The FRL dropdown excludes **N/A**, **Not specified**,
**-/120/0** and **-/180/80**. FRL filtering does not
remove installation conditions or additional RISF requirements from the detail.
Firefly **Report Number** links open the manufacturer's report directory.
Trafalgar report links use verified report-number matches stored in the local
library review. Only HTTPS document links on the publisher's exact host are
accepted. When only some report numbers have verified links, the others remain
visible as plain text.
The manufacturer-specific Trafalgar Category dropdown is replaced by the shared
Category and Services filters; its source classification remains internal.
The Services filter combines mixed-service bundle labels under **Mixed Services**
and pair-coil bundle labels under **Pair Coils**, including legacy imported
selections. **Floor/Deck Boxes** is omitted from the dropdown; its records remain
available through search and other filters.

Technical titles use **Manufacturer: ID — Service — FRL — Orientation** in both
results and detail. Multiple comparable ratings show the observed minimum and
maximum; the detail tables retain their configuration conditions. Separate
ratings explicitly labelled **without TWrap/Servowrap** are excluded from the
title when a standard rating is available, while remaining in detail and FRL filters.
Imported **Source option** prefixes are replaced by aligned table rows. Barrier alternatives
and their FRLs stay together, with a link from the FRL field back to the table.
Wrap and installation alternatives keep the same explicit row relationships.

Library detail text uses paragraphs and indented lists for **Installation Details**
and **Local Protection**, plus Firefly **Service Wrap** and **Service Size / Configuration**.
Standalone source-page headings and generated **Configuration** columns are hidden.
Firefly **Diagrams & Figures** displays images only. Technical FRL summaries omit
redundant generated table explanations when the linked table retains the conditions;
comparable ratings show their lowest and highest values. Distinct rating patterns
and conditions not represented in the table remain visible. **Source information**
retains the report/page label as plain text without a hyperlink. These display changes
preserve the imported text, source tables, diagrams and saved project data.

The Technical Library's **Manufacturer** filter includes manufacturers from
explicit entry metadata and the linked legacy Firefly reports. Firefly, Promat
and Trafalgar entries can each be filtered without changing the source records.
Entry subtitles omit standalone table-number segments; report/page references
remain in Source information. Resolved Trafalgar notices that only say the diagram
lacks a selector configuration table are hidden after review validation. Separate
discrepancies in the same field remain visible, and the original notice stays in
the private source bundle. Figure additions and user-confirmed technical corrections
use the existing source-bound field reviews, with original source fields retained.

Trafalgar diagram captions, source labels and JPEG download filenames use reviewed
Drawing No., T-card No. or Drawing Name values. Page and diagram suffixes distinguish
reused names. Internal asset IDs and file hashes remain stable, preserving existing
links and source-review evidence. Prepare a naming-only index with
`scripts/name_trafalgar_diagrams.py --index <library.json> --review <review.json> --output <new-library.json>`.
The review must cover every Trafalgar image and match its SHA-256; supplier images
and naming reviews remain outside the repository. Install through the existing
reference-library bundle workflow.

Firestopping Library entries display stable **FL-ID-001** style identifiers and
their prices. **Edit Library Item** opens a separate Firestopping Estimator
session, retaining the current project's unsaved inputs and pricing. Each item
starts with its original workbook rates. **Refresh from Pricing Library**
explicitly captures the last **saved** shared rates for that item; unsaved shared
pricing edits and current-project prices are not used. Review the result and
choose **Save Library Item** to retain its inputs and captured prices. Later
shared-rate changes do not alter a saved item. **Cancel** discards only this
library editing session. Project **Save / Save As** stores pending library-item
edits and their diagrams as copies within the current project. Reopen them under
**Libraries → Firestopping Library → Project library drafts**. These copies retain
their captured prices and never replace shared library entries. In a project
copy, **Keep in project draft** retains the edit until the next project save.
Every Firestopping entry also has a trash button. It asks for confirmation, then
removes the entry and its mutable edit, diagram and manual-link overlays while
leaving the installed supplier bundle unchanged.
The editor can also save a compressed PNG, JPEG or WebP source diagram for the
item; its thumbnail appears on matching Firestopping Schedule rows. The supplier
workbook, PDFs and original diagrams stay unchanged; related technical
references continue to describe the original source entry after an item is edited.
**Add to Schedule** stays on the library page and confirms the recalculated
price beside the item. The current item in the Firestopping Estimator is retained.

1. Enter **Project No.**, **Client** and **Site Address**. The quote name is generated as `Project No.- Client- Site Address`, omitting empty parts.
2. Enter assessed coverage, product units, daily outputs, labour teams and allowances. Percentage controls display percentages: enter `10` for 10%.
3. Review the live total, **Material Breakdown** and **Labour Breakdown**. Firestopping Schedule materials, labour costs and days are included once in the quote and its PDF. The Estimator reconciles Firestopping labour into one row, while the PDF retains the task detail and adds total rows for its material and labour tables. The PDF Material Breakdown uses the same products and order as the Estimator Material column, with coverage, base units, wastage, priced units, sell rates and line amounts in one table. Repeated firestopping products are reconciled into one material row with summed quantities, totals and labour days. Global material and labour percentages each apply once to the combined main-estimate and firestopping cost base. Shared Board/Wrap hours are split by calculated quantities using eight hours per day. Firestopping Register allowance and Additional Labour have separate rows. Register Allowance defaults to 0.25 hours and is controlled project-wide in Firestopping **SETTINGS**; Pipe Labour uses project-editable diameter bands only for selected collars, multiplied by the **Wrap Multiplier** and Item QTY. The same SETTINGS tab contains the project-wide Firestopping Waste (%) controls. For every Plastic Pipes row with a selected collar and positive resolved Pipe Labour, a positive duplicated legacy Additional Labour value is omitted without rewriting the supplier package or saved source file. Register Allowance and Pipe Labour accept explicit values including zero; see [Firestopping labour rules](docs/PENETRATION_CALCULATOR.md#automatic-and-manual-labour-allowances). The labour table includes task, masking, extra-labour and mobilisation days. Pinning is included in meshing days. Use the main **NOTES** field for general notes. The separate historical Notes field is hidden; its stored text is retained.
4. Click **Save As** to choose a folder and filename for the estimate, its pricing, all calculators, Takeoffs and project library drafts. **Save** updates the currently opened or saved project file without another file dialog. Pending ordinary physical field edits finish validation and automatic application before saving; invalid input remains available for correction. Pricing Library edits are captured for this project only; if both pricing scopes have different edits, choose which prices the project should use. The other draft is kept. If no project file is open, use **Save As** first. Reopen a file through **Projects** or the native **Load Project** dialog; use **Use current pricing** when you want to replace its original prices with the last saved shared library. A file changed or removed outside the app must be reopened or saved through **Save As** before it can be overwritten.
5. In **Libraries → Pricing Library**, choose **Shared library** or **Current project pricing**. Each product has one row with an editable **Product/Service** label, supplier price, markup, one **Sell price** column, two Estimator group boxes and one yield. Existing selection keys and saved per-use rate overrides remain intact. Retained legacy estimator rates appear as a read-only notice beneath **Sell price**. Yield units appear on hover and follow the calculation. Separate **Main Estimator groups** and **Firestopping Estimator groups** columns accept semicolon-separated lists. Filter by either estimator, or search for an item or group; products unused by both estimators and standalone rates remain available. **Save pricing** stores shared-library edits, while **Apply project pricing** updates only the active estimate. **Save / Save As** stores its project prices in the project file.
6. Use **Download PDF** for a branded quote report named **CEASEFIRE-Estimate.pdf**. An unchanged saved quote uses its stored results and original pricing. A new or edited estimate uses the inputs and pricing captured when you click, without saving the estimate. PDF download is the report action; the separate Print button has been removed.

The Main estimate keeps **Project Details** visible and uses tabs for **Access & Travel**, **Teams/Crews**, **Materials**, **Masking/Cleaning**, **Additions**, **Firestopping Schedule**, **Firestopping Breakdown**, **Material Breakdown** and **Labour Breakdown**. **Global Adjustments** is inside Additions. Drag the divider beside **Estimate Summary** to resize it, or focus the divider and use the arrow keys; narrow screens stack the summary above the form. Numeric values stay on one line without changing calculation precision. The labour selector is labelled **Masking/Cleaning labour**; its card is hidden while that selector is `N/A`. Sqm/Items is in Project Details. The generated quote name remains in the current-project display and saved data; its duplicate field is hidden. **New project** and **Edit Project** sit together in the shared project toolbar, available from every page.

The PDF contains the complete material and labour breakdown: products, coverage, yield, wastage, priced quantities, sell rates, labour teams and days, masking, freight, access, travel, accommodation, fees, adjustments and totals. Notes continue onto extra pages when needed. Calculation errors are identified explicitly and valid remaining amounts stay visible. The report uses the official logo supplied by Ceasefire, unchanged.

The PDF omits the workflow subtitle beneath the quote title, the Work summary section, the Material pricing and quantities heading and its three explanatory paragraphs, the masking-allowance explanation, the duplicate Estimator notes subsection and the automatic generated material/allowance notes. The automatic **Quote notes and material requirements** section is also omitted from the Estimator page. Authored project notes remain under **NOTES**, and historical inputs, workflow values and generated notes remain in saved calculation evidence. Material, labour and cost tables remain complete; the separate calculator PDFs are unaffected.

The estimator and PDF present business labels instead of raw worksheet cell addresses. Internal formula mappings and saved calculation evidence remain available in the code and developer documentation; the calculation engine is unchanged.

The quote name is read-only: for example, project `CF-1042`, client `Example Client` and site `10 High Street` produce `CF-1042- Example Client- 10 High Street`. Partial details use only the populated parts. Older quotes retain their manual names until details are entered; a new estimate without details is called `Untitled quote`. Details and the generated work summary are saved with the quote. The summary describes recorded work only; it is produced locally from the existing calculation, with no external AI or inferred technical rules.

Coverage required needs a selected labour team for Spraying, Meshing, Access panels, Fan enclosure mesh, Primer, Topcoat, Board and Mastic. A nonzero entry with its team set to N/A or blank is rejected with **Select Teams**; Pins / clips are exempt. Deselecting a team preserves existing coverage but blocks calculations and saving until a team is selected or coverage is cleared. This rule is enforced by the server as well as the form. Older project files with missing teams can still be opened for correction; their totals remain unavailable until corrected.

The Estimator accepts whole-number edits for Access Qty, Sqm/Items, Masking/cleaning (%), Coverage required, Wastage %, Global Material Adjustment (%), Global Labour Adjustment (%), Mobilisation count and Administration count. Fractional entries show an error and must be corrected before saving or downloading. Global Adjustment ($) displays currency, including negative deductions. Daily output and extra labour days still accept decimals. Hover over Coverage required and Daily output fields to see their units. Primer, Topcoat and Board daily outputs are product quantities, rather than square metres; coverage remains in m². Existing fractional values in saved quotes or project files remain exact until deliberately edited; viewing or saving them does not round them. Calculated amounts, PDF values and Excel numeric formats retain two-decimal presentation without rounding the underlying calculations. The separate Calculators controls retain all entered digits. Percentage controls convert percentages to stored fractions. Product names, item codes and free-text notes keep their original text.

## Save and load a project

**Projects**, immediately beside Home, contains saved projects, **Quotes**,
**Work Orders** and **Purchase Orders**. **Documents** contains **Documentation**,
**SWMS** and **Certification**. Each header destination
opens its hub first, then returns to its most recently selected subpage in the
current session. **Scheduler** has its own clock button in the header.

The saved Project name in the yellow header tab opens Project details after a
Cancel/Yes confirmation. Project details use the same three-pane layout as
commercial documents: Companies and Contacts with their Role selectors on the
left; the main Project details in the centre; Notes, Files, linked documents and
Linked Projects on the right. Quotes, Work Orders and Purchase Orders also show
Linked Projects for their exact saved source.

Existing Companies, Contacts and Leads open as record pages with Back/Save,
linked records, merge/activity tools and Notes/Files. Quick-create controls used
inside other workflows remain dialogs. Lead follow-up uses a growing Next
action field with the date below it. Historical Region values are retained.

Notes and Files save independently of core record edits, using version checks
to reject stale changes. Directory record resources are stored beside the
application database. Project record resources live in the existing
`.ceasefire-evidence/<Project UUID>/record-resources/<filename hash>` companion
folder beside the saved file. Keep that folder with the Project when moving it.
Save As or copying a Project under a different filename starts a separate Notes
and Files collection; these resources are not embedded in the Project JSON.
Existing commercial-document attachments retain their normal storage and links.
Directory merges retain source Notes and Files on their original record rather
than copying them to the survivor. The merge preview explains that Undo merge
restores access. Deleting a directory record also retains its resource bytes;
the removed record cannot be used to open those resources through the API.

New projects receive a read-only reference such as **PN-00001** on their first
successful save. **Settings → Project Details** sets the prefix and starting
number for future projects; issued numbers are not reused. Existing and imported
references remain unchanged, and Save As preserves the same project identity.
The Client field suggests names from saved project files and also accepts a new
name. Project number, Client and Site Address are edited in the Projects
subpage; the Estimate page retains its area and notes. Contacts also exposes
Leads, Contacts and Accounts through the header menu. Converting a lead opens
its saved project in Estimates, with the normal review if another project has
unsaved work.

Settings → Personal Details saves Full Name, Position/Title, Qualification and
Accreditation No. as the signer defaults for future certificates. Existing
certificate drafts and issued revisions retain their captured details. The
personal signature remains separate.

Settings → Document numbering saves the signed-in staff member’s prefixes and starting
numbers for Projects, Quotes, Work Orders, Purchase Orders, SWMS and Certification.
All six rows save together. Staff initially inherit the existing numbering settings;
changing your numbers doesn’t change a colleague’s preferences or renumber an existing
record. If two people choose the same series, the allocator skips references already
used for that document type.
By default, new quotes use a short sequence beginning Q-01; existing six-digit quote
references retain their original values. Historical quote counters do not
advance the short sequence. Saved projects retain the short sequence's high
watermark, including deleted quotes; use the current application version when
exchanging these new project files.

In the Passive Fire Register, keep the installation location and choose a system
using the Technical Library filters. Check a result to retain it; uncheck it to
choose another. Add the site's photos under Side 1 and, where accessible, Side 2.
In **Plan location**, select a project drawing and page, then click the installation
point once for each entry. Drag the pin to move it; right-click or tap it to delete
it before choosing another sheet. The register PDF uses the selected system's
details and your site photos. Only pinned sheets are appended, in portrait,
with all register IDs marked at their original locations.

Newly generated PDF schedules and product summaries use portrait pages. Quote
scope introductions flow into their first schedule. PDF tables omit calculation
notes and estimating-status columns; calculator screens and Excel registers
retain their detailed evidence and status. Issued historical PDFs remain unchanged.

Certification documents belong to the open project. The certificate selector
lists only that project's certificates. The older-certificate picker is removed;
new projects start with an empty certificate list. Shared
signer details, the saved drawn signature and Documentation cover sheets remain
available across projects. Cover-sheet uploads and removals are drafts until
the main Save button is used. Leaving Documentation asks whether to discard
these changes (Cancel or Yes). Save the project to retain certificate drafts and
revisions. When copying a project, also copy the adjacent `.ceasefire-evidence`
folder: certificate PDFs use verified, immutable companions there, as Takeoffs
originals already do. Native Load always requires this companion and rejects a
missing or changed archive. A browser-uploaded project JSON can restore its
certificates only when the exact verified archive is already cached locally;
otherwise use **Load Project** with the companion folder. Certificate drafts,
signatures and revision history are never silently omitted.

Certificate **Save** and **Generate** require all 17 detail fields, including Name,
Position, Qualification and Accreditation. Whitespace-only entries are rejected in
both the browser and API. Saving the whole project still retains incomplete work
for recovery. New forms use the two-paragraph compliance statement; existing saved
statements remain unchanged. The Project files button is white with a dark icon.

Documentation shows ten cover-sheet rows for certificates, Breakdown, full schedules and
summaries, specialist schedules and Markups. Hidden reference/product-summary cover
settings remain stored and available to existing exports. Company uploads share a
first-column layout with adjacent trash controls; the logo preview sits to the right
on wider screens. Play is the last Settings section, and its lobby/session omit the
badge, player caption and site-radio feed. The certificate signature pad is compact.

The project Save button is red, and Midnight renders the dark logo squares white
while retaining the red square and lettering. Fresh red errors reveal themselves
below the sticky header, including after Tab validation, without moving keyboard
focus. Success notices retain the current scroll position.

A native file chooser must activate within 20 seconds. If its helper never opens a
window, it is stopped and the dialog lock is released so Save can be retried.
An activated chooser retains its normal ten-minute response limit; cancellation
and startup failures do not authorize a write or bypass overwrite checks.

**Save As** opens the operating system's file dialog with the quote name, adding `.cf.json` automatically. **Save** overwrites the current project file with the same complete estimate, pricing and all-calculator snapshot. The separate **Save quote** and **Save calculator** buttons remain removed. Projects accepts only `.cf.json` filenames. Older project contents remain supported: rename a copy of an existing `.json` project to `.cf.json` before loading it. The app does not rename existing files. You can choose the folder and rename the file. The filename replaces characters that a filesystem cannot accept. Cancelling the dialog leaves existing files unchanged and keeps the current project open.

The persistent **Current project** area shows the known location and last-saved time. Save state appears directly under the main logo, including when any estimate, project-pricing or calculator input has unsaved changes. Files opened through **Load Project** or **Projects** retain their save target for this app session. Imported browser-upload content has no authorized local path and requires **Save As**. If the app server restarts, reopen the file or use **Save As** before saving again. On Windows, native Save As, Load Project and folder dialogs are owned by the foreground application and the actual dialog, including overwrite prompts, is raised above it. Automated checks cover save/load behavior and native helper structure; native dialog foreground placement remains a manual visual check.

A project can contain up to 50 named estimates. Use the estimate selector above the Estimate page to add, rename or switch estimates, or choose an estimate on its Projects row. Each estimate keeps its own inputs, project details, notes, pricing, calculator settings, Takeoffs and project library drafts. **Save** captures every estimate together with the project's certificates and document history. Pending valid **Current project pricing** edits are applied before saving. Calculator results are recalculated from their saved inputs. Historical estimate-only SQLite records remain available to the compatibility code.

In **Projects**, choose **Link Project Folder**. Only `.cf.json` project files in that folder and all its subfolders appear in the library. Other files are ignored before reading or validation, and the linked folder becomes the default Save As location. Each entry shows its relative folder so identical filenames remain distinguishable. Search quote names, project details and paths, and sort all matching projects in the project list. Large folders scan in continuing batches while this page is open; progress and unreadable entries are reported. **Refresh** checks for changes. File metadata is cached without recalculating projects; opening a project still validates the complete file. Symbolic links and junctions are not followed. Supported OneDrive cloud placeholders are accepted when their contents can be read.

Projects appear on a Kanban board with search, sorting and an estimate selector on each card. The columns are **New**, **Quote**, **Engage**, **Won** and **Lost**. Click a project name to open its separate details page with Companies, Contacts and Linked Projects. The details page has a **Back to Projects** and **Save** toolbar. The card's top-right arrow opens its action menu: **Open** shows the details page and **Load** loads the saved project file. The **Load** button beside the estimate selector opens that estimate. Drag a card between columns or choose **Move to** at the bottom of its action menu to save the stage immediately in the `.cf.json` file. Older Draft, Review, Presented and Accepted stages map to New, Quote, Engage and Won. Each card also has **Open**, **Edit**, **Delete** and **Browse files** actions. Quotes, Work Orders and Purchase Orders retain their separate Kanban boards. Deleting removes the row and retains its project bytes under a `.ceasefire-deleted-*.json` recovery filename beside its companion documents. Rename that retained file to a `.cf.json` filename to restore it. A changed file must be refreshed or reloaded before a status edit or deletion can proceed.

**Projects** opens saved project files on first entry and then returns to the most recent Projects, Quotes, Work Orders or Purchase Orders section during that session. The Projects tabs and header menu select any section directly. A Quote links selected estimates, uses their Grand Totals as unit prices and includes their Full Schedules in its PDF. Schedule of Rates has editable commercial rates above Scope of Works; its acceptance table appears only in the PDF. These rates do not change Scheduler payroll rules or Quote totals. Allowances and Terms and Conditions support rich text. The supplied quotation provides the default terms, with company details and ABN supplied by Settings. A Quote receives its number on first save. Its first PDF uses that number. Later PDFs append Rev 1, Rev 2 and so on to the original Quote number. Each footer shows the original number, and linked Work Orders retain the exact issue used. A Work Order, Purchase Order or SWMS receives its own reference on first save and keeps it across revisions. Orders have separate status boards and editable review, approval and completion fields. Save the project to retain these documents and their downloaded revision history.

Scheduler offers saved Work Orders that are in progress. Each choice shows the Work Order number, client and site address. For eligibility, the Project does not need Accepted status, and the order does not need an issued PDF. The site supplies the initial shift location. Existing project-only bookings retain their original reference. The Project Details pane also supports named participant roles and explicitly shared sites, so different builders can tender for the same physical site without merging their projects. Scheduler Settings lets administrators edit overtime rules and configure paid or unpaid automatic breaks, including thresholds, weekdays and repetition. Select an overtime or break rule from its dropdown to edit its settings in the adjacent pane; switching rules retains unsaved edits. Rule deletion asks for confirmation. Leaving edited settings asks whether to discard the changes. Existing break options start with automatic deductions disabled. The highest applicable pay multiplier is used. Current rules recalculate time-entry totals, with the rule version shown in the result. **Settings → Application Settings → Time zone** sets the local calendar for the entire organisation. Changing the zone recalculates overtime and penalty rates for completed shifts from their recorded times. Location recording saves a fresh fix at clock-in, then at most once every 30 minutes across browser tabs, reloads, movement and reconnects. Clock-out attempts a fresh final fix and still closes the shift if location is unavailable. The browser must remain open and location access must be available for periodic fixes; missed fixes remain visible as gaps.

SWMS reviewer and consultation names, positions and drawn signatures are saved as defaults on this computer and reused when creating a statement in another estimate or project. Opening an older statement preserves its recorded people and does not replace the shared defaults. Concurrent edits are checked before saving. New SWMS PDFs use the company details from Settings, red table borders and headers, and page numbers on the left; previously issued PDFs retain their original appearance.

If no folder is linked, the first successful project save links its folder. Saving elsewhere later does not change an existing folder link. Linking a folder does not move existing files. The linked path, shared pricing and older saves are stored in `C:\ESTIMATOR\app\.runtime\estimator.sqlite3` in the standard installation; `--database` changes that database location. Schema version 3 adds `app_preferences` while preserving previous settings and saves. Back up both the database and your project folder.

To receive somebody else's project, use **Load Project** to select their `.cf.json` file, or copy it into the linked folder and open it from **Projects**. Review its details before loading. The app validates the complete file and calculator source versions before replacing the estimate and all calculator drafts together. It retains the sender's pricing snapshot without changing the shared library. Project files are limited to 256 MB; incompatible calculator versions are rejected instead of silently reinterpreted. **Save** updates the open file; **Save As** lets you choose another file. Estimate edits are written when you save. Project status changes are saved immediately.

The **Older estimate-only saves** section has been removed from the page. Its historical SQLite records and separate calculator saves are retained for compatibility; no stored records are deleted.

The shared Project No., Client and Site Address come from the active estimate. **Edit Project** takes you to those fields from any page. All PDF downloads include those details and the Ceasefire ABN, phone and email header; empty details are shown as not recorded. Workbook filenames and source-hash footnotes are omitted from PDFs while internal calculation provenance remains available.

The original Quote estimator uses assessed coverage/product quantities, as its Excel Calculator does. The separate Calculators section now derives the geometry, thickness and material quantities specified in the three new workbooks. These remain separate workflows; there is no automatic, unspecified transfer into a priced quote.

## Where downloads are saved

All PDF and XLSX exports, including calculator templates and pricing workbooks, are saved beside the active project file. The app uses the server-issued file selection from **Save As**, **Load Project** or opening a located file in **Projects**; a browser cannot supply an arbitrary destination path. For a new or unlocated project, including a browser-uploaded project without a local file selection, exports go to the operating system's **Downloads** folder on the computer running ESTIMATOR. The success message shows the actual saved path.

An existing export is never overwritten: duplicate filenames receive a numbered suffix. **Save As** and opening another project change the destination for subsequent exports; **New project** clears it. Each export captures its destination when clicked, so changing projects while a file is being prepared does not redirect that file. If a selected project file has become stale or inaccessible, the export reports the problem and asks you to reopen the project or use **Save As**, without silently falling back to Downloads. Exporting does not save pending project or pricing changes.

**Documents → Documentation** groups authored downloads into PDF and XLSX tables.
Each row provides the existing export action and links to revisions generated
within the current project. Source-specific exports retain their normal item,
drawing or filter choices. New authored downloads started elsewhere in the app
also appear here. Certificate revisions come from the current project's existing
certificate store; they are not duplicated.

Revisions retain the exact generated bytes, including their original cover
sheets. Opening a revision never regenerates it. Save the project after generating
documents to retain its history; Save As carries that history to the selected
location. Copy the adjacent `.ceasefire-evidence` folder when moving the project.
Documentation verifies its manifest and each PDF/XLSX fingerprint on reopening.
It never guesses ownership from filenames or a shared folder, so pre-existing
untracked exports are not automatically imported into a project's history.

## Calculators

Choose **Calculators**, then **Steel (spray)**, **Steel (board)**, **Steel (intumescent)** or **Ductwork (spray/wrap)**. New main schedules start with one blank row and support up to 1,000 rows. **Add row** and **Undo remove** sit below each main schedule table; each row has its own **Remove** button. Removing a row clears all its editable inputs, including advanced fields, while its formula addresses and the remaining line numbers stay fixed. Added blank rows and removed rows are retained in project files. Editing a cleared row or reusing its slot retires its removal undo history so newer inputs cannot be overwritten. Steel schedules show a read-only Line column, and the spray and intumescent schedules have an editable Location column after it.

Steel spray has **START**, **SCHEDULE**, **SUMMARY**, **SETTINGS** and **FACTOR CALCS** tabs. Steel board has **START**, **SCHEDULE** and **BOARD SUMMARY**; SETTINGS and EXTRA BOARDS are hidden while their saved inputs remain active. The former spray LOOKUP tab is also hidden. Their source inputs, formulas and saved values remain intact, including historical additional-board allowances. Spray SUMMARY uses the original `BAGS` worksheet; board and duct SCHEDULE use their original `CALCULATOR` worksheet identities. Large schedules load a moving window of up to 60 rows as you scroll; every entered row still contributes to calculations, saved projects and reports. Editable fields have controls; calculated outputs distinguish populated values from blanks, with a separate highlight for published thickness. Zero is a populated value. Main sections use white text on red headings. Forms fit a phone, with comparison tables scrolling separately.

Steel (intumescent) opens on **SCHEDULE**, with **SUMMARY** and **SETTINGS** tabs. Member choices distinguish I/H beams and columns so the applicable FIRETEX beam limits remain explicit. Missing or blank FX6010 kit fields display and calculate with Australian estimates without rewriting the stored input map; other entered values remain editable. Nonzero or invalid legacy Part C still holds FX6010 quantities for review while DFT remains available.

Recently viewed calculator tabs reopen faster while their inputs remain unchanged. Editing inputs, importing a schedule, resetting or loading a project refreshes dependent results; **Recalculate** always requests a fresh calculation. Pricing navigation also retains unchanged controls and pending edits. Initial calculator loads and calculations after edits can still take longer. Saving and report downloads continue to use the complete current inputs.

Vermiculite **START** shows the operating rules directly. **SETTINGS** has six
global/product sections; Common Calculation Rules appear under Global Settings.
**FACTOR CALCS** has three helper sections. Choose a
folder tab to open a section; only that section is shown. Duct Product Settings
uses the same folder-tab presentation and selection behavior. Board Settings is hidden. Other settings still affect calculations and are
retained when you save or download. The browser remembers the open section while
you switch tabs. In vermiculite SCHEDULE, Section ID opens a native list of source
sections. SUMMARY shows the product summary first, then the **MATERIAL QUANTITIES**
heading and separate manual calculation.

The redundant **SETTINGS & RULES** banner is hidden in all three calculators. Board settings also hide the introductory source-constants/wastage note. Other settings notes and the underlying source content remain unchanged.

Board and duct product/section/detail choices also use native lists. Choices
that allow a custom value keep a separate editor for that value. Board purchasing
dimensions show mm and purchase area shows m². The board schedule title and live
warning appear directly above the member rows. Its duplicate CALCULATED SUMMARY
is hidden. BOARD SUMMARY retains the purchasing table without the overview cards.

Enter inputs directly, or click **Export Template**, fill its schedule in Excel and use **Import XLSX Schedule**. Import automatically displays rows through the last entered item, preserving physical order, gaps and partially completed entries. Formatting and generated line numbers do not create extra rows. Import replaces the complete schedule, including clearing unused old rows and advanced inputs omitted from the imported template, and preserves other calculator settings. It stays a draft until **Save / Save As**, which captures all calculators and the estimate together. Existing projects retain their exact inputs and automatically reveal populated rows even if older files have no row-display metadata. **Reset Calc** restores one blank schedule row and default settings as a draft; steel spray uses the user-selected material defaults described below. **Recalculate** remains in the calculator heading. All main schedule headings, cells and input controls are centred.

New steel-spray estimates start with blank direct yields and these bag-mass/estimating-density pairs (kg/bag, kg/m³): CAFCO 300 (20, 308), MANDOLITE CP2 (20, 388), FENDOLITE MII (20, 645), PERLIFOC HP ECO+ (17, 410), MONOKOTE MK-6 HY (21.8, 344), and MONOKOTE Z106 (22.2, 325). Yield used is calculated as bag mass divided by estimating density until a verified direct yield is entered. These are user-selected estimating inputs, not published installed densities or confirmed site yields. Existing saves retain their exact settings. Numeric material settings remain adjustable; **Material basis / reference** is read-only. Projects saved with the previous reviewed reference wording remain loadable and keep that wording. Z106 has its own Settings tab and bag quantities, and shares MK-6 HY technical thickness/fire-resistance lookups. The packaged source workbook is unchanged.

PERLIFOC HP ECO+ thicknesses use the separately verified private **FC21278-01-1** assessment (4 November 2025), including hollow beams and published periods through 360 minutes. Blank report entries remain unavailable. Existing saved inputs and prices are preserved; recalculating a Perlifoc draft uses the current assessment. See the [Perlifoc assessment policy](docs/PERLIFOC_ASSESSMENT.md) for supported cases, limits and private installation requirements. The original workbook remains unchanged.

Both steel-spray MONOKOTE Settings tabs have **Spray application basis** directly below **Waste allowance**, with **Injected** and **Uninjected** choices. MK-6 HY injection multiplies the selected base yield by 40/27, matching the Ductwork method adjustment; waste is applied separately. Z106 records the method without increasing yield: [GCP Australia's MONOKOTE Accelerator instructions](https://gcpat.com.au/en-gb/solutions/products/monokote-fireproofing/monokote-accelerator) specifically exclude Z-106/HY from injection yield gains. Direct yield still takes priority over bag mass divided by estimating density, and the method does not change technical thickness. New estimates default to Uninjected; older inputs without either field keep their previous quantities and are not rewritten. Project files and schedule imports retain the choice; current-draft reports use its resulting quantities.

Ductwork PRODUCT SETTINGS also has editable CAFCO and MONOKOTE MK-6 bag mass and estimating density. **Uncalibrated** working net yield uses bag mass divided by estimating density for each product; **Calibrated** retains its existing reference calculation, and the injection choice still applies its existing multiplier. The informational location/example text beside the penetration takeoff table is hidden in the browser; the technical takeoff table and source content remain available.

Direct yield takes priority. Estimating density is a material-consumption assumption, not installed coating density. Historical theoretical, batch/discontinuous and uninjected yield evidence is retained in the [developer yield review](docs/VERMICULITE_YIELD_REVIEW.md); it does not assert that the new rounded startup densities are published coverage. Settings omit date, source-ID and document-name metadata rows from their visible presentation; retained source evidence and saved basis text are not deleted. Source defaults can still be reproduced with explicit empty calculation inputs; saved work is never migrated silently.

Vermiculite SUMMARY shows total entered spray area, quantified coating volume, incomplete rows, and net and whole bags for every product. Whole bags come from the pooled BAGS calculation, including waste and withheld-quantity rules. They are not the sum of individually rounded schedule lines. The former duplicate PRODUCT ORDER SUMMARY table is hidden. Schedule status/source columns and the hidden single-member source worksheet remain available to calculations and reports.

The templates contain 1,000 prepared rows and reference instructions, with **no Line column**. They include only normal editable schedule inputs and omit advanced and calculated fields. Duct has eight inputs, board 12 and spray 13 including Location as its first column; board retains its existing input order. Physical row order determines line numbers when imported. Previous full templates, including advanced inputs, templates with an informational Line column and original templates with their exact legacy headings remain importable. Import accepts the exported values-only `.xlsx` layout, up to 5 MB; it does not map an arbitrary schedule layout or execute uploaded formulas. The [schedule extension mapping](docs/SCHEDULE_EXTENSION.md) explains the application ranges and preserved source coordinates.

Calculator numbers display two decimals at rest. Selecting a numeric input reveals its exact value, and editing retains full precision so small yields and tolerances cannot be rounded into different results. The source databases, calculated cells and material-basis text are read-only. Numeric settings remain adjustable, including formula-backed yields. Hiding the requested worksheet commentary does not remove exclusions, errors or withheld-quantity rules from calculation, purchasing totals or PDF reports.

**Download PDF Schedule** creates a branded **Full schedule** named **APPENDIX A.pdf** for any of the three calculators, from the current draft without saving it. It contains every populated main-schedule item, with thicknesses, protection/material areas, applicable bag, sheet or wrap quantities and main statuses. Unused blank slots are omitted; incomplete entries stay visible.

The main **Document** menu also provides **Download Full Schedule** and **Download Full Product Summary**. These combine the current Steel spray, Steel board, Ductwork and Firestopping schedules or product summaries into one PDF with section bookmarks. Their report titles are **Fire Protection Schedule** and **Full Product Summary**. Both show one shared project-details table first, followed by the calculator sections. Schedules with no entered rows are skipped; partially entered rows remain visible. The schedule contains no pricing. Both separate Firestopping schedule formats (PDF and XLSX) also omit pricing and include FRL, entered service size and orientation. Product summaries retain the captured project prices. Downloads use the company PDF header and do not save the drafts.

Large calculator schedules scroll inside the schedule table and load rows as needed, up to all 1,000 rows. Scrolling preserves entered values and line numbers; only the visible group of rows has live controls.

For a Duct **Count**, only Item and Level are required. A blank Manual Length creates a count-only record with no length or calculator quantity. Entering a positive length creates the existing measured count records; zero and negative lengths remain invalid.

**Download PDF Summary** creates the separate **Material quantities and summary** document. It contains the final product/material tables, ancillary quantities, closing totals and populated extra-board details. These sections are no longer appended to the schedule PDF. Both downloads use the same complete calculation, including editable settings and source limitations. The duplicate item-detail, single-member/manual-bag and settings appendices remain excluded. Spray and board ordering retain their pooled workbook rules; manual helpers are not added to schedule totals. Board and wrap do not use spray bags, and board reference box area remains distinct from actual board material area.

The board materials & summary PDF omits the display-rounding paragraph, the two pictured A8 ordering paragraphs, the EXTRA BOARDS heading/introduction/empty message and the source filename/hash paragraph. Populated extra-board items, all tables and totals, other warnings and the A31/A35 guidance remain. The full Excel register retains those notes and source details.

Every material-summary PDF places **CALCULATORS | MATERIALS & SUMMARY** beneath the Ceasefire logo, and every schedule PDF uses **CALCULATORS | FULL SCHEDULE** there. Steel (spray)'s summary omits the requested available-results, display-rounding and pooled-bag explanation paragraphs. Ductwork's summary omits the CAFCO/MONOKOTE calibration/example notes, FyreWrap interpretation note and **Working spray yields** section; its schedule PDF also omits the display-rounding sentence. Material-summary PDFs omit unused stock/product rows only when the relevant raw demand values are confirmed zero. Unknown, withheld, failed, negative and tiny nonzero quantities remain visible, and unresolved products are identified separately when necessary. Empty material tables are omitted. The calculation results and complete Excel registers retain their rows, qualifications and yield tables. All PDF and XLSX table headings and data are centred.

The calculator toolbar places **Download XLSX Schedule** before **Download PDF Schedule**, followed by **Download PDF Summary**. **Export Template**, **Reset Calc** and **Recalculate** use neutral styling in the calculator heading. Editable schedule Exposure values use normal-weight text; headings and technical reference labels keep their emphasis.

**Download XLSX Schedule** captures the same calculated draft as **APPENDIX A.xlsx**
for any of the three calculators, without saving it. Summary contains totals, material tables and source
qualifications; Schedule contains the used items with filters and statuses.
Board registers also include Extra boards. Numbers retain their exact values
and display two decimals. The register contains calculated values, not live
formulas: recalculate in the app and download again to update it. To prepare
inputs for import, continue using **Export Template** and **Import XLSX Schedule**.

Each section has Australian technical-document links with clearly identified manuals, product data, safety data and report availability. The copied duct fixing-guide text uses the user-approved first-row correction; quantity formulas are unchanged. The reviewed vermiculite material profile is a separately authorized commercial input change. See [calculator mapping and validation](docs/WORKBOOK_CALCULATORS.md) and [approved exceptions](docs/CALCULATOR_EXCEPTIONS.md).

## Data and pricing

- `data/baseline.json`: immutable import of 417 inventory records and 166 dropdown choices across 14 lookup groups, with original cells and workbook hashes.
- `data/calculator.json`: 64 unlocked inputs, 151 formulas and saved Excel results.
- `data/calculators/`: permanently packaged literals, databases, metadata and all 161,566 formulas from the three new workbooks. Runtime recalculates formulas; it never uses their cached answers.
- `data/calculator_documents.json`: Australian technical-document links and availability descriptions.
- `data/vermiculite_yield_defaults.json`: user-selected startup estimating inputs with historical evidence links, separate from the original source graph and existing saves.
- `.runtime/estimator.sqlite3`: shared pricing/settings, the linked project-folder preference, older estimate records and historical calculator saves; excluded from Git. Back this file up while the app is stopped.
- Your linked estimates folder and subfolders: complete `Quote name.cf.json` files, saved through **Save / Save As**. Older project contents remain supported after manually renaming a copy to `.cf.json`. Back up this folder separately from SQLite.

The original Calculator reads stored inventory selling prices. Those imported values remain exact until a pricing input is edited. Supplier/markup edits calculate `supplier × (1 + markup)`; explicit lookup-rate overrides take priority. The original baseline stays immutable. The last saved shared library lives in SQLite; complete project files carry their own catalog/pricing snapshot. Existing projects keep their products and prices after shared-library replacements. **Use current pricing** explicitly adopts the last saved shared library and flags removed selections for review; Save or Save As is required to store that change in the file.

The **Pricing to edit** selector keeps shared-library and project-pricing drafts separate. **Save pricing** persists the shared inventory, rates and yields for the next launch; displayed units follow the calculation. **Discard changes** restores the last saved shared library. **Reset Library** loads the application's original products, prices and values into the draft; save to persist them, or discard to return to the previous save. In Current project pricing, the corresponding action is **Apply project pricing**, and Discard returns to the last applied project prices. Resetting that scope changes only its draft until applied and then saved with Save or Save As.

**Product/Service** replaces the three visible name/description columns. Before it is edited, the app selects the longest nonempty existing description or name, keeping one original label rather than combining potentially conflicting details. An explicit label then takes precedence. Editing it changes display text without renaming the stable selection keys used by existing estimates. Those keys and the original descriptions remain internal compatibility data.

The pricing table has separate **Main Estimator groups** and **Firestopping Estimator groups** columns. **Main Estimator groups** and **Firestopping Estimator groups** both accept group names separated by semicolons. The first box controls the Main Estimator selection lists. The second controls the Firestopping product dropdowns such as Collar Type, Wrap Type and Materials. Existing libraries initially retain their source-derived Firestopping memberships; once edited, the saved group list is authoritative. **Yield** is one value shared by the item's yield-bearing Main Estimator uses. It accepts a nonnegative number, `blank` or `empty text`; these last two preserve different calculation behavior. Different saved yields show **Mixed** and remain unchanged until explicitly replaced. Every Yield cell is editable, including blank cells. Hover over the field to see its calculation units (`m² / unit` for area coverage or `m / unit` for mastic). An explicit numeric edit applies that value to every yield-bearing use; viewing the table preserves different saved values. A yield entered for an item without yield-bearing uses is stored as metadata and does not change calculation formulas. Item codes remain in saved data and workbook exchange but are hidden from this table. Product/Service helper notes and the separate Yield unit column are hidden.

All pricing rows expose Supplier price and Markup inputs with a read-only Sell price. For legacy manual prices and standalone rates, the existing sell value becomes the displayed supplier price with 0% markup. Editing either cost input calculates sell price as supplier price × (1 + markup). Untouched saved prices and historical project snapshots retain their exact values.

The pricing table has one read-only **Sell price** column, with no separate **Sell rate override** column or editor toggle. Change prices through Supplier price and Markup. Saved per-use rate overrides and pricing-workbook compatibility data remain intact, and existing projects keep their frozen pricing. Compatibility-rate notices are omitted from the visible table.

### Export or replace the pricing library

1. Click **Export Excel** in **Pricing Library** to download the supplied pricing workbook. If the library has been edited, the export uses the same template and includes all current items and unsaved edits across filters.
2. Edit the 12 columns on **Inventory & Rates**. The two group columns use semicolon-separated keys. **Yield unit** is derived from the Main Estimator groups. The **Instructions** sheet explains how to enter prices, yields and groups. Linked uses share the product's sell price.
3. Keep the Excel note attached to each existing **Product/Service** cell. The note links the row to a hidden sheet that preserves IDs, selection names, exact prices, individual yields, order and product properties. Sort the entire table so the notes stay with their rows. To remove a row, clear its editable cells and keep its note. Enter new products in blank rows without copying notes.
4. Click **Import Excel**, select the complete workbook, and review additions, removals and updates. Apply it to the selected pricing draft, then use **Save pricing** for the shared library or **Apply project pricing** for the active estimate. Earlier CLASSIFIRE exports still import with their original sheets and columns.

The workbook replaces the inventory and uses in full, including filtered or hidden rows. Exported strings are literal text. Import accepts the values-only CLASSIFIRE `.xlsx` template, with a 5 MB limit, 5,000 inventory records and 5,000 uses. Formulas, macros and external links are rejected.

The app retains Excel's unusual quantity adjustments, masking calculations, weekly access charging, unrounded intermediate prices and error results. It rounds money only for display; purchasing notes round positive quantities upward. See [Calculator specification](docs/CALCULATOR_SPEC.md) and [source mapping](docs/WORKBOOK_MAPPING.md).

## Verification

```powershell
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v
node --check static/app.js
node --check static/calculators.js
node --check static/penetration.js
node --check static/downloads.js
node --check static/libraries.js
node --check static/library-detail-text.js
node --check static/library-editor.js
node tests/test_ui.cjs
node tests/test_calculators_ui.cjs
node tests/test_project_ui.cjs
node tests/test_penetration_ui.cjs
node tests/test_downloads_ui.cjs
node tests/test_libraries_ui.cjs
node tests/test_library_detail_text.cjs
node tests/test_library_editor_ui.cjs
python scripts/build.py
```

For distribution, run `python scripts/build.py --release` from a clean, reviewed commit. This mode records the revision and SHA-256 digest of the ZIP. The command above builds a local development copy.

Node is only needed for JavaScript syntax and UI regression checks. Development requirements include pypdf for inspecting generated reports in tests. The build creates `dist/ceasefire-estimator.zip`, containing the application, imported data, the default CLASSIFIRE logo and retained original Ceasefire asset, README and `requirements.txt`. Extract it, install `python -m pip install -r requirements.txt`, then run `python -m estimator` in that directory. The archive does not bundle Python or installed packages.

The regression fixture contains **216 scenarios and 32,616 outputs independently recalculated by Microsoft Excel**. All 151 default results also match the source workbook's cached outputs. Excel refused to open the original XLSM copies through automation, so scenario capture used the original Calculator formulas in a fresh macro-free workbook with the original saved lookup values. This verifies formula and fixed-lookup parity; it does not prove execution of the original workbook's external-link refresh. Source filters and inventory links are independently checked by the importer.

The three new XLSX calculators have separate native Microsoft Excel fixtures: every source formula, 300 corrected duct text outputs, and 258,039 varied outputs over 3,471 schedule cases. Those captures recalculate disposable copies of the actual original XLSX workbooks. Their committed fixtures run without Excel or OneDrive. See the mapping document for coverage, numeric tolerances and regeneration instructions.

To verify the import against the original files:

```powershell
$env:ESTIMATOR_WORKBOOK_DIR = 'C:\ESTIMATOR'
$env:ESTIMATOR_CALCULATOR_SOURCE_DIR = 'PATH TO BYTE-IDENTICAL ORIGINAL CALCULATOR WORKBOOKS'
python -m unittest discover -s tests -v
```

The second directory must contain the three original calculator filenames and
recorded source bytes. Editable OneDrive copies can differ after Excel saves
them. Strict reconstruction reports those differences even when separately
audited calculations agree; it never updates the frozen app source automatically.
See the [integrity audit](docs/CALCULATOR_INTEGRITY_AUDIT.md) and the later
[FyreWrap source reconciliation](docs/FYREWRAP_RULE_REVIEW.md).

Without the files, two source-reconstruction tests skip; all committed Excel fixtures still run. Tests also cover pricing workbook round trips, complete replacements, invalid imports, pricing links, quote metadata/names, deterministic work summaries, display precision and saved-quote isolation. Oracle regeneration is optional developer tooling and needs Microsoft Excel, PowerShell 7, and openpyxl; see `docs/CALCULATOR_SPEC.md`.

## Operating boundary

This is a single-computer application bound to `127.0.0.1`. Complete first-run administrator setup locally. Staff then sign in using their named Scheduler accounts. The server checks request hosts and origins, enforces access roles, limits request sizes and uses parameterized SQLite queries. The browser's application assets are bundled. Optional Google driving-route requests require setup and an explicit user action. Public hosting requires a separate security and deployment design. See [local staff access](docs/CRM.md#local-staff-access-and-signer-recovery).

## Address suggestions

Type two characters to search saved addresses. From the third character, CLASSIFIRE also searches the national register and Photon. Saved matches appear first, followed by national matches and then OpenStreetMap matches. You can select a suggestion or finish typing the address yourself. Photon uses data © OpenStreetMap contributors, licensed under the ODbL. [Photon](https://github.com/komoot/photon) · [OpenStreetMap attribution](https://www.openstreetmap.org/copyright)

- **Australia (AUD)** uses Geoscience Australia’s Digital Atlas National Address Points service, which publishes physical addresses from G-NAF. The default service requires no key. Before using a G-NAF address to send mail, verify from a secondary source that the address can receive mail. Incorporates or developed using G-NAF © Geoscape Australia licensed by the Commonwealth of Australia under the Open Geo-coded National Address File (G-NAF) End User Licence Agreement. [National Address Points](https://www.arcgis.com/home/item.html?id=41473f0c760842a38cb3bcf6a3f91935) · [G-NAF data and licence](https://data.gov.au/data/dataset/geocoded-national-address-file-g-naf)
- **New Zealand (NZD)** uses current physical addresses in the NZ Addresses register from Toitū Te Whenua Land Information New Zealand, licensed under CC BY 4.0. The live service requires no key. [NZ Addresses](https://data.linz.govt.nz/layer/123113-nz-addresses/)

**Optional Australian service.** To use the open-source `lst97/gnaf-autocomplete` server, set `CLASSIFIRE_GNAF_API_KEY` in the CLASSIFIRE server’s environment before launch. A key alone uses `https://gnaf.lst97.dev`. For a self-hosted copy, also set `CLASSIFIRE_GNAF_URL` to its HTTPS base URL or to a local address such as `http://127.0.0.1:8000`. Obtain the key from that server’s key-management page. CLASSIFIRE sends it in the `X-API-Key` header. It makes a server-side request with no browser `Referer` or `Origin`, which the upstream service supports under its per-key rate limit. The server software is licensed under AGPL v3. [gnaf-autocomplete setup and authentication](https://github.com/lst97/gnaf-autocomplete#api-key-authentication)

**Optional local New Zealand index.** Download NZ Addresses layer 123113 as a CSV or a ZIP containing one CSV. Keep the `full_address` and `address_lifecycle` columns. From the application directory, run the following command with the path to your export. [Download NZ Addresses](https://data.linz.govt.nz/layer/123113-nz-addresses/)

```powershell
python scripts/import_linz_addresses.py "C:\Downloads\nz-addresses.zip"
```

The importer builds a SQLite search index at `.runtime/linz-addresses.sqlite3`. If you start CLASSIFIRE with a custom `--database` path, pass `--output` to the importer and place `linz-addresses.sqlite3` beside that database. CLASSIFIRE tries the local index first for NZ national matches and queries the live LINZ service when it finds none. Run the same import command with a fresh export to update the index.

## Estimate driving distance and time

In **Estimates → Access & Travel**, Driving Distance and Estimated ETA show the one-way road distance and typical driving time from your device’s current location to the project’s **Site Address**. Allow location access in your browser to see the figures. Travel charges are calculated separately.

Australian and New Zealand routes work by default with an internet connection. Enter a street number, street name and locality for the site. CLASSIFIRE looks up the site in the relevant national address service (G-NAF or LINZ), then sends your current coordinates and the site coordinates to the FOSSGIS OSRM driving service. The public service is intended for occasional lookups, and CLASSIFIRE caches recent results in memory. [FOSSGIS routing service and usage policy](https://routing.openstreetmap.de/about.html)

If your organisation already uses openrouteservice, setting `OPENROUTESERVICE_API_KEY` in the server environment selects HeiGIT’s geocoder and driving directions after restart.

## Google Maps travel information

The separate Google Maps integration supports map links and explicit route lookups. Map links work without an API key. Google driving estimates require Google Maps Platform billing, Routes API and a server key restricted to that API.

The application server reads `CEASEFIRE_GOOGLE_MAPS_API_KEY` at startup. Configure it in the application account's environment before launching the app; never put it in source, browser storage or project files. The key is never returned through the status or route endpoints. Without a key, the interface shows setup instructions and makes no Google API calls.

Current location is read only after choosing **Use current location**. Only an explicit **Check driving route** sends the selected origin and project address to Google. Addresses, coordinates and route results are not persisted or used to set quote charges. Requests have a fixed HTTPS destination, timeout, bounded response and a per-server concurrency/rate limit. Changing either location clears results and ignores stale replies.

The PDF editor's Azure Aura Red cursors are credited to Cursors-4U.com. The application owner confirmed separate commercial permission. Original copyright/license notices are retained in `static/cursors`; web images use proportionally scaled hotspots. No operating-system cursor scheme is installed.
