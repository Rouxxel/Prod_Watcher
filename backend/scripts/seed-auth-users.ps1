# Provision Acme Demo users and post sample activity through the application API.
$ErrorActionPreference = "Stop"

$seed = Join-Path $PSScriptRoot "seed-demo.py"
if (Get-Command python -ErrorAction SilentlyContinue) {
    & python $seed @args
}
elseif (Get-Command py -ErrorAction SilentlyContinue) {
    & py -3 $seed @args
}
else {
    throw "Python 3.9 or newer is required to run the Acme Demo seed."
}
exit $LASTEXITCODE
