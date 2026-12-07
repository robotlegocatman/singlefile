// Makes, lists and removes trymy.poop.skin mirrors on Hugging Face Spaces (https://<you>-<name>.hf.space).
//
//   node mirror/new-link.mjs                 make a new link with a random name
//   node mirror/new-link.mjs new <name>      make a new link with this name
//   node mirror/new-link.mjs list            show your links and whether each is running
//   node mirror/new-link.mjs update          put the current mirror code on every link
//   node mirror/new-link.mjs remove <name>   delete a link
//
// Sign-in: a Hugging Face access token with "write" permission (huggingface.co/settings/tokens). The first run
// asks for it and saves it where Hugging Face's own tools keep it (~/.cache/huggingface/token); HF_TOKEN works too.
// Each Space holds README.md and Dockerfile from mirror/huggingface and a copy of mirror/deno/main.ts.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const API = 'https://huggingface.co/api';
const TOKEN_FILE = path.join(os.homedir(), '.cache', 'huggingface', 'token');
const TAG = 'lumen-mirror'; // marks our Spaces, so "list" and "update" leave your other Spaces alone

async function token() {
  if (process.env.HF_TOKEN) return process.env.HF_TOKEN.trim();
  try { const t = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); if (t) return t; } catch {}
  if (!process.stdin.isTTY) throw new Error('No Hugging Face token. Run this in a terminal once to enter it, or set HF_TOKEN.');
  console.log('Paste a Hugging Face access token with "write" permission (make one at https://huggingface.co/settings/tokens).');
  // Hidden as you paste it: only the prompt is shown.
  let muted = false;
  const output = new (await import('node:stream')).Writable({ write(chunk, enc, cb) { if (!muted) process.stdout.write(chunk, enc); cb(); } });
  const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
  const asked = rl.question('Token (hidden): ');
  muted = true;
  const t = (await asked).trim();
  muted = false;
  process.stdout.write('\n');
  rl.close();
  if (!/^hf_[A-Za-z0-9]{20,}$/.test(t)) throw new Error('That doesn’t look like a Hugging Face token (they start with hf_).');
  fs.mkdirSync(path.dirname(TOKEN_FILE), { recursive: true });
  fs.writeFileSync(TOKEN_FILE, t, { mode: 0o600 });
  console.log('Saved. You won’t be asked again on this computer.');
  return t;
}

async function hf(tok, method, p, body, type = 'application/json') {
  const r = await fetch(API + p, {
    method,
    headers: { authorization: 'Bearer ' + tok, ...(body != null ? { 'content-type': type } : {}) },
    body: body == null ? undefined : (type === 'application/json' ? JSON.stringify(body) : body)
  });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!r.ok) {
    const msg = (data && data.error) || text || r.statusText;
    const e = new Error(method + ' ' + p + ' → ' + r.status + ': ' + msg); e.status = r.status; throw e;
  }
  return data;
}

// The address Hugging Face gives a Space: <owner>-<name>.hf.space, lowercase, other characters as "-".
const linkFor = (owner, name) => 'https://' + (owner + '-' + name).toLowerCase().replace(/[^a-z0-9-]/g, '-') + '.hf.space';

function spaceFiles() {
  const readme = fs.readFileSync(path.join(HERE, 'huggingface', 'README.md'), 'utf8').replace(/^---\n/, '---\ntags:\n- ' + TAG + '\n');
  return [
    ['README.md', readme],
    ['Dockerfile', fs.readFileSync(path.join(HERE, 'huggingface', 'Dockerfile'), 'utf8')],
    ['main.ts', fs.readFileSync(path.join(HERE, 'deno', 'main.ts'), 'utf8')]
  ];
}

async function upload(tok, id, summary) {
  const lines = [{ key: 'header', value: { summary, description: '' } }];
  for (const [p, content] of spaceFiles()) lines.push({ key: 'file', value: { path: p, content: Buffer.from(content).toString('base64'), encoding: 'base64' } });
  await hf(tok, 'POST', '/spaces/' + id + '/commit/main', lines.map(l => JSON.stringify(l)).join('\n'), 'application/x-ndjson');
}

async function stage(tok, id) {
  try { return (await hf(tok, 'GET', '/spaces/' + id + '/runtime')).stage || '?'; } catch { return '?'; }
}

async function mySpaces(tok, owner) {
  const list = await hf(tok, 'GET', '/spaces?author=' + encodeURIComponent(owner) + '&full=true&limit=200');
  return list.filter(s => (s.tags || []).includes(TAG) || (s.cardData && (s.cardData.tags || []).includes(TAG)));
}

const randomName = () => {
  const words = ['notes', 'study', 'math', 'lab', 'docs', 'quiz', 'class', 'help', 'tools', 'board'];
  return words[Math.floor(Math.random() * words.length)] + '-' + Math.random().toString(36).slice(2, 6);
};

async function main() {
  const [cmd = 'new', arg] = process.argv.slice(2);
  const tok = await token();
  const owner = (await hf(tok, 'GET', '/whoami-v2')).name;

  if (cmd === 'new') {
    const name = arg || randomName();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(name)) throw new Error('Names use letters, numbers, ".", "_" and "-".');
    await hf(tok, 'POST', '/repos/create', { type: 'space', name, sdk: 'docker', private: false });
    await upload(tok, owner + '/' + name, 'Mirror');
    const link = linkFor(owner, name);
    console.log('Made ' + link);
    process.stdout.write('Building (usually 1–3 minutes)');
    for (let i = 0; i < 60; i++) {
      const s = await stage(tok, owner + '/' + name);
      if (s === 'RUNNING') { console.log('\nRunning: ' + link); return; }
      if (/ERROR|FAILED/.test(s)) { console.log('\nThe build failed (' + s + '). See https://huggingface.co/spaces/' + owner + '/' + name); process.exitCode = 1; return; }
      process.stdout.write('.');
      await new Promise(r => setTimeout(r, 10000));
    }
    console.log('\nStill building. It will be at ' + link);
    return;
  }
  if (cmd === 'list') {
    const spaces = await mySpaces(tok, owner);
    if (!spaces.length) return console.log('No links yet. Make one with: node mirror/new-link.mjs');
    for (const s of spaces) console.log(linkFor(owner, s.id.split('/')[1]) + '  ' + await stage(tok, s.id));
    return;
  }
  if (cmd === 'update') {
    for (const s of await mySpaces(tok, owner)) { await upload(tok, s.id, 'Update the mirror'); console.log('Updated ' + linkFor(owner, s.id.split('/')[1])); }
    return;
  }
  if (cmd === 'remove') {
    if (!arg) throw new Error('Which one? node mirror/new-link.mjs remove <name>');
    const name = arg.replace(/^https:\/\//, '').replace(/\.hf\.space\/?$/, '').replace(new RegExp('^' + owner + '-', 'i'), '');
    const s = (await mySpaces(tok, owner)).find(x => x.id.split('/')[1].toLowerCase() === name.toLowerCase());
    if (!s) throw new Error('None of your links is called ' + name + '.');
    await hf(tok, 'DELETE', '/repos/delete', { type: 'space', name: s.id.split('/')[1] });
    return console.log('Removed ' + linkFor(owner, s.id.split('/')[1]));
  }
  throw new Error('Unknown command. Use: new [name], list, update, remove <name>');
}

main().catch(e => { console.error(e.message); process.exitCode = 1; });
