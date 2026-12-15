from pathlib import Path
import sys

# Check at import time
static_dir = Path(__file__).parent.parent / "static"
print(f"Static dir: {static_dir.absolute()}")
print(f"Static exists: {static_dir.exists()}")
print(f"Index exists: {(static_dir / 'index.html').exists()}")

if static_dir.exists() and (static_dir / 'index.html').exists():
    print("SUCCESS: Will serve frontend")
else:
    print("FAIL: Will serve API message")
