# 06 Certificate and key inventory review

Phase: PLAYBOOK Phase 5/6, the OpenSSL 3.5 security-level item (KB: "RSA, DSA and DH under 2048 bits and ECC under 224 bits rejected", verified for Node 24). Gate: G5 (security).
Inputs: `{{SERVICE_DIR}}`, `{{EVIDENCE_DIR}}`, `{{NEXUS}}`, `{{FROM_MAJOR}}`.
Preconditions: read-only; can run beside baseline tests.

**The agent must never open a certificate or key file.** The `certs` command inspects them and prints file, type and size only.
The kit's settings deny `Read` on `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore` (B8: that stops the file tools, not
NEXUS, which is the intended route).

## Prompt (paste)

```text
Certificate and key inventory review for {{SERVICE_NAME}}. Read-only. Write only into {{EVIDENCE_DIR}}/06-certs/.
Follow CLAUDE.local.md. Never open any certificate, key, keystore, .env or credentials file, and never try another way to read one.

Step 1. If 01-discovery/certs.json exists, use it. Otherwise run:
        {{NEXUS}} certs {{SERVICE_DIR}} --audit-log {{EVIDENCE_DIR}}/nexus-audit.jsonl
        and save stdout to 06-certs/certs.json. Record the command and exit code in commands.csv.
Step 2. Build 06-certs/inventory.csv from certs.json with columns:
        path, kind (certificate / private key / keystore / other, exactly as NEXUS reports), key type, size as reported,
        in-test-folder (path contains test, fixture, spec or mock: yes/no from the path ONLY), flag.
        flag = "BELOW-THRESHOLD" if NEXUS reports an RSA, DSA or DH size under 2048 or an EC size under 224; "UNKNOWN" if
        NEXUS did not report a size; otherwise "ok-by-size". Say in the file header that the threshold is the Node 24
        / OpenSSL security-level-2 rule recorded in the NEXUS knowledge base, and that lowering the level is a security decision.
        If NEXUS does not report a field (for example expiry, issuer, algorithm of a signature), write "not reported by NEXUS";
        never fill it in from your own knowledge.
Step 3. Find where TLS or signing is configured in code, by NAME only. Print only the matched name, never the line, because
        a line can contain a passphrase or key. Use ONLY these forms (the search tool in content mode would print whole lines: do not use it):
          bash:        grep -rnoE "<name1>|<name2>|..." src --include=*.js --include=*.mjs --include=*.cjs --include=*.ts
                       (-o prints only the matched text, -n adds the line number)
          PowerShell:  Get-ChildItem src -Recurse -Include *.js,*.mjs,*.cjs,*.ts | Select-String -Pattern "<name1>|<name2>" | ForEach-Object { "$($_.Path):$($_.LineNumber):$($_.Matches.Value)" }
                       (PowerShell cmdlets are not in the allow list, so each run prompts: check the pattern, then approve)
        (If you do not see a way to print matches without the line, stop and ask me to run the search.)
        Locations (file:line) of: https.createServer, tls.createServer, tls.connect, tls.createSecureContext, https.Agent,
        'ca:' 'key:' 'cert:' 'pfx:' 'passphrase:' option names, jsonwebtoken or jose sign/verify calls, crypto.createSign, createVerify,
        createCipher, createDecipher, generateKeyPair, publicEncrypt, privateDecrypt, NODE_TLS_REJECT_UNAUTHORIZED, secureProtocol,
        minVersion, ciphers. List file:line and the matched NAME only. Do not copy the line or any value. If a passphrase
        or secret appears on a line, do not repeat it anywhere.
Step 4. Write 06-certs/review.md: counts by flag; the BELOW-THRESHOLD and UNKNOWN rows; for each TLS/signing location, which
        inventory file it could use IF the path appears as a literal in a config you may read (otherwise "unknown: ask owner").
        Add a section "Questions for the security team": which files are live partner or mTLS or JWT-signing material versus
        test material; who owns reissue; where are the real private keys held; is Node run with a lowered security level or
        custom OpenSSL options (--openssl-legacy-provider, --tls-min-v1.0, --tls-cipher-list, NODE_OPTIONS in CI/PM2/systemd)
        -> mark each "confirm" (you cannot see them).
Step 5. Add one row per BELOW-THRESHOLD or UNKNOWN item to 04-findings/finding-register.csv with category "certificate",
        severity "must-fix" for BELOW-THRESHOLD and "verify" for UNKNOWN, lane "environment", status "open". Evidence = path only.
Stop after Step 5. Do not generate, delete, move or "fix" any key or certificate.
```

## Expected outputs

`06-certs/certs.json`, `inventory.csv`, `review.md`; new register rows. No key material, no passphrases, no certificate subject text.

## Stop conditions

- A real-looking private key is in the repository. Report the path only to the human **immediately**; security decides what to do
  with the repository's history. The agent does not delete, move, or open it.
- `certs` fails or reports sizes it cannot parse: "UNKNOWN", never guessed.
- A search hit line contains something that looks like a secret: record file:line only; do not quote it.

## Human must approve (G5)

Security reviews `review.md`, classifies each file as live or test material, and decides reissue, accepted risk or "no
change". Handshake tests against partner endpoints (a PLAYBOOK Phase 14 item) are run by people from an approved host: this
prompt does not and cannot test connectivity.

## Notes

- Whether Node 24 rejects a specific certificate also depends on chain, signature algorithm and usage, which `certs` does not
  report. Size is a screening check, not a verdict.
- Non-RSA/ECC details, `.pfx` password handling and key conversion are "confirm" items.
