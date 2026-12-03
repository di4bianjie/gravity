"""Single-process Windows entry point; also accepts normal Uvicorn CLI arguments."""
import os
import runpy
import site
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if os.name == "nt":
    site.addsitedir(str(ROOT / ".venv" / "Lib" / "site-packages"))
if __name__ == "__main__":
    sys.argv = ["uvicorn", "app:app", "--no-access-log", *sys.argv[1:]]
    runpy.run_module("uvicorn", run_name="__main__")
