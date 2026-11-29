"""User-initiated native dialogs, isolated from the HTTP worker and test runner."""

import base64
from dataclasses import dataclass
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from .catalog import ValidationError
from .project_file import MAX_PROJECT_FILE

DIALOG_STARTUP_SECONDS = 20
DIALOG_RESPONSE_SECONDS = 600


@dataclass(frozen=True)
class SaveSelection:
    path: str
    # Snapshot taken immediately after native overwrite confirmation.
    fingerprint: dict | None


_WINDOWS_DIALOG = r'''
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
Add-Type -AssemblyName System.Windows.Forms
# Own the dialog with the user's foreground application. A thread-local CBT
# activation hook raises the actual dialog, rather than a transparent helper
# form (which modern Windows file dialogs can leave behind the browser).
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32.SafeHandles;
public sealed class CeasefireDialogOwner : IWin32Window, IDisposable {
    private delegate IntPtr HookProc(int code, IntPtr wParam, IntPtr lParam);
    private HookProc callback;
    private IntPtr hook;
    private bool raising;
    private bool ready;
    private string readyPath;
    public IntPtr Handle { get; private set; }
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] private static extern IntPtr SetWindowsHookEx(int kind, HookProc proc, IntPtr module, uint thread);
    [DllImport("user32.dll")] private static extern bool UnhookWindowsHookEx(IntPtr handle);
    [DllImport("user32.dll")] private static extern IntPtr CallNextHookEx(IntPtr handle, int code, IntPtr wParam, IntPtr lParam);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] private static extern SafeFileHandle CreateFile(string path, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
    [StructLayout(LayoutKind.Sequential)] private struct AttributeTag { public uint Attributes; public uint Tag; }
    [DllImport("kernel32.dll", SetLastError=true)] private static extern bool GetFileInformationByHandleEx(SafeFileHandle handle, int kind, out AttributeTag result, uint size);
    public CeasefireDialogOwner(string path) {
        readyPath = path;
        Handle = GetAncestor(GetForegroundWindow(), 2); // GA_ROOT
        callback = RaiseDialog;
        hook = SetWindowsHookEx(5, callback, IntPtr.Zero, GetCurrentThreadId()); // WH_CBT
        if (hook == IntPtr.Zero) throw new System.ComponentModel.Win32Exception();
    }
    private IntPtr RaiseDialog(int code, IntPtr window, IntPtr data) {
        if (code == 5 && !raising) { // HCBT_ACTIVATE; includes native overwrite prompts
            raising = true;
            try {
                SetWindowPos(window, new IntPtr(-1), 0, 0, 0, 0, 0x0013); // TOPMOST, NOMOVE, NOSIZE, NOACTIVATE
                SetForegroundWindow(window);
                if (!ready) {
                    ready = true;
                    System.IO.File.WriteAllText(readyPath, "ready");
                }
            } finally { raising = false; }
        }
        return CallNextHookEx(hook, code, window, data);
    }
    public static bool UnsafeReparse(string path) {
        using (SafeFileHandle handle = CreateFile(path, 0, 7, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero)) {
            AttributeTag data;
            if (handle.IsInvalid || !GetFileInformationByHandleEx(handle, 9, out data, 8)) throw new System.ComponentModel.Win32Exception();
            return (data.Attributes & 0x400) != 0 && (data.Tag & 0xFFFF0FFF) != 0x9000001A;
        }
    }
    public void Dispose() {
        if (hook != IntPtr.Zero) { UnhookWindowsHookEx(hook); hook = IntPtr.Zero; }
        GC.KeepAlive(callback);
    }
}
'@
$owner = New-Object CeasefireDialogOwner -ArgumentList $request.ready_path
try {
    if ($request.kind -eq 'folder') {
        $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
        $dialog.Description = 'Choose the folder containing your estimate project files'
        $dialog.ShowNewFolderButton = $true
        if ($request.directory) { $dialog.SelectedPath = $request.directory }
        if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
            @{path=$dialog.SelectedPath} | ConvertTo-Json -Compress
        } else { 'null' }
    } elseif ($request.kind -eq 'open') {
        $dialog = New-Object System.Windows.Forms.OpenFileDialog
        $dialog.Title = 'Load Project'
        $dialog.Filter = 'Ceasefire project (*.cf.json)|*.cf.json'
        $dialog.CheckFileExists = $true
        $dialog.Multiselect = $false
        if ($request.directory) { $dialog.InitialDirectory = $request.directory }
        if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
            @{path=$dialog.FileName} | ConvertTo-Json -Compress
        } else { 'null' }
    } else {
        $dialog = New-Object System.Windows.Forms.SaveFileDialog
        $dialog.Title = 'Save As'
        $dialog.Filter = 'Ceasefire project (*.cf.json)|*.cf.json'
        $dialog.DefaultExt = 'cf.json'
        $dialog.AddExtension = $true
        $dialog.CheckPathExists = $true
        $dialog.OverwritePrompt = $true
        $dialog.FileName = $request.filename
        if ($request.directory) { $dialog.InitialDirectory = $request.directory }
        if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
            $path = $dialog.FileName
            $fingerprint = $null
            if ([System.IO.File]::Exists($path)) {
                $info = New-Object System.IO.FileInfo($path)
                if ([CeasefireDialogOwner]::UnsafeReparse($path)) { throw 'Linked files cannot be overwritten.' }
                $stream = [System.IO.File]::OpenRead($path)
                $sha = [System.Security.Cryptography.SHA256]::Create()
                try {
                    if ($stream.Length -gt $request.max_project_bytes) { throw 'The existing file exceeds the project size limit.' }
                    $hash = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant()
                }
                finally { $sha.Dispose(); $stream.Dispose() }
                $fingerprint = @{size=$info.Length; mtime_ns=($info.LastWriteTimeUtc.Ticks - 621355968000000000) * 100; sha256=$hash}
            }
            @{path=$path; fingerprint=$fingerprint} | ConvertTo-Json -Compress
        } else { 'null' }
    }
} finally {
    if ($dialog) { $dialog.Dispose() }
    $owner.Dispose()
}
'''


