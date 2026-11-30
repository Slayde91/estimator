"""Explicit disposable native WebView2 acceptance; no debugging listener or JS API."""

import hashlib
import json
from pathlib import Path
import secrets
import threading
import time
import traceback
import zipfile

from .catalog import ROOT
from .desktop_seed import safe_directory

STANDARD_NAVIGATION = (
    ('home', 'Home', 'house'), ('contacts', 'Contacts', None), ('projects', 'Projects', 'folders'),
    ('documents', 'Documents', None), ('estimate', 'Estimates', 'sigma'),
    ('calculators', 'Calculators', 'calculator'), ('pricing', 'Libraries', 'book-open'),
    ('scheduler', 'Scheduler', None), ('help', 'Help', 'circle-help'), ('settings', 'Settings', 'settings'),
)

STANDARD_NAVIGATION_ARTWORK = {
    'contacts': {'paths': ['M2 7h4m-4 5h4m-4 5h4m3-1c0-3 6-3 6 0'], 'circles': [['12', '9', '2']]},
    'documents': {'paths': ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6M8 13h8M8 17h8'], 'circles': []},
    'scheduler': {'paths': ['M12 6v6l4 2'], 'circles': [['12', '12', '10']]},
}


def synthetic_seed(directory):
    """Source-checkout diagnostics use empty public content, never live data."""
    from .desktop_seed_content import empty_library_edits, encoded
    from .firestopping_library import empty_library
    directory.mkdir()
    (directory / 'reference-library').mkdir()
    values = {'pricing.json': {'inventory': {}, 'rates': {}},
              'library-edits.json': empty_library_edits(), 'reference-library/library.json': empty_library()}
    files = []
    for name in sorted(values):
        content = encoded(values[name]).encode('utf-8')
        (directory / name).write_bytes(content)
        files.append({'path': name, 'size': len(content), 'sha256': hashlib.sha256(content).hexdigest()})
    manifest = {'schema_version': 1, 'files': files, 'pricing': {'path': 'pricing.json'},
                'library': {'path': 'reference-library/library.json'}, 'library_edits': {'path': 'library-edits.json'}}
    manifest['id'] = hashlib.sha256(encoded(manifest).encode('utf-8')).hexdigest()
    (directory / 'manifest.json').write_text(encoded(manifest), encoding='utf-8')


class NativeProbe:
    def __init__(self, window):
        from System import Func, Object
        self.window, self.control, self.callback = window, window.native.webview, Func[Object]

    def script(self, source):
        # ExecuteScriptAsync evaluates source directly. pywebview.evaluate_js
        # wraps eval(), which is deliberately prohibited by the application's CSP.
        task = self.control.Invoke(self.callback(lambda: self.control.ExecuteScriptAsync(source)))
        if not task.Wait(15000):
            raise TimeoutError('Native WebView2 script timed out.')
        return json.loads(str(task.Result))

    def wait(self, source, seconds=40):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            result = self.script(source)
            if result:
                return result
            time.sleep(.15)
        raise TimeoutError('Native acceptance condition timed out: ' + source[:200])

    def click(self, selector):
        self.script(f'document.querySelector({json.dumps(selector)}).click();')

    def fill(self, selector, value):
        self.script(f'(() => {{ const element=document.querySelector({json.dumps(selector)}); element.value={json.dumps(value)}; element.dispatchEvent(new Event("input",{{bubbles:true}})); }})();')

    def window_geometry(self):
        from System.Windows.Forms import Screen

        def inspect():
            form = self.window.native
            area = Screen.FromControl(form).WorkingArea
            return json.dumps({'bounds': [form.Left, form.Top, form.Width, form.Height],
                               'minimum': [form.MinimumSize.Width, form.MinimumSize.Height],
                               'working_area': [area.X, area.Y, area.Width, area.Height]})

        return json.loads(str(self.control.Invoke(self.callback(inspect))))

    def screenshot(self, path):
        from System.IO import MemoryStream
        from Microsoft.Web.WebView2.Core import CoreWebView2CapturePreviewImageFormat
        stream = MemoryStream()
        try:
            task = self.control.Invoke(self.callback(lambda: self.control.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream)))
            if not task.Wait(15000):
                raise TimeoutError('Native WebView2 capture timed out.')
            path.write_bytes(bytes(stream.ToArray()))
        finally:
            stream.Dispose()


