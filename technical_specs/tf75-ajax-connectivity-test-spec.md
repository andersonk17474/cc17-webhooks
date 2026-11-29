# Tf75 AJAX Connectivity Test: Technical Specification

Audience: a coding agent working in the local `cc17-webhooks` folder.
Goal: add a one-button connectivity test to the existing Tf75 demo app, then push the changed files to the ServiceNow instance.

**Agent scope: edit the local files, push them, report the push output, and stop.** The human runs the browser test (section 7). The agent does not test, open a browser, or verify the page. If the section 5 edits are already present in the local files, skip straight to section 6 and push.

## 1. Summary

When a user clicks a **Test connection** button on the existing `Tf75AppDemo` UI page, the page calls a new `ping` method on the existing `Tf75ApplicationAJaxAccess` script include through `GlideAjax`, and displays the response in the page.

A successful result proves four things: the page loads, the client script runs, the script include resolves and is client callable, and the server answers.

## 2. Environment

| Item | Value |
|---|---|
| Instance | `https://dev492214.service-now.com` (a personal developer instance) |
| Scope | `global` (all Tf75 records are global scope) |
| Local project folder | `cc17-webhooks` |
| SDK | `now-sdk` 4.14.3, installed globally |
| Auth alias | `pdi-agent-exec` (basic auth, service user `svc.ai-agent.sdk-exec`) |
| Shell | PowerShell on Windows |

## 3. Constraints

1. **Edit existing files only.** Do not create new app files. The only new file allowed is `push.ps1` (section 6) if it does not already exist.
2. **Do not touch** `ui_scripts/`, `ui_macros/`, or `script_includes/Tf75ApplicationCore.js`.
3. **Preserve existing behavior.** Keep all existing methods, markup and functions. Add to them; do not rewrite them.
4. **Match the existing code style** of each file (indentation, naming, quote style, class pattern). Read each file fully before editing.
5. **Never print, log, hard-code or commit credentials.** Authentication is handled by the stored `now-sdk` alias.
6. Do not request or assume admin privileges. The pushes in section 6 run through `now-sdk exec` as the service user.
7. Make the smallest change that satisfies the acceptance criteria in section 8.
8. **Do not test.** No browser testing, no calling the endpoint, no extra `now-sdk exec` or `query` runs beyond the three pushes in section 6.

## 4. File map

| Local file | Instance table | Record name | Field |
|---|---|---|---|
| `script_includes/Tf75ApplicationAJaxAccess.js` | `sys_script_include` | `Tf75ApplicationAJaxAccess` | `script` |
| `ui_pages/html/Tf75AppDemo.html` | `sys_ui_page` | `Tf75AppDemo` | `html` |
| `ui_pages/js/Tf75AppDemo.js` | `sys_ui_page` | `Tf75AppDemo` | `client_script` |

Note: `ui_scripts/Tf75AppDemo.js` is a different record type (`sys_ui_script`). It shares a name with the UI page but is out of scope for this task.

## 5. Changes

### 5.1 Script include: add `ping`

File: `script_includes/Tf75ApplicationAJaxAccess.js`

The script include is already marked client callable. Add one method alongside the existing ones. If the file uses `Object.extendsObject(AbstractAjaxProcessor, {...})`, add it inside that object literal; if it uses another pattern, follow that pattern.

```javascript
ping: function () {
    return JSON.stringify({
        ok: true,
        user: gs.getUserName(),
        time: new GlideDateTime().getValue()
    });
},
```

Rules:
- It must return a **string** (the JSON text), because `getXMLAnswer` hands back a string.
- Return nothing sensitive: only the user name and a timestamp.
- Mind the comma placement between methods.

### 5.2 UI page HTML: add the button and output area

File: `ui_pages/html/Tf75AppDemo.html`

Add the following **inside the existing Jelly root element**. Do not add a second root and do not remove existing content.

```html
<button type="button" id="tf75_ping_btn" onclick="tf75Ping()">Test connection</button>
<pre id="tf75_ping_out">Click the button to test.</pre>
```

### 5.3 UI page client script: add `tf75Ping`

File: `ui_pages/js/Tf75AppDemo.js`

Add this function at the top level of the client script so the inline `onclick` can reach it. If the existing script keeps its functions inside a namespace object, expose `tf75Ping` globally anyway (for example `window.tf75Ping = tf75Ping;`), or change the button to call the namespaced version.

```javascript
function tf75Ping() {
    var out = document.getElementById('tf75_ping_out');
    out.textContent = 'Calling...';
    var ga = new GlideAjax('Tf75ApplicationAJaxAccess');
    ga.addParam('sysparm_name', 'ping');
    ga.getXMLAnswer(function (answer) {
        out.textContent = answer ? answer : 'No response (empty answer)';
    });
}
```

## 6. Push to the instance

### 6.0 SDK usage rules

The connection to the instance is already set up in `now-sdk`. The agent only uses it; it never configures it.

