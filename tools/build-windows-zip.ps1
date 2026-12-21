# PowerShell 7 on Windows x64/arm64. ProductionDir is a fresh, trusted npm ci --omit=dev tree.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$NodeDir,
  [Parameter(Mandatory)][string]$ProductionDir,
  [Parameter(Mandatory)][string]$OutputDir
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$NodeDir = (Resolve-Path -LiteralPath $NodeDir).Path
$prod = (Resolve-Path -LiteralPath $ProductionDir).Path
$out = (Resolve-Path -LiteralPath $OutputDir).Path
if ($prod -eq $root) { throw 'Use a separate production-only install' }
$pkg = Get-Content -Raw -LiteralPath "$root\package.json" | ConvertFrom-Json -AsHashtable
$ver = $pkg.version
if ($ver -notmatch '^\d+\.\d+\.\d+(-[a-z0-9.-]+)?$') { throw 'Invalid candidate version' }
foreach ($file in 'package.json','package-lock.json') {
  if ((Get-FileHash -LiteralPath "$prod\$file").Hash -ne (Get-FileHash -LiteralPath "$root\$file").Hash) {
    throw "Stale production manifest: $file"
  }
}
$expectedStatus = if ($ver.Contains('-')) { 'prerelease' } else { 'released' }
foreach ($readme in 'README.md','README.en.md') {
  $text = Get-Content -Raw -LiteralPath "$root\$readme"
  if (!$text.Contains("<!-- project-version: $ver; status: $expectedStatus -->")) { throw "Check release notes: $readme" }
}
# Pin the files from the verified Node v24.24.0 Windows ZIPs, not the maintainer's host executable.
$pins = @{
  'node.exe' = '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e'
  'LICENSE' = '64baf6633cdbe45fcb8c0cabcb9c278b325b1ff1f828b51481d4e4e2b4c8c7c6'
}
$arch = switch ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()) {
  'X64' { 'x64' }
  'Arm64' { 'arm64' }
  default { throw 'Unsupported Windows architecture' }
}
if ($arch -eq 'arm64') {
  $pins['node.exe'] = 'd195496fd982b3eb399836039a4e94a110c887aa500d33ac3e4c0a4f347de096'
}
foreach ($file in $pins.Keys) {
  if ((Get-FileHash -LiteralPath "$NodeDir\$file").Hash -ne $pins[$file]) { throw "Wrong Node runtime file: $file" }
}
$modules = Join-Path $prod 'node_modules'
if (Test-Path -LiteralPath "$modules\ava\package.json") { throw 'Development dependencies in production install' }
Push-Location $prod
try {
  & "$NodeDir\node.exe" -e "const d=require('minecraft-data');for(const [v,p] of [['26.2',776],['26.3',777],['26.4',778],['26.4.1',779]])if(d(v)?.version.version!==p||!d(v)?.protocol)throw Error('Missing protocol '+p)"
  if ($LASTEXITCODE) { throw 'Run the reviewed project data installers first' }
} finally { Pop-Location }

