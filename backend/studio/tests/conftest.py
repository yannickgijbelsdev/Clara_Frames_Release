import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))
os.environ["CLARA_STUDIO_HOME"] = os.environ.get("CLARA_TEST_HOME") or tempfile.mkdtemp()
os.environ["CLARA_STUDIO_ORIGINS"] = "http://127.0.0.1:47999"
