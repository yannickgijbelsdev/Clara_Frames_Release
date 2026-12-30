import os
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).parent.parent
sys.path[:0] = [str(HERE), str(HERE.parent / "studio")]
os.environ["CLARA_PLAYOUT_HOME"] = tempfile.mkdtemp()
