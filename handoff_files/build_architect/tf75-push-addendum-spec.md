# Tf75 Push Step: Addendum Spec

Audience: the build agent working in the local `cc17-webhooks` folder.
Supersedes: sections 6.0, 6.1 and 6.2 of `technical_specs/tf75-ajax-connectivity-test-spec.md` (the push step only). Sections 1 to 5 of that spec (the local edits) are unchanged.

## 1. Why this addendum exists

The first push corrupted the target fields on the instance. After it, the script and HTML fields contained the literal text `[object Object]`.

Cause: the old `push.ps1` read each file with `Get-Content -Raw | ConvertTo-Json`. In Windows PowerShell that serializes the string as a JSON **object** (the text plus hidden properties) instead of a plain JSON string. The server-side script then called `setValue` with an object, and ServiceNow stored its text form.

This addendum replaces the PowerShell helper with a Node helper that serializes with `JSON.stringify`, refuses to send anything that isn't a plain string, and re-reads each field after writing to prove the stored value matches what was sent.

The instance copies of the three affected fields are currently damaged. Pushing the correct local files over them fixes that. No rollback is needed or requested.

## 2. Environment

| Item | Value |
|---|---|
| Instance | `https://dev492214.service-now.com` (personal developer instance) |
| Scope | `global` |
| Project folder | `cc17-webhooks` |
| SDK | `now-sdk` 4.14.x, installed globally, already authenticated |
| Alias | The alias the human names in the prompt. If none is named, use `pdi-agent-exec`. |
| Runtime | Node (already installed; `node -v` reported v26.x) |

## 3. Targets

The same three writes as before:

| Local file | Table | Record name | Field |
|---|---|---|---|
| `script_includes/Tf75ApplicationAJaxAccess.js` | `sys_script_include` | `Tf75ApplicationAJaxAccess` | `script` |
| `ui_pages/html/Tf75AppDemo.html` | `sys_ui_page` | `Tf75AppDemo` | `html` |
| `ui_pages/js/Tf75AppDemo.js` | `sys_ui_page` | `Tf75AppDemo` | `client_script` |

## 4. Rules

