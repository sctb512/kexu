$ErrorActionPreference = "Stop"

if (-not (Test-Path "backend/.venv/Scripts/python.exe")) {
  py -3 -m venv backend/.venv
}

backend/.venv/Scripts/python.exe -m pip install --upgrade pip
backend/.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
npm ci
npm run release:win
