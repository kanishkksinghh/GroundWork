import subprocess
import time
import webbrowser
import os

print("=" * 60)
print("STARTING GROUNDWORK")
print("=" * 60)

# Change to project directory
os.chdir(r"D:\Projects\New")

# Start backend
print("\n[1/2] Starting backend server...")
backend = subprocess.Popen(
    ["python", "-m", "uvicorn", "app.main:app", "--reload", "--port", "8000"],
    cwd="backend",
    creationflags=subprocess.CREATE_NEW_CONSOLE
)
time.sleep(3)

# Start frontend
print("[2/2] Starting frontend server...")
frontend = subprocess.Popen(
    ["npm", "run", "dev"],
    cwd="frontend",
    shell=True,
    creationflags=subprocess.CREATE_NEW_CONSOLE
)
time.sleep(5)

print("\n" + "=" * 60)
print("SERVERS STARTED!")
print("=" * 60)
print("\nBackend:  http://localhost:8000")
print("Frontend: http://localhost:5173")
print("\nOpening browser in 3 seconds...")
time.sleep(3)

webbrowser.open("http://localhost:5173")

print("\nPress Ctrl+C to stop servers...")
try:
    backend.wait()
    frontend.wait()
except KeyboardInterrupt:
    print("\nStopping servers...")
    backend.terminate()
    frontend.terminate()
