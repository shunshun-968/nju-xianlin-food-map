"""Send one bounded shell command through a manually authenticated Windows OpenSSH console."""

import argparse
import base64
import ctypes as c
from ctypes import wintypes as w
import re
import shlex
import subprocess
import sys
import time
import uuid


class Coord(c.Structure):
    _fields_ = [('x', w.SHORT), ('y', w.SHORT)]


class ScreenInfo(c.Structure):
    _fields_ = [('size', Coord), ('cursor', Coord), ('attributes', w.WORD),
                ('window', w.SMALL_RECT), ('maximum', Coord)]


class KeyEvent(c.Structure):
    _fields_ = [('down', w.BOOL), ('repeat', w.WORD), ('virtual_key', w.WORD),
                ('scan', w.WORD), ('character', w.WCHAR), ('control', w.DWORD)]


class ConsoleEvent(c.Structure):
    _fields_ = [('type', w.WORD), ('key', KeyEvent)]


def windows_console():
    kernel = c.WinDLL('kernel32', use_last_error=True)
    kernel.AttachConsole.argtypes = [w.DWORD]
    kernel.CreateFileW.argtypes = [w.LPCWSTR, w.DWORD, w.DWORD, c.c_void_p,
                                  w.DWORD, w.DWORD, w.HANDLE]
    kernel.CreateFileW.restype = w.HANDLE
    kernel.CreateMutexW.argtypes = [c.c_void_p, w.BOOL, w.LPCWSTR]
    kernel.CreateMutexW.restype = w.HANDLE
    kernel.CloseHandle.argtypes = [w.HANDLE]
    kernel.GetConsoleScreenBufferInfo.argtypes = [w.HANDLE, c.POINTER(ScreenInfo)]
    kernel.ReadConsoleOutputCharacterW.argtypes = [w.HANDLE, w.LPWSTR, w.DWORD, Coord,
                                                  c.POINTER(w.DWORD)]
    kernel.WriteConsoleInputW.argtypes = [w.HANDLE, c.POINTER(ConsoleEvent), w.DWORD,
                                        c.POINTER(w.DWORD)]
    return kernel


def screen_tail(kernel, output, max_rows):
    info = ScreenInfo()
    if not kernel.GetConsoleScreenBufferInfo(output, c.byref(info)):
        raise c.WinError(c.get_last_error())
    first_row = max(0, info.cursor.y - max_rows + 1)
    width = info.size.x
    buffer = c.create_unicode_buffer((info.cursor.y - first_row + 1) * width)
    count = w.DWORD()
    if not kernel.ReadConsoleOutputCharacterW(output, buffer, len(buffer), Coord(0, first_row), c.byref(count)):
        raise c.WinError(c.get_last_error())
    rows = [buffer[index:index + width] for index in range(0, count.value, width)]
    return '\n'.join(row.rstrip() for row in rows).rstrip()


def send_line(kernel, console_input, line):
    keys = [ConsoleEvent(1, KeyEvent(True, 1, 0, 0, char, 0)) for char in line]
    keys.append(ConsoleEvent(1, KeyEvent(True, 1, 13, 0, '\r', 0)))
    events = (ConsoleEvent * len(keys))(*keys)
    written = w.DWORD()
    if not kernel.WriteConsoleInputW(console_input, events, len(events), c.byref(written)):
        raise c.WinError(c.get_last_error())
    if written.value != len(events):
        raise RuntimeError('Partial input. Check the terminal manually before sending another command.')


def check_connection(pid):
    check = (
        f"if ((Get-Process -Id {pid} -ErrorAction Stop).ProcessName -ne 'ssh') {{ exit 1 }}; "
        f"if (-not (Get-NetTCPConnection -OwningProcess {pid} -State Established "
        "-RemoteAddress 210.28.129.22 -RemotePort 22 -ErrorAction SilentlyContinue)) { exit 1 }"
    )
    subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', check],
                   check=True, capture_output=True, timeout=10)


def run(pid, command, seconds):
    kernel = windows_console()
    c.set_last_error(0)
    lock = kernel.CreateMutexW(None, True, f'Local\\NjuFoodmapSsh-{pid}')
    if not lock:
        raise c.WinError(c.get_last_error())
    handles = []
    try:
        if c.get_last_error() == 183:
            raise RuntimeError('Another command is using this SSH console.')
        check_connection(pid)
        kernel.FreeConsole()
        if not kernel.AttachConsole(pid):
            raise c.WinError(c.get_last_error())
        for name in ('CONIN$', 'CONOUT$'):
            handle = kernel.CreateFileW(name, 0xc0000000, 3, None, 3, 0, None)
            if handle == w.HANDLE(-1).value:
                raise c.WinError(c.get_last_error())
            handles.append(handle)
        console_input, console_output = handles
        prompt = re.sub(r'\s|\x00', '', screen_tail(kernel, console_output, 3))
        if not re.search(r'root@ubuntu2404:[^#]*#$', prompt):
            raise RuntimeError('Expected an idle root@ubuntu2404 prompt. Check the terminal manually.')

        nonce = uuid.uuid4().hex
        marker = f'__NJU_{nonce}_'
        # Base64 preserves output when Windows Terminal wraps or indents display rows.
        # Split the marker in the typed line so terminal echo cannot match the result.
        line = (
            f"( m=__NJU_{nonce[:16]}''{nonce[16:]}_; "
            "if [ \"$(id -u)\" = 0 ] && [ \"$(hostname -s)\" = ubuntu2404 ]; then "
            f"out=$(timeout --kill-after=5s {seconds}s bash -c {shlex.quote(command)} 2>&1); rc=$?; "
            "else out='Unexpected server identity'; rc=125; fi; "
            "printf '\\r\\n%sRESULT:%s:' \"$m\" \"$rc\"; "
            "printf '%s' \"$out\" | base64 -w0; printf ':END__\\r\\n' )"
        )
        send_line(kernel, console_input, line)
        deadline = time.monotonic() + seconds + 10
        while time.monotonic() < deadline:
            screen = re.sub(r'\s|\x00', '', screen_tail(kernel, console_output, 80))
            result = re.search(rf'{marker}RESULT:(\d+):([A-Za-z0-9+/=]*):END__', screen)
            if result:
                output = base64.b64decode(result.group(2), validate=True).decode('utf-8', errors='replace')
                return output, int(result.group(1))
            time.sleep(0.25)
        check_connection(pid)
        raise TimeoutError('No completion received. Check the terminal and command state before retrying.')
    finally:
        for handle in handles:
            kernel.CloseHandle(handle)
        if handles:
            kernel.FreeConsole()
        kernel.CloseHandle(lock)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pid', type=int, required=True, help='Manually authenticated ssh.exe process ID')
    parser.add_argument('--timeout', type=int, default=20, choices=range(1, 301), metavar='1..300')
    parser.add_argument('command', help='One non-interactive, non-secret command with short output')
    args = parser.parse_args()
    if sys.platform != 'win32' or not 0 < args.pid < 2**32:
        parser.error('Requires Windows and a valid ssh.exe process ID.')
    if not args.command.isascii() or not args.command.isprintable() or len(args.command) > 1000:
        parser.error('Provide one printable ASCII line of at most 1000 characters.')
    try:
        output, status = run(args.pid, args.command, args.timeout)
    except (OSError, RuntimeError, subprocess.SubprocessError) as error:
        print(f'Console error: {error}', file=sys.stderr)
        return 125
    if output:
        print(output)
    return status


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.exit(main())
