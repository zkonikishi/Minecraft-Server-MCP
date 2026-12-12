# Windows x64 portable release fixture

For maintainers, not an installer. This runner tests the **unmodified published v2.0.4 ZIP**. It never joins an existing Minecraft server. It starts a new local Paper 26.3 #271 or Folia 26.3 #30 process with a fresh flat world, loopback binding and a whitelist with one non-OP synthetic player. No plugins, saved worlds, credentials or configs are copied from the reference host. It does not publish anything.

```powershell
node scripts/portable-qa/live.cjs Folia $zip $fixture $evidence (Get-Command java.exe).Source
```

Supply absolute paths: the release ZIP, an owner-approved local fixture directory (server.jar, cache, libraries, versions and its already-accepted eula.txt), an existing evidence directory, and the Java 25 executable. Pass `Paper` for the Paper build. Windows x64, tar, robocopy and Get-NetTCPConnection are required. Only the maintainer's harness needs system Node. The extracted client's PATH and profile are isolated. Each run allocates a **new** directory and loopback port; it never reuses old readiness files or connects to an arbitrary port. Do not use a shared or production fixture directory as the source.

The runner rejects unknown SHA-256s, tests the fresh host's bootstrap banner, Done marker and PID-owned listener before starting the client, then checks MCP initialization, 50 tools, actual join, health and survival mode. For a stationary player in this fixture it compares MCP block coordinates with the independent server login log. This does not establish movement tracking or visual rendering. A pass also requires normal client and host exits and a released port. The created evidence directory includes receipt.json and the disposable host's log. Retain receipts as needed; the host/world and extracted files can be large. The pinned version/build constants in gates.cjs must be reviewed for each new release, not inferred from a filename.

离线门禁回归（不连接服务器）：`npx --no-install ava tests/portable-qa.test.ts`。在线用例只验 Windows x64、回环离线身份、指定构建；不代表微软登录、远程服务器、并发压测或画面已验收。

## Windows x64 candidate (unpublished)

Keep the released-artifact runner above pinned. For a local prerelease, use PowerShell 7, the reviewed official Node.js v24.24.0 win-x64 directory (node.exe and LICENSE), a clean production install and an empty output directory. The ZIP builder checks the pinned runtime files, both README markers, manifest equality and the installed 776/777/778 data, then runs a clean build. Never point it at a previous distribution or a server directory.

```powershell
# In the project root after npm ci. Use fresh directories for every build.
$work = 'E:\qa\mc-candidate'
$prod = New-Item -Type Directory -Path "$work\production"
$out = New-Item -Type Directory -Path "$work\out"
Copy-Item package.json,package-lock.json,tools,vendor -Recurse -Destination $prod
Push-Location $prod
try {
  npm ci --omit=dev --ignore-scripts
  if ($LASTEXITCODE) { throw 'Production install failed' }
  npm run postinstall
  if ($LASTEXITCODE) { throw 'Registry setup failed' }
} finally { Pop-Location }
.\tools\build-windows-zip.ps1 -NodeDir 'E:\qa\node-v24.24.0-win-x64' -ProductionDir $prod -OutputDir $out
$zip = Get-ChildItem $out -Filter '*.zip' -File
$extract = New-Item -Type Directory -Path "$work\test path"
tar -xf $zip.FullName -C $extract.FullName
if ($LASTEXITCODE) { throw 'Extraction failed' }
$candidate = Join-Path $extract.FullName $zip.BaseName
node scripts/via-survival-fixture.mjs E:\fixtures $work native 26.4 $candidate
node scripts/via-survival-fixture.mjs E:\fixtures $work via-plugin 'via-auto,26.2,1.21.11,1.8.9,26.4' $candidate
node scripts/via-survival-fixture.mjs E:\fixtures $work via-proxy 'via-auto,26.2,1.21.11' $candidate
```

Use only trusted local candidates. See the [fixture layout](../../docs/via-survival.md). Each command must exit zero. The harness checks the configuration template, launches the extracted runtime and entry point from a separate profile with a system-only PATH, and checks the MCP version against the checkout. The harness itself needs the development dependencies and Java. Keep results.json and internal archive digests with the QA records, not as extra release assets. These tests do not cover Microsoft sign-in, external networks or installation on a second Windows machine.
