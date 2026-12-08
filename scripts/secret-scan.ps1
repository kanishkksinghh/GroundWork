# Test secret scan passes on clean repo
$clean = $true
$patterns = @(
    "sk-[a-zA-Z0-9]{20,}",
    "ANTHROPIC_API_KEY=.*",
    "OPENAI_API_KEY=.*"
)

Get-ChildItem -Recurse -Include *.py,*.ts,*.tsx,*.js | Where-Object { $_.FullName -notmatch "node_modules|\.git|__pycache__|tests|test_" } | ForEach-Object {
    $content = Get-Content $_.FullName -Raw
    foreach ($pattern in $patterns) {
        if ($content -match $pattern) {
            Write-Host "ERROR: Found potential secret in $($_.FullName)"
            $clean = $false
        }
    }
}

if ($clean) {
    Write-Host "Secret scan passed."
    exit 0
} else {
    Write-Host "Secret scan failed."
    exit 1
}
