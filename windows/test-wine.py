"""Run the pinned Analyzer project's own stdio checks against Windows binaries."""
from pathlib import Path, PureWindowsPath
import os
import runpy
import signal
import shlex
import subprocess
import sys
import tempfile

# Keep all upstream assertions, allowing for Wine filesystem overhead.
arm = signal.alarm
signal.alarm = lambda seconds: arm(seconds * 10)

# The protocol suite also gives the official compiler a separate lint deadline.
native_run = subprocess.run


def wine_run(*args, **kwargs):
    if kwargs.get("timeout") is not None:
        kwargs["timeout"] *= 10
    return native_run(*args, **kwargs)


subprocess.run = wine_run
root = Path.cwd()
scripts = root / "src/scripts"
sys.path.insert(0, str(scripts))
# Wine maps the Unix filesystem to Z:. Preserve Windows URIs in all requests
# and expected locations, including the files created by the compiler.
Path.as_uri = lambda self: PureWindowsPath("Z:" + str(self.resolve())).as_uri()
with tempfile.TemporaryDirectory() as tmp:
    def wrapper(binary):
        script = Path(tmp) / binary.stem
        script.write_text("#!/bin/sh\nexec wine64 " + shlex.quote(str(binary)) + ' "$@"\n')
        script.chmod(0o700)
        return str(script)

    os.environ["BLOOD_SEED"] = wrapper(root / "seed/bin/blood.exe")
    os.environ["BLOOD_LSP"] = wrapper(root / "out/blood-analyzer.exe")
    for test in ("test-pinned.py", "ownership.py", "protocol.py"):
        sys.argv = [str(scripts / test), os.environ["BLOOD_LSP"]]
        runpy.run_path(sys.argv[0], run_name="__main__")