$base = "Minecraft-Server-MCP-v$ver-windows-$arch"
$target = Join-Path $out "$base.zip"
if (Test-Path -LiteralPath $target) { throw "Refusing to overwrite $target" }
$stage = Join-Path $out ('.work-' + [Guid]::NewGuid().ToString('N'))
New-Item -Type Directory -Path $stage | Out-Null
& "$NodeDir\node.exe" "$root\node_modules\typescript\bin\tsc6" -p "$root\tsconfig.build.json" --outDir "$stage\dist" --declaration false
if ($LASTEXITCODE) { throw 'Clean build failed' }
$manifest = [ordered]@{}
foreach ($k in 'name','version','description','license','homepage','type','main','engines','private','imports','dependencies') { $manifest[$k] = $pkg[$k] }
if ($env:GITHUB_ACTIONS -eq 'true') {
  if ($env:GITHUB_REPOSITORY -notmatch '^[\w.-]+/[\w.-]+$' -or $env:GITHUB_SHA -notmatch '^[a-f0-9]{40}$') { throw 'Invalid source revision' }
  $manifest.homepage = "https://github.com/$env:GITHUB_REPOSITORY/tree/$env:GITHUB_SHA"
}
$manifest | ConvertTo-Json -Depth 12 | Set-Content -Encoding utf8NoBOM "$stage\package.json"
$config = @{mcpServers=@{'minecraft-server'=@{
  command="E:/$base/runtime/node.exe"
  args=@("E:/$base/app/dist/main.js",'--host','127.0.0.1','--port','25565','--username','LLMBot','--auth','offline','--connection-mode','native','--version','26.4')
}}}
$config | ConvertTo-Json -Depth 8 | Set-Content -Encoding utf8NoBOM "$stage\mcp-config.example.json"
& "$NodeDir\node.exe" "$root\tools\project-pack.mjs" "$stage\dist" "$stage\mcp_projects"
if ($LASTEXITCODE) { throw 'Project pack generation failed' }
$archive = [IO.Compression.ZipFile]::Open("$stage\candidate.zip", [IO.Compression.ZipArchiveMode]::Create)
function Add-File([string]$file, [string]$name) {
  [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file, "$base/$name", [IO.Compression.CompressionLevel]::Optimal)
}
function Add-Tree([string]$dir, [string]$name) {
  $options = [IO.EnumerationOptions]::new()
  $options.RecurseSubdirectories = $true
  $options.IgnoreInaccessible = $false
  $options.AttributesToSkip = [IO.FileAttributes]::ReparsePoint
  foreach ($file in [IO.Directory]::EnumerateFiles($dir, '*', $options)) {
    $relative = $file.Substring($dir.Length + 1).Replace('\','/')
    if ($relative -match '(^|/)(\.git|\.github|\.cache|\.bin|\.env(\..*)?|\.npmrc|\.package-lock\.json)(/|$)|\.log$') { continue }
    Add-File $file "$name/$relative"
  }
}
try {
  foreach ($file in $pins.Keys) { Add-File "$NodeDir\$file" "runtime/$file" }
  foreach ($file in 'LICENSE','NOTICE','LICENSES/Apache-2.0.txt','vendor/minecraft-data/SOURCE.md','package-lock.json','game-runtime/lib/pc264/LICENSE') {
    Add-File (Join-Path $root $file) $file
  }
  $guide = [IO.File]::ReadAllText("$root\docs\windows-portable.md")
  [IO.File]::WriteAllText("$stage\README.md", $guide.Replace('# Minecraft Server MCP · Windows', "# Minecraft Server MCP · Windows $arch"))
  Add-File "$stage\README.md" 'README.md'
  foreach ($doc in 'blueprints.md','fabrication.md','dungeons.md','engineering.md','engineering-status.md','work-board.html','logic-rooms-2.8.md','projects-2.7.md','building-2.6.md','platform-2.5.md','roadmap-2x.md','capabilities.md','via-compatibility.md','via-survival.md','native-26.4.md','gameplay-26.4.md','navigation.md','candidate-acceptance.md') {
    Add-File "$root\docs\$doc" "docs/$doc"
  }
  Add-File "$stage\mcp-config.example.json" 'mcp-config.example.json'
  Add-File "$stage\package.json" 'app/package.json'
  foreach ($file in 'index.js','package.json','LICENSE') { Add-File "$root\game-runtime\$file" "app/game-runtime/$file" }
  Add-Tree "$root\game-runtime\lib" 'app/game-runtime/lib'
  Add-File "$root\tools\blueprint-pack.mjs" 'app/tools/blueprint-pack.mjs'
  Add-File "$root\tools\dungeon-pack.mjs" 'app/tools/dungeon-pack.mjs'
  foreach ($example in 'sample.json','home.json','smelter.json','district.json','arcade.json','dungeon.json','automatic.json','Moonwalk.json') {
    Add-File "$root\examples\blueprints\$example" "examples/blueprints/$example"
  }
  Add-Tree "$stage\dist" 'app/dist'
  Add-Tree "$stage\mcp_projects" 'mcp_projects'
  Add-Tree $modules 'app/node_modules'
} finally { $archive.Dispose() }
[IO.File]::Move("$stage\candidate.zip", $target)
Get-Item -LiteralPath $target | Select-Object FullName,Length
