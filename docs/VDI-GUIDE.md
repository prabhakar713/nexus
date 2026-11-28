# Running NEXUS in a company VDI

Status: written from design, **not yet tested on a real VDI or on Windows** (OPEN-ITEMS 4). The portable bundle and `doctor` command were tested on Linux only.
Follow it, and tell the NEXUS maintainers exactly what failed. Do not work around a security control; ask IT.

## 1. What is different in a VDI
| Typical VDI limit | What it means for NEXUS |
|---|---|
| No administrator rights | Install nothing system-wide. Use the portable bundle and a portable Node.js |
| Locked internet, internal npm registry only | NEXUS itself needs **no network and no registry**. Only the project you migrate runs `npm ci` |
| Non-persistent desktop (files wiped at logoff) | Keep the workspace on the persistent drive or home share, not on the desktop or temp |
| Short Windows paths (260 characters) | Use short folder names such as `C:\w`. Long paths need an admin-set Windows policy |
| Antivirus scans every file | The first run can be slow. Ask IT for an exclusion for the workspace folder if needed |
| PowerShell script signing | Use `nexus.cmd` (a batch file), not a `.ps1` script |
| Clipboard and file-transfer restrictions | Only move reports out, never source code. See section 8 |

## 2. Get NEXUS onto the VDI (choose one)
**A. Portable bundle (recommended).** Get `nexus-portable.zip` through the approved file-transfer route and unzip it, for example to `C:\w\nexus-portable`. It contains the built program, the knowledge base and production dependencies. It has no native binaries, so the same zip works on Windows, Linux and macOS (checked by the build). Rebuild it any time on a machine that has the NEXUS source:
```
npm ci
npm run build
npm run bundle          # creates release/nexus-portable
```
Then zip the folder: Windows 10 and later `tar -a -cf nexus-portable.zip nexus-portable`, Linux `zip -r nexus-portable.zip nexus-portable`.
**B. From the internal git server.** Clone the NEXUS repository, then `npm ci` and `npm run build` using the approved internal registry. Needs Node and npm on the VDI.
**C. Build elsewhere.** Build on an approved build host and ship the bundle (A). Preferred where the VDI cannot reach a registry at all.

## 3. Node.js without administrator rights
NEXUS needs Node.js **22.12 or newer** (Node 24 is fine). If Node is not installed or is too old:
1. Get the Windows **zip** build of Node.js (not the installer) from your organisation's approved software source, or from nodejs.org if allowed. Check its checksum against the official SHASUMS file.
2. Unzip it to a user folder, for example `C:\w\node`.
3. Tell NEXUS where it is, for this PowerShell session only:
```
$env:NEXUS_NODE = "C:\w\node\node.exe"
```
(`cmd.exe`: `set NEXUS_NODE=C:\w\node\node.exe`.) The launcher uses `NEXUS_NODE` if set, otherwise `node` from PATH.
Do not change the machine's PATH or replace the Node version that other tools use.

## 3a. A separate Node for the service being migrated
The service under migration has its own Node (any major from 14 through 23, target 24). Keep it separate from NEXUS's Node. Use a version manager or a second portable Node folder and put the one you need first on PATH **in that terminal only**. Never run NEXUS on the service's Node 18.

## 4. First run: `doctor`
```
cd C:\w\nexus-portable
.\nexus.cmd doctor
```
Linux or macOS: `./nexus.sh doctor`. It prints JSON and sets exit code 2 if a required check fails. It shows names and yes/no facts only, never proxy addresses, registry URLs or user names.
| Check | `fail` or `warn` means | Fix |
|---|---|---|
| node-version | Node older than 22.12 | Section 3 |
| git | git not found | Install through IT; scanning and detection still work, `--write` refuses |
| npm | npm not found | Not needed for the bundle; needed only to validate the service |
| temp-writable | Cannot write to temp | Ask IT; NEXUS tests and some commands need it |
| cwd-writable | Folder is read-only | Move the workspace |
| knowledge-base or parser | Bundle incomplete or damaged | Re-extract the zip and verify its checksum |

## 5. Workspace layout (keep it the same for every project)
```
C:\w\nexus-portable\            the tool (do not edit)
C:\w\projects\<project-name>\   one git clone per project being migrated
C:\w\evidence\<project-name>\   reports and logs, OUTSIDE the project
```
Never write reports inside the project folder: they could be committed by accident.