1. **Retire the old helper.** Rename `push.ps1` to `push.ps1.DEPRECATED` (do not delete it) and never run it again.
2. **Do not edit the local app files in this step.** They are the source of truth. If any of them contains the text `[object Object]`, stop and report it: the helper will refuse to push it.
3. **Approval gate (required by the SDK's own guidance for agents running `now-sdk exec`).** Run the dry runs in section 6, show the human the output, and **stop and wait for an explicit "approved" from the human** before running any real push. Approval covers exactly the three pushes shown. If anything about a push changes (a different file, field, alias or scope), ask again.
4. **Allowed commands:** `node push-field.mjs ...` and `now-sdk auth --list`. Nothing else.
5. **Forbidden:** `now-sdk auth --add`, `--delete`, `--print`; `now-sdk install`, `deploy`, `download`, `transform`; any command that reads, prints or sets credentials; running the generated server script by hand; and any `--no-record-for-rollback` flag. Never ask the human for a password.
6. **On any auth error** (401, 403, "unauthorized", "login failed"): stop and report the error text exactly. Do not retry with another alias, change roles or ACLs, or re-add credentials.
7. **No testing.** No browser checks and no extra queries. The helper's own verification (section 5) is the only check.
8. Stop after the three pushes and report.

## 5. The helper: `push-field.mjs`

Create this file in `cc17-webhooks` with exactly this content.

```javascript
#!/usr/bin/env node
// push-field.mjs: write one local file into one field of one existing record via `now-sdk exec`.
// Usage: node push-field.mjs <table> <record-name> <field> <file> <alias> [--dry-run]
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const ALLOWED = {
  sys_script_include: ['script'],
  sys_ui_page: ['html', 'client_script'],
};
const SAFE_NAME = /^[A-Za-z0-9_]+$/;
const SAFE_ALIAS = /^[A-Za-z0-9_-]+$/;

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const [table, name, field, file, alias] = args.filter((a) => !a.startsWith('--'));

function fail(msg) {
  console.error('PUSH ABORTED: ' + msg);
  process.exit(2);
}

if (!table || !name || !field || !file || !alias) {
  fail('usage: node push-field.mjs <table> <name> <field> <file> <alias> [--dry-run]');
}
if (!ALLOWED[table] || !ALLOWED[table].includes(field)) fail(`${table}.${field} is not an allowed target`);
if (!SAFE_NAME.test(name)) fail('record name has unexpected characters');
if (!SAFE_ALIAS.test(alias)) fail('alias has unexpected characters');

// Normalize line endings so Windows files compare cleanly against what the instance stores.
const content = readFileSync(resolve(file), 'utf8').replace(/\r\n/g, '\n');
if (content.trim().length < 10) fail('local file is empty or too short');
if (content.includes('[object Object]')) fail('local file contains "[object Object]"; refusing to push');

// JSON.stringify always yields a plain JS string literal. U+2028/2029 are escaped for older script engines.
const literal = JSON.stringify(content)
  .replace(/\u2028/g, '\\u2028')
  .replace(/\u2029/g, '\\u2029');

const serverScript = `
var table = ${JSON.stringify(table)};
var recName = ${JSON.stringify(name)};
var field = ${JSON.stringify(field)};
var val = ${literal};
var gr = new GlideRecord(table);
gr.addQuery('name', recName);
gr.query();
var found = gr.getRowCount();
if (typeof val !== 'string') {
  gs.print('ABORT: value is not a string');
} else if (found !== 1) {
  gs.print('ABORT: expected 1 record named ' + recName + ' in ' + table + ', found ' + found);
} else {
  gr.next();
  gr.setValue(field, val);
  gr.update();
  var chk = new GlideRecord(table);
  chk.get(gr.getUniqueValue());
  var after = String(chk.getValue(field) || '').replace(/\\r\\n/g, '\\n');
  if (after === val) {
    gs.print('VERIFIED ' + table + ' / ' + recName + ' / ' + field + ' (' + val.length + ' chars)');
  } else {
    gs.print('MISMATCH ' + table + ' / ' + recName + ' / ' + field + ': sent ' + val.length + ' chars, stored ' + after.length + ' chars');
  }
}
`;

const dir = mkdtempSync(join(tmpdir(), 'push-'));
const tmp = join(dir, `${name}.${field}.js`);
writeFileSync(tmp, serverScript, 'utf8');

const cmd = `now-sdk exec --file "${tmp}" -a ${alias} --scope global --reason "push ${name} ${field}"`;

if (dryRun) {
  console.log('DRY RUN. Nothing was sent.');
  console.log('Target:  ' + table + ' / ' + name + ' / ' + field);
  console.log('Source:  ' + resolve(file) + ' (' + content.length + ' chars after LF normalization)');
  console.log('Alias:   ' + alias + '  Scope: global');
  console.log('Command: ' + cmd);
  process.exit(0);
}

const r = spawnSync(cmd, { shell: true, encoding: 'utf8' });
process.stdout.write(r.stdout || '');
process.stderr.write(r.stderr || '');
process.exit((r.stdout || '').includes('VERIFIED') ? 0 : 1);
```

What the generated server script does, in order: confirms the value is a string, confirms exactly one record has the given name, writes the field, re-reads the record, and prints one of `VERIFIED`, `MISMATCH` or `ABORT`. The wrapper is the same for every push; only the three variables at the top and the file content change.

## 6. Procedure

### 6.1 Dry runs (nothing is sent)

Run from `cc17-webhooks`, substituting the alias:

```powershell
node push-field.mjs sys_script_include Tf75ApplicationAJaxAccess script script_includes/Tf75ApplicationAJaxAccess.js <alias> --dry-run
node push-field.mjs sys_ui_page Tf75AppDemo html ui_pages/html/Tf75AppDemo.html <alias> --dry-run
node push-field.mjs sys_ui_page Tf75AppDemo client_script ui_pages/js/Tf75AppDemo.js <alias> --dry-run
```

Show the human the three outputs (target, source file with character count, alias, scope, command). **Stop here and wait for "approved".**

### 6.2 Real pushes (only after approval)

Run the same three commands without `--dry-run`, in the same order.

## 7. Expected output and stop conditions

Each push must print one line like this (the character count must equal the one shown in its dry run):

```text
VERIFIED sys_ui_page / Tf75AppDemo / html (1234 chars)
```

| Output line | Meaning | Action |
|---|---|---|
| `VERIFIED ...` | Written and confirmed on the instance | Continue to the next push |
| `MISMATCH ...` | Written, but the stored value differs from what was sent | Stop and report the line; do not retry |
| `ABORT: expected 1 record ...` | Zero or several records have that name | Stop and report; do not guess another name |
| `PUSH ABORTED: ...` | The helper refused locally (bad file or arguments) | Stop and report |
| Any auth or network error | See rule 6 | Stop and report |

## 8. Acceptance criteria

- [ ] `push.ps1` renamed to `push.ps1.DEPRECATED` and never run.
- [ ] `push-field.mjs` created exactly as in section 5.
- [ ] Three dry runs shown to the human, and the agent waited for approval.
- [ ] Three real pushes each printed `VERIFIED` with a character count matching its dry run.
- [ ] No local app file was modified in this step, and no credentials appear in any file or output.
- [ ] The agent stopped after the pushes and reported all three output lines.

The browser test remains the human's check.
