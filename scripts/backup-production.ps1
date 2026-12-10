# D11 safety gate: production backup is intentionally not executable from this repository.
# Use the official Firestore/Storage procedure in docs/newversion/d11-operational-summary.md
# after explicit production-backup authorization. No credentials belong in scripts.

$ErrorActionPreference = "Stop"
Write-Error "BLOCKED: this legacy backup script was disabled because it contained inline credentials. Use the approved D11 backup card and official gcloud/Firebase mechanisms instead."
exit 77