- **Alias:** use only `pdi-agent-exec` (host `https://dev492214.service-now.com`, type `basic`). It is already stored and is passed by `push.ps1` with `-a pdi-agent-exec`.
- **Pre-flight (once, before the first push):** run `now-sdk auth --list`. It shows aliases without secrets. Expect `pdi-agent-exec` for `dev492214` with type `basic`. If the alias is missing, stop and tell the human.
- **Allowed commands:** `now-sdk auth --list`, and `now-sdk exec --file ...` through `push.ps1`. Nothing else.
- **Forbidden commands:** `now-sdk auth --add`, `--delete` and `--print`; `now-sdk install`, `deploy`, `download`, `transform`; and any command that reads, prints, or sets credentials. Never ask the human for a password or put one in a file, an environment variable or a command.
- **On any auth error** (401, 403, "unauthorized", "login failed"): stop. Report the error text exactly, and do not retry with another alias, re-add credentials, or change roles or ACLs.
- **Blast radius:** `exec` runs server-side as the service user. The push script only updates the one record named by `-Name`, in the table named by `-Table`. Do not widen it.

### 6.1 Helper script

If `push.ps1` does not exist in `cc17-webhooks`, create it with exactly this content:

```powershell
param([string]$Table, [string]$Name, [string]$Field, [string]$File)
$content = Get-Content -Raw $File
$json = $content | ConvertTo-Json
$js = @"
var gr = new GlideRecord('$Table');
gr.addQuery('name', '$Name');
gr.query();
if (gr.next()) {
  gr.setValue('$Field', $json);
  gr.update();
  gs.print('Updated $Table / $Name / $Field');
} else {
  gs.print('NOT FOUND: $Table / $Name');
}
"@
$tmp = Join-Path $env:TEMP "push_$Name.js"
Set-Content -Path $tmp -Value $js -Encoding utf8
now-sdk exec --file $tmp -a pdi-agent-exec --scope global --reason "push $Name $Field"
```

How it works: it reads a local file, wraps its content as a JSON string inside a small server-side script, and runs that script on the instance with `now-sdk exec`. `exec` records a rollback context by default.

### 6.2 Push commands

Run from the `cc17-webhooks` folder, in this order:

```powershell
.\push.ps1 -Table sys_script_include -Name Tf75ApplicationAJaxAccess -Field script -File script_includes\Tf75ApplicationAJaxAccess.js
.\push.ps1 -Table sys_ui_page -Name Tf75AppDemo -Field html -File ui_pages\html\Tf75AppDemo.html
.\push.ps1 -Table sys_ui_page -Name Tf75AppDemo -Field client_script -File ui_pages\js\Tf75AppDemo.js
```

Each run must print a line starting with `Updated`. If a run prints `NOT FOUND`, stop and report it: the record name on the instance does not match the expected name. Do not guess a different name.

## 7. Test procedure (human only; the agent skips this section)

1. Open `https://dev492214.service-now.com/Tf75AppDemo.do` in a browser where you are logged in.
2. Click **Test connection**.
3. Expected output (user and time will vary):

```json
{"ok":true,"user":"<logged-in user>","time":"2026-11-29 12:00:00"}
```

The `user` value is the person logged into the browser, not the service account.

## 8. Acceptance criteria

- [ ] `Tf75ApplicationAJaxAccess.js` has a `ping` method returning a JSON string; all prior methods are unchanged.
- [ ] `Tf75AppDemo.html` has the button and the `<pre>`, inside the existing root, with prior content intact.
- [ ] `Tf75AppDemo.js` defines `tf75Ping`, reachable from the button's `onclick`.
- [ ] All three pushes printed `Updated ...`, and the agent reported each output line.
- [ ] No other local file was modified, and no credentials appear in any file or output.
- [ ] The agent stopped after the pushes without testing.

The `"ok":true` browser result in section 7 is the human's check and is not part of the agent's acceptance criteria.

## 9. Troubleshooting

| Symptom | Likely cause | Action |
|---|---|---|
| Page shows "No response (empty answer)" | Script include not client callable, or its name does not match `'Tf75ApplicationAJaxAccess'` exactly | Check **Client callable** on the `sys_script_include` record and the spelling |
| Button does nothing | `tf75Ping` not global, or a JavaScript error in the client script | Open the browser console; expose the function globally |
| Server error or empty `ping` result | The `ping` method has a syntax error or missed comma | Re-read the script include; run `now-sdk exec --server-logs` for a stack trace |
| `NOT FOUND` from a push | Record name differs from the file name | Stop; report the name and check the record on the instance |
| Push worked but the page looks unchanged | Browser cache | Hard refresh (Ctrl+F5) |

## 10. Rollback

Every `now-sdk exec` run saves a record on the instance under **Script Execution History** (`sys_script_execution_history_list.do`). Open the run that made the change and use its rollback action to revert that push. Local files can be reverted with version control or the editor's undo.
