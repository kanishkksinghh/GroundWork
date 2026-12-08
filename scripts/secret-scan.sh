#!/bin/bash
set -e

PATTERNS=(
    "sk-[a-zA-Z0-9]{20,}"
    "ANTHROPIC_API_KEY=.*"
    "OPENAI_API_KEY=.*"
    "api_key.*=.*['\"]\w{20,}['\"]"
)

FOUND=0

for pattern in "${PATTERNS[@]}"; do
    if grep -rE "$pattern" --include="*.py" --include="*.ts" --include="*.tsx" --include="*.js" . 2>/dev/null; then
        echo "ERROR: Found potential secret matching pattern: $pattern"
        FOUND=1
    fi
done

if [ $FOUND -eq 1 ]; then
    echo "Secret scan failed. Remove secrets before committing."
    exit 1
else
    echo "Secret scan passed."
    exit 0
fi
