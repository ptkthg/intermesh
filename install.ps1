$ErrorActionPreference = 'Stop'
if ([int]((node --version).TrimStart('v').Split('.')[0]) -lt 24) { throw 'Node.js 24+ required' }
Push-Location $PSScriptRoot
try { npm.cmd link; if ($LASTEXITCODE -ne 0) { throw 'Installation failed' } } finally { Pop-Location }