_TK_DIALOG = r'''
import hashlib, json, os, sys
from pathlib import Path
import tkinter as tk
from tkinter import filedialog
request = json.load(sys.stdin)
root = tk.Tk()
root.withdraw()
root.attributes('-topmost', True)
root.after(0, lambda: Path(request['ready_path']).write_text('ready'))
try:
    if request['kind'] == 'folder':
        path = filedialog.askdirectory(parent=root, title='Choose your estimates folder', initialdir=request.get('directory') or None)
        result = {'path': path} if path else None
    elif request['kind'] == 'open':
        path = filedialog.askopenfilename(parent=root, title='Load Project', initialdir=request.get('directory') or None,
            filetypes=[('Ceasefire project', '*.cf.json')])
        result = {'path': path} if path else None
    else:
        path = filedialog.asksaveasfilename(parent=root, title='Save As', initialdir=request.get('directory') or None,
            initialfile=request['filename'], defaultextension='.cf.json',
            filetypes=[('Ceasefire project', '*.cf.json')])
        result = None
        if path:
            fingerprint = None
            target = Path(path)
            if target.exists() or target.is_symlink():
                if target.is_symlink() or not target.is_file():
                    raise ValueError('Linked or nonregular files cannot be overwritten.')
                info = target.stat()
                maximum = request['max_project_bytes']
                if info.st_size > maximum:
                    raise ValueError('The existing file exceeds the project size limit.')
                digest = hashlib.sha256()
                size = 0
                with target.open('rb') as stream:
                    while chunk := stream.read(1024 * 1024):
                        size += len(chunk)
                        if size > maximum:
                            raise ValueError('The existing file exceeds the project size limit.')
                        digest.update(chunk)
                fingerprint = dict(size=size, mtime_ns=info.st_mtime_ns, sha256=digest.hexdigest())
            result = dict(path=path, fingerprint=fingerprint)
    print(json.dumps(result))
finally:
    root.destroy()
'''


class NativeDialogs:
    """No shell interpolation: dialog configuration is passed as JSON on stdin."""

    def _run(self, request):
        if os.name == "nt":
            encoded = base64.b64encode(_WINDOWS_DIALOG.encode("utf-16-le")).decode("ascii")
            command = ["powershell.exe", "-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", encoded]
            options = {"creationflags": subprocess.CREATE_NO_WINDOW}
        else:
            command = [sys.executable, "-c", _TK_DIALOG]
            options = {}
        try:
            with tempfile.TemporaryDirectory(prefix='ceasefire-dialog-') as temporary:
                ready_path = Path(temporary) / 'ready'
                response = self._communicate(command, {**request, 'ready_path': str(ready_path)}, ready_path, options)
        except ValidationError:
            raise
        except (OSError, subprocess.SubprocessError, ValueError) as error:
            raise ValidationError("The native file dialog could not finish. Close any open dialog and try again on this computer.") from error
        if response is not None and (not isinstance(response, dict) or not isinstance(response.get("path"), str)):
            raise ValidationError("The native file dialog returned an invalid selection.")
        return response

    @staticmethod
    def _communicate(command, request, ready_path, options):
        with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE, encoding="utf-8", **options) as process:
            try:
                try:
                    output, _ = process.communicate(json.dumps(request), timeout=DIALOG_STARTUP_SECONDS)
                except subprocess.TimeoutExpired as error:
                    # Windows communicate() buffers stdout until EOF. Use
                    # a private marker written by the activation callback.
                    if not ready_path.is_file():
                        raise ValidationError('The file chooser did not open. Nothing was saved. Try again on this computer.') from error
                    output, _ = process.communicate(timeout=DIALOG_RESPONSE_SECONDS)
                if process.returncode:
                    raise subprocess.CalledProcessError(process.returncode, command)
            finally:
                if process.poll() is None:
                    process.kill()
                    process.communicate()
        return json.loads(output.lstrip("\ufeff"))

    def choose_folder(self, initial_directory=None):
        response = self._run({"kind": "folder", "directory": initial_directory})
        return response["path"] if response else None

    def choose_save(self, initial_directory, filename):
        response = self._run({"kind": "save", "directory": initial_directory, "filename": filename,
                              "max_project_bytes": MAX_PROJECT_FILE})
        return SaveSelection(response["path"], response.get("fingerprint")) if response else None

    def choose_open(self, initial_directory=None):
        response = self._run({"kind": "open", "directory": initial_directory})
        return response["path"] if response else None
