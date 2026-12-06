# Builds Veyra on Windows. Run from the project root in PowerShell.
$ErrorActionPreference = "Stop"

foreach ($tool in "node", "npm", "cargo", "cmake") {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
        throw "Missing '$tool'. See docs/windows-build.md for prerequisites."
    }
}

npm ci
npm run tauri build -- --bundles nsis

Write-Host ""
Write-Host "Installer : src-tauri\target\release\bundle\nsis\"
