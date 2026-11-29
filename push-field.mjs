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
