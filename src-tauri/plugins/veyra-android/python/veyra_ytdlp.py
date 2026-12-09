"""Run yt-dlp inside Veyra's embedded Chaquopy Python runtime.

The Kotlin/JNI bridge calls run(args) with the same argument list used by the
Linux and Windows yt-dlp providers. The JSON response is deliberately stable:
{"code": int, "stdout": str, "stderr": str}.
"""
import contextlib
import io
import json
import os
import threading

# yt-dlp writes through process-global sys.stdout/sys.stderr. Never allow two
# invocations to replace those streams at the same time.
_LOCK = threading.Lock()


def _exit_code(error):
    code = error.code
    return code if isinstance(code, int) else 0 if code is None else 1


def _cache_dir():
    # Chaquopy sets HOME to the app's private files directory. Keep the cache
    # persistent across launches and inaccessible to other apps.
    home = os.environ.get("HOME")
    if not home:
        raise RuntimeError("Chaquopy did not provide an application HOME directory")
    path = os.path.join(home, ".cache", "yt-dlp")
    os.makedirs(path, exist_ok=True)
    return path


def run(args):
    import yt_dlp

    argv = [str(arg) for arg in args]
    if "--no-update" not in argv:
        argv.insert(0, "--no-update")
    if "--cache-dir" not in argv and "--no-cache-dir" not in argv:
        argv[0:0] = ["--cache-dir", _cache_dir()]

    out, err = io.StringIO(), io.StringIO()
    code = 0
    with _LOCK, contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            yt_dlp.main(argv)
        except SystemExit as error:
            code = _exit_code(error)
        except BaseException as error:  # Never let a Python exception cross JNI.
            err.write("ERROR: %r\n" % (error,))
            code = 1

    return json.dumps({"code": code, "stdout": out.getvalue(), "stderr": err.getvalue()})