def notification_text(selector):
    """Read a notice's visible copy without its separate dismiss control."""
    return ('[...document.querySelector(' + json.dumps(selector) + ').childNodes]'
            '.filter(node => !node.classList?.contains("notification-dismiss"))'
            '.map(node => node.textContent).join("")')


def self_test(data_directory, output_report):
    """Only new directories are accepted; production user state is never reused."""
    from .desktop import run
    from .native_dialogs import SaveSelection
    from .project_library import file_fingerprint
    directory, report_path = Path(data_directory).absolute(), Path(output_report).absolute()
    safe_directory(directory)
    safe_directory(report_path.parent)
    if directory.exists() or directory.is_relative_to(ROOT) or any(path.exists() or path.is_symlink() for path in (report_path, report_path.with_suffix('.png'), report_path.with_suffix('.failure.png'))):
        raise ValueError('Desktop self-test requires a new disposable directory outside the program and a new report file.')
    directory.parent.mkdir(parents=True, exist_ok=True)
    report_path.parent.mkdir(parents=True, exist_ok=True)
    seed = ROOT / 'factory-seed'
    if not seed.is_dir():
        seed = directory.with_name(directory.name + '-synthetic-seed')
        if seed.exists():
            raise ValueError('The synthetic seed diagnostic path already exists.')
        synthetic_seed(seed)
    project = directory / 'native-project.cf.json'
    report = {'completed': False, 'renderer': 'edgechromium', 'edition': 'standard', 'checks': [], 'errors': []}
    done = threading.Event()
    def checkpoint(stage):
        report['stage'] = stage
        report_path.write_text(json.dumps(report, indent=2), encoding='utf-8')

    class Dialogs:
        def choose_save(self, initial_directory, filename):
            return SaveSelection(str(project), file_fingerprint(project))
        def choose_open(self, initial_directory):
            return str(project)
        def choose_folder(self, initial_directory):
            return str(directory)

    def mounted(window, controller, origin):
        cold_started = time.monotonic()
        phase_lock = threading.Lock()
        phase = {'generation': 0, 'timer': None}

        def arm_deadline(name):
            with phase_lock:
                if phase['timer']:
                    phase['timer'].cancel()
                phase['generation'] += 1
                generation = phase['generation']

                def deadline():
                    with phase_lock:
                        if done.is_set() or generation != phase['generation']:
                            return
                        report['errors'].append('Native ' + name + ' exceeded its 180 second deadline.')
                        checkpoint('timeout')
                    with controller._lock:
                        controller._approved = True
                    window.destroy()

                timer = threading.Timer(180, deadline)
                timer.daemon = True
                phase['timer'] = timer
                timer.start()

        def cancel_deadline():
            with phase_lock:
                phase['generation'] += 1
                if phase['timer']:
                    phase['timer'].cancel()

        def cold_remaining():
            remaining = 180 - (time.monotonic() - cold_started)
            if remaining <= 0:
                raise TimeoutError('Native first-launch readiness exceeded 180 seconds.')
            return remaining

        arm_deadline('first-launch readiness')
        window.events.closed += cancel_deadline
        checkpoint('native window configured')
        report['requests'], report['responses'] = [], []
        def requested(request):
            report['requests'].append(request.url)
            checkpoint('native request')
        def responded(response):
            report['responses'].append({'url': response.url, 'status': response.status_code})
            checkpoint('native response')
        window.events.request_sent += requested
        window.events.response_received += responded
        window.events.before_show += lambda: checkpoint('native before show completed')
        window.events.before_load += lambda: checkpoint('native document before load')
        window.events.shown += lambda: checkpoint('native form shown')
        def native_events():
            control = window.native.webview
            def initialized(sender, event):
                report['native'] = {'source': str(control.Source), 'requested': str(window.real_url), 'visible': bool(window.native.Visible)}
                checkpoint('WebView2 initialized ' + str(event.IsSuccess))
            control.CoreWebView2InitializationCompleted += initialized
            control.NavigationStarting += lambda sender, event: checkpoint('native navigating ' + str(event.Uri))
            control.NavigationCompleted += lambda sender, event: checkpoint('native navigation complete ' + str(event.IsSuccess))
        window.events.before_show += native_events
        def check():
            try:
                checkpoint('native document loaded')
                probe = NativeProbe(window)
                checkpoint('native script probe starting')
                probe.wait('document.querySelector("#staff-login [name=name]")?.disabled === false && !!window.chrome?.webview', seconds=cold_remaining())
                probe.fill('#staff-login [name=name]', 'Disposable desktop administrator')
                probe.fill('#staff-login [name=email]', 'native-acceptance@example.test')
                probe.fill('#staff-login [name=password]', secrets.token_urlsafe(32))
                probe.click('#staff-login [type=submit]')
                probe.wait('window.CeasefireDesktop?.status().ready === true && !!window.chrome?.webview', seconds=cold_remaining())
                assert probe.script('window.ClassifireAccess.user?.role') == 'admin'
                report['checks'].append('First-run staff setup opened an authenticated native application')
                frame = probe.window_geometry()
                report['native_frame'] = frame
                left, top, width, height = frame['bounds']
                area_left, area_top, area_width, area_height = frame['working_area']
                assert area_left <= left and area_top <= top
                assert left + width <= area_left + area_width and top + height <= area_top + area_height
                assert 0 < frame['minimum'][0] <= width and 0 < frame['minimum'][1] <= height
                report['checks'].append('Native frame and minimum size fit within the monitor working area')
                assert probe.script('window.CeasefireDesktop.status().takeoffs') is False
                assert probe.script('!!document.querySelector("[data-view=takeoffs]") || typeof window.CeasefireTakeoffs !== "undefined"') is False
                assert probe.script('document.querySelector("#view-home").hidden') is False
                report['checks'].append('Native standard UI rendered without TAKEOFFS')
                probe.wait('window.ClassifireBoot?.state === "ready"', seconds=cold_remaining())
                # The SVG measurement below targets the Rouge et Noir artwork.
                # CLASSIFIRE's default header uses a separate masked icon set.
                assert probe.script('document.documentElement.dataset.theme') == 'cyberpunk-classifire'
                for theme in ('ocean', 'ceasefire'):
                    probe.click('#theme-toggle')
                    probe.wait(f'document.documentElement.dataset.theme === "{theme}"')
                navigation_icons = probe.wait('''(() => {
                    const icons=[...document.querySelectorAll(".app-header nav .nav-icon svg, .app-header nav .nav-icon img")];
                    return icons.length === EXPECTED_ICON_COUNT && icons.map(icon=>{
                        const a=icon.getBoundingClientRect(),button=icon.closest("button"),b=button.getBoundingClientRect();
                        const label=button.querySelector(".nav-page-label"),c=label?.getBoundingClientRect();
                        return {width:a.width,height:a.height,cssWidth:getComputedStyle(icon).width,cssHeight:getComputedStyle(icon).height,
                            artSize:getComputedStyle(button).getPropertyValue("--nav-art-size").trim(),zoom:getComputedStyle(button.closest(".header-navigation")).zoom,stroke:icon.getAttribute("stroke-width"),src:icon.getAttribute("src"),
                            name:icon.getAttribute("data-lucide"),destination:button.dataset.view,viewBox:icon.getAttribute("viewBox"),fill:icon.getAttribute("fill"),
                            artwork:{paths:[...icon.querySelectorAll('path')].map(path=>path.getAttribute('d')),circles:[...icon.querySelectorAll('circle')].map(circle=>['cx','cy','r'].map(name=>circle.getAttribute(name)))},
                            hidden:icon.getAttribute("aria-hidden"),focusable:icon.getAttribute("focusable"),
                            centreX:a.x+a.width/2-b.x-b.width/2,centreY:a.y+a.height/2-b.y-b.height/2,
                            label:label?.textContent.trim(),labelVisible:!!c&&c.width>0&&c.height>0&&getComputedStyle(label).visibility==="visible",
                            labelBelow:!!c&&c.top>=a.bottom+3.8,labelCentreX:c?c.x+c.width/2-b.x-b.width/2:null,
                            contained:!!c&&a.left>=b.left&&a.top>=b.top&&a.right<=b.right&&c.left>=b.left&&c.right<=b.right&&c.bottom<=b.bottom,
                            stackCentreY:c?(Math.min(a.top,c.top)+Math.max(a.bottom,c.bottom))/2-b.y-b.height/2:null};
                    });
                })()'''.replace('EXPECTED_ICON_COUNT', str(len(STANDARD_NAVIGATION))))
                report['navigation_icons'] = navigation_icons
                vectors = [icon for icon in navigation_icons if icon['src'] is None]
                images = [icon for icon in navigation_icons if icon['src'] is not None]
                assert len(vectors) == len(STANDARD_NAVIGATION) and not images
                assert [(icon['destination'], icon['label'], icon['name']) for icon in vectors] == list(STANDARD_NAVIGATION)
                for icon in vectors:
                    if icon['destination'] in STANDARD_NAVIGATION_ARTWORK:
                        assert icon['artwork'] == STANDARD_NAVIGATION_ARTWORK[icon['destination']]
                assert all(icon['stroke'] == '2' and icon['viewBox'] == '0 0 24 24' and icon['fill'] == 'none' for icon in vectors)
                assert all(icon['hidden'] == 'true' and icon['focusable'] == 'false' for icon in vectors)
                assert all(abs(icon['width'] - 26 * (.65 * 1.2)) < .02 and abs(icon['height'] - 26 * (.65 * 1.2)) < .02 for icon in vectors)
                assert all(icon['artSize'] == '26px' and icon['zoom'] == '0.78' for icon in vectors)
                # Page names now sit beneath the artwork. Centre the complete
                # icon/label stack rather than the icon alone within its button.
                assert all(icon['labelVisible'] and icon['labelBelow'] and icon['contained'] for icon in vectors)
                assert all(abs(icon['centreX']) < .5 and abs(icon['labelCentreX']) < .5 and abs(icon['stackCentreY']) < .5 for icon in vectors)
                help_icon = next(icon for icon in vectors if icon['name'] == 'circle-help')
                alignment = {'x': help_icon['centreX'], 'y': help_icon['stackCentreY'], 'icon_y': help_icon['centreY']}
                assert abs(alignment['x']) < .5 and abs(alignment['y']) < .5
                report['help_icon_alignment'] = alignment
                report['checks'].append('Native preview SVG navigation icons render 20% larger than the previous 65% scale of their original 26 pixels, decorative, consistently stroked and centred above visible page names')
                probe.script('window.nativeQaCsp=[]; document.addEventListener("securitypolicyviolation",event=>window.nativeQaCsp.push(event.effectiveDirective));')
                probe.click('[data-view="contacts"]')
                probe.wait('!document.querySelector("#view-contacts").hidden && document.querySelectorAll("#contacts-root .project-kanban-column").length === 4')
                assert probe.script('Array.from(document.querySelectorAll("#contacts-root .project-kanban-column"),column=>column.dataset.status)') == ['New', 'Qualified', 'Converted', 'Disqualified']
                report['checks'].append('Packaged Contacts opened the four-column Leads board')
                probe.click('[data-view="settings"]')
                probe.wait('!document.querySelector("#view-settings").hidden && !document.querySelector("#company-settings-save").disabled && '
                           + notification_text('#company-settings-status') + ' === "Saved" && document.querySelector("#theme-toggle").dataset.themeReady === "true"')
                assert probe.script('!!document.querySelector("#company-name").value')
                for theme in ('midnight', 'modern-simple', 'modern-simple-crimson',
                              'modern-colour', 'modern-plum', 'cyberpunk', 'cyberpunk-classifire'):
                    probe.click('#theme-toggle')
                    probe.wait(f'document.documentElement.dataset.theme === "{theme}"')
                report['checks'].append('Native company settings loaded and packaged themes switched correctly')
                probe.click('[data-view="estimate"]')
                # The complete private catalogue performs its deterministic cold
                # validation here. Give first-launch readiness a separate bound;
                # do not spend the edit/save/export/close journey's time budget.
                probe.wait('document.querySelector("#calculation-status").textContent === "Calculated" && window.CeasefireDesktop.status().busy === false && document.querySelector("#sum-total").textContent !== "—"', seconds=cold_remaining())
                report['cold_readiness_seconds'] = round(time.monotonic() - cold_started, 3)
                checkpoint('native first-launch ready')
                arm_deadline('acceptance journey')
                assert probe.script('document.querySelector("#project-no").readOnly') is True
                assert probe.script('document.querySelector("#project-no").value') == ''
                probe.fill('#client', 'Disposable desktop acceptance')
                # Complete this disposable Project before exercising first-save
                # numbering; the native save/cancel/load assertions stay intact.
                for selector, value in (
                        ('#site-address', '1 Synthetic Desktop Street'),
                        ('#project-contact-name', 'Synthetic Desktop Contact'),
                        ('#project-contact-phone', '0400 000 001'),
                        ('#project-contact-email', 'desktop@example.test')):
                    probe.fill(selector, value)
                probe.wait('document.querySelector("#calculation-status").textContent === "Calculated" && window.CeasefireDesktop.status().busy === false && document.querySelector("#sum-total").textContent !== "—"')
                baseline = probe.script('document.querySelector("#sum-total").textContent')
                probe.click('#save-current-project')
                probe.wait('document.querySelector("#project-save-state").textContent === "Saved project"')
                saved = json.loads(project.read_text(encoding='utf-8'))
                assert saved['version'] == 1 and 'takeoffs' not in saved
                assert saved['estimate']['project_no'] == 'PN-01'
                assert probe.script('document.querySelector("#project-no").value') == 'PN-01'
                assert all(entry['workspace']['estimate']['project_no'] == 'PN-01' for entry in saved['estimates'])
                report['checks'].append('Save As assigned readonly PN-01 through the native project API and wrote version 1')
                probe.fill('#client', 'UNSAVED LATER EDIT')
                probe.wait('document.querySelector("#project-save-state").textContent === "Unsaved changes"')
                probe.click('#load-project')
                probe.wait('document.querySelector("#discard-dialog").open')
                probe.click('#discard-dialog [value="confirm"]')
                probe.wait('document.querySelector("#project-no").value === "PN-01" && document.querySelector("#client").value === "Disposable desktop acceptance" && document.querySelector("#project-save-state").textContent === "Saved project"')
                probe.wait('document.querySelector("#calculation-status").textContent === "Calculated" && window.CeasefireDesktop.status().busy === false && document.querySelector("#sum-total").textContent !== "—"')
                assert probe.script('document.querySelector("#sum-total").textContent') == baseline
                report['checks'].append('Reopen preserved saved details, prices and calculated quote output')
                probe.click('#download-quote-pdf')
                pdf_link = '#app-message .notification-file-link[href^="/api/download-files/"]'
                probe.wait(f'document.querySelector({json.dumps(pdf_link)})?.textContent.endsWith(".pdf")')
                pdfs = list(directory.glob('*.pdf'))
                assert pdfs and all(file.read_bytes().startswith(b'%PDF') for file in pdfs)
                assert probe.script(f'document.querySelector({json.dumps(pdf_link)}).textContent') in {file.name for file in pdfs}
                probe.wait('window.CeasefireDesktop.status().busy === false && document.querySelector("#project-save-state").textContent === "Saved project"')
                assert json.loads(project.read_text(encoding='utf-8'))['documentation']['revision_count'] == 1
                report['checks'].append('PDF download completed its automatic project save with the new revision history')
                for calculator_id, label in (('steel_vermiculite', 'Steel spray'), ('steel_intumescent', 'Steel intumescent'), ('steel_board', 'Steel board'), ('ductwork', 'Duct')):
                    before = set(directory.glob('*.xlsx'))
                    # Use the public disclosure for every destination; a prior
                    # choice closes it. IDs keep exports independent of order.
                    probe.click('#calculator-navigation-toggle')
                    steel = calculator_id in ('steel_vermiculite', 'steel_intumescent', 'steel_board')
                    probe.wait('!document.querySelector("#calculator-navigation-menu").hidden')
                    if steel:
                        probe.click('#steel-calculator-navigation-toggle')
                        probe.wait('!document.querySelector("#steel-calculator-navigation-menu").hidden && JSON.stringify([...document.querySelectorAll("#steel-calculator-navigation-menu button")].map(button=>button.dataset.calculatorId).sort()) === JSON.stringify(["steel_intumescent","steel_vermiculite","steel_board","steel_factors"].sort())')
                    selector = f'#calculator-navigation-menu button[data-calculator-id="{calculator_id}"]'
                    probe.wait(f'!!document.querySelector({json.dumps(selector)}).getClientRects().length')
                    probe.click(selector)
                    probe.wait(f'document.querySelector({json.dumps(selector)}).getAttribute("aria-pressed") === "true"')
                    probe.wait('document.querySelector("#calculator-navigation-menu").hidden && document.querySelector("#steel-calculator-navigation-menu").hidden')
                    # Export availability alone can precede the first worksheet
                    # response. Require calculated, rendered content as well.
                    probe.wait('!document.querySelector("#calculator-workspace").hidden && !document.querySelector("#calculator-excel").disabled && document.querySelector("#calculator-grid").getAttribute("aria-busy") === "false" && !!document.querySelector("#calculator-grid table") && !document.querySelector("#calculator-grid").textContent.includes("Loading this worksheet")')
                    probe.script('document.querySelector("#calculator-message").textContent="";')
                    workbook_link = '#calculator-message .notification-file-link[href^="/api/download-files/"]'
                    probe.click('#calculator-excel')
                    probe.wait(f'document.querySelector({json.dumps(workbook_link)})?.textContent.endsWith(".xlsx")')
                    outputs = set(directory.glob('*.xlsx')) - before
                    assert len(outputs) == 1
                    workbook = outputs.pop()
                    assert probe.script(f'document.querySelector({json.dumps(workbook_link)}).textContent') == workbook.name
                    with zipfile.ZipFile(workbook) as archive:
                        assert 'xl/workbook.xml' in archive.namelist()
                    report['checks'].append(label + ' native XLSX export wrote a verified workbook')
                    probe.wait('window.CeasefireDesktop.status().busy === false && document.querySelector("#project-save-state").textContent === "Saved project"')
                # Factor Calcs is a view of the existing spray calculator, not
                # another persisted calculator or a separate input draft.
                shared_inputs = probe.script('window.CeasefireCalculators.projectSnapshot()')
                assert 'steel_vermiculite' in shared_inputs and 'steel_factors' not in shared_inputs
                probe.click('#calculator-navigation-toggle')
                probe.wait('!document.querySelector("#calculator-navigation-menu").hidden')
                probe.click('#steel-calculator-navigation-toggle')
                probe.wait('!document.querySelector("#steel-calculator-navigation-menu").hidden')
                probe.click('#steel-calculator-navigation-menu button[data-calculator-id="steel_factors"]')
                probe.wait('document.querySelector("#steel-calculator-navigation-menu button[data-calculator-id=steel_factors]").getAttribute("aria-pressed") === "true" && document.querySelector("#calculator-title").textContent === "Factor Calcs" && document.querySelector("#calculator-workspace").dataset.calculatorKind === "steel_vermiculite" && document.querySelector("#calculator-grid").getAttribute("aria-busy") === "false" && !!document.querySelector("#calculator-grid table")')
                factor_buttons = '.calculator-workspace-toolbar #calculator-pages > button'
                assert probe.script(f'[...document.querySelectorAll({json.dumps(factor_buttons)})].map(b => b.dataset.calculatorSettingsSection)') == ['A341', 'A356']
                for index, (section, cell) in enumerate((('A341', 'D346'), ('A356', 'D358'), ('A341', 'D346'))):
                    if index:
                        probe.click(f'{factor_buttons}[data-calculator-settings-section="{section}"]')
                    probe.wait(f'''[...document.querySelectorAll({json.dumps(factor_buttons)})].every(button => {{
                        const active = button.dataset.calculatorSettingsSection === "{section}";
                        const panel = document.getElementById(button.getAttribute("aria-controls"));
                        return button.getClientRects().length && document.querySelector("#calculator-grid").contains(panel)
                            && panel.getAttribute("aria-labelledby") === button.id
                            && button.getAttribute("aria-expanded") === String(active)
                            && Boolean(panel.getClientRects().length) === active
                            && (!active || !!panel.querySelector("[data-calculator-cell={cell}]")?.getClientRects().length);
                    }})''')
                assert probe.script('window.CeasefireCalculators.projectSnapshot()') == shared_inputs
                probe.click('#calculator-navigation-toggle')
                probe.wait('!document.querySelector("#calculator-navigation-menu").hidden')
                probe.click('#steel-calculator-navigation-toggle')
                probe.wait('!document.querySelector("#steel-calculator-navigation-menu").hidden')
                probe.click('#steel-calculator-navigation-menu button[data-calculator-id="steel_vermiculite"]')
                probe.wait('document.querySelector("#steel-calculator-navigation-menu button[data-calculator-id=steel_vermiculite]").getAttribute("aria-pressed") === "true" && !document.querySelector("#calculator-pages").hidden && document.querySelector("#calculator-sheet-title").textContent === "SCHEDULE" && document.querySelector("#calculator-grid").getAttribute("aria-busy") === "false" && !!document.querySelector("#calculator-grid table")')
                assert probe.script('window.CeasefireCalculators.projectSnapshot()') == shared_inputs
                report['checks'].append('Both Factor Calcs toolbar buttons open their linked panels and return to the spray schedule with the exact shared inputs')
                report['checks'].append('PDF export wrote verified bytes through controlled download API')
                probe.click('[data-view="estimate"]')
                probe.wait('window.CeasefireDesktop.status().busy === false')
                probe.screenshot(report_path.with_suffix('.png'))
                assert probe.script('window.nativeQaCsp') == []
                probe.fill('#client', 'UNSAVED CLOSE GUARD')
                window.destroy()
                probe.wait('document.querySelector("#discard-dialog").open')
                probe.click('#discard-dialog [value="cancel"]')
                probe.wait('!document.querySelector("#discard-dialog").open')
                assert probe.script('document.querySelector("#client").value') == 'UNSAVED CLOSE GUARD'
                report['checks'].append('Native close was cancelled and preserved the unsaved draft')
                for _ in range(100):
                    if controller._nonce is None:
                        break
                    time.sleep(.05)
                assert controller._nonce is None
                window.destroy()
                probe.wait('document.querySelector("#discard-dialog").open')
                probe.click('#discard-dialog [value="confirm"]')
                report['checks'].append('Explicit close-without-saving completed native lifecycle')
                report['completed'] = True
            except Exception:
                report['errors'].append(traceback.format_exc())
                checkpoint('failed')
                try:
                    probe.screenshot(report_path.with_suffix('.failure.png'))
                except Exception:
                    pass
                # This diagnostic owns exclusively the newly created disposable
                # window. It cannot approve closing a normal production session.
                with controller._lock:
                    controller._approved = True
                window.destroy()
            finally:
                done.set()
                cancel_deadline()
        # Authenticating navigates the same native window to a second document.
        started = threading.Lock()
        def start_probe():
            if started.acquire(blocking=False):
                threading.Thread(target=check, name='NativeAcceptance', daemon=True).start()
        window.events.loaded += start_probe
    try:
        run(data_directory=directory, seed_directory=seed, project_dialogs=Dialogs(), hidden=True, on_window=mounted)
        if not done.wait(1):
            report['errors'].append('Native window closed before acceptance completed.')
        report['completed'] = report['completed'] and not report['errors']
    except Exception:
        report['errors'].append(traceback.format_exc())
    report_path.write_text(json.dumps(report, indent=2), encoding='utf-8')
    return 0 if report['completed'] else 1
