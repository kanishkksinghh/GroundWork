from pathlib import Path
import os

os.chdir(r"D:\Projects\New\backend")
p = Path("app/main.py").parent.parent.parent / "static"
print(f"Looking for: {p}")
print(f"Absolute: {p.absolute()}")
print(f"Exists: {p.exists()}")
if p.exists():
    print(f"Files: {list(p.iterdir())}")
    print(f"Has index: {(p / 'index.html').exists()}")