## 6. Run it on a project (read-only first)
PowerShell:
```
$P = "C:\w\projects\payments-api"
$E = "C:\w\evidence\payments-api"
New-Item -ItemType Directory -Force $E | Out-Null
cd C:\w\nexus-portable
.\nexus.cmd scan   $P | Set-Content -Encoding utf8 "$E\scan.json"
.\nexus.cmd detect $P | Set-Content -Encoding utf8 "$E\detect.json"
.\nexus.cmd plan --from 18 --to 24 | Set-Content -Encoding utf8 "$E\plan.json"
```
Linux or macOS:
```
P=~/w/projects/payments-api; E=~/w/evidence/payments-api; mkdir -p "$E"
./nexus.sh scan "$P" > "$E/scan.json"; ./nexus.sh detect "$P" > "$E/detect.json"; ./nexus.sh plan --from 18 --to 24 > "$E/plan.json"
```
Then follow `docs/OPERATOR-GUIDE.md` for what to do with the results. Check the exit code after each command (`$LASTEXITCODE` in PowerShell, `$?` in bash): 0 fine, 1 findings at your `--fail-on` level, 2 error.

## 7. Many projects
PowerShell loop (read-only, safe to repeat):
```
cd C:\w\nexus-portable
Get-ChildItem C:\w\projects -Directory | ForEach-Object {
  $n = $_.Name; $E = "C:\w\evidence\$n"
  New-Item -ItemType Directory -Force $E | Out-Null
  .\nexus.cmd scan   $_.FullName | Set-Content -Encoding utf8 "$E\scan.json"
  .\nexus.cmd detect $_.FullName | Set-Content -Encoding utf8 "$E\detect.json"
  "$n  exit=$LASTEXITCODE"
}
```
A proper multi-project command with ordering and a summary is task T12.

## 8. What may leave the VDI
Only the files you wrote to `evidence\`: `scan.json`, `detect.json`, `plan.json`. They contain file paths, line numbers, rule ids and version declarations, **no source code and no values** (design rule D5, covered by tests). Before sending, check them against your organisation's rule for internal file names and hostnames, and redact if required. Never send the project folder, `.env` files, keys or certificates.

## 9. Changing files (only after the read-only steps were reviewed)
1. The project must be a git clone with no uncommitted changes (`git status` empty).
2. Create a branch: `git switch -c migrate/node-24`.
3. Dry run first: `.\nexus.cmd run $P --recipe nexus.util-is-array` and read the list of files.
4. Write: add `--write`. NEXUS refuses if the tree is dirty or the folder is not a git repository. Do not use `--force`.
5. Review `git diff` yourself. Run the project's own tests on its old and new Node. Commit locally. Do not push without your normal review process.

## 10. Troubleshooting
| Symptom | Likely cause | What to do |
|---|---|---|
| `'node' is not recognized` | Node not on PATH | Section 3 (`NEXUS_NODE`) |
| `nexus: ... Node ... too old` or syntax errors at start | Node below 22.12 | Use a newer Node |
| `Cannot find package ...` | Bundle copied without `node_modules`, or built from source without `npm ci` | Re-extract the zip fully |
| PowerShell says scripts are disabled | Calling a `.ps1` | Use `.\nexus.cmd` |
| `ENAMETOOLONG` or file not found deep in a project | Path over 260 characters | Move projects to a shorter folder |
| `Refusing to write: ... uncommitted changes` | Working tree not clean | Commit or stash your changes first |
| `Refusing to write: not a git repository` | Folder is not a git clone | Clone with git; do not use `--force` as a shortcut |
| Output empty or garbled characters in the saved file | Windows PowerShell 5.1 encoding | Use `Set-Content -Encoding utf8` as shown |
| First run very slow | Antivirus scanning | Ask IT for a workspace exclusion |
| `errors` array present in a report | Some files could not be read or parsed | Read the messages; they name the files |
| `skipped` array present | Files over 2 MiB were not analysed | Expected for generated bundles; review if they are hand-written |

## 11. Using Cursor or Claude in the VDI
Use only what your organisation has approved. Never put source code, secrets or customer data into an AI tool that has not been approved for it. If AI tools are not allowed, everything in this guide and in `docs/PLAYBOOK.md` can be done by hand.
