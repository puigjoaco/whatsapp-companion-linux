import { test, expect } from 'vitest';
import { build } from 'esbuild';
import { spawn, execFile } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { join } from 'node:path';
import { promisify } from 'node:util';

test.skipIf(process.platform !== 'linux')('only opt in to XWayland on a local display, for both tray and menu launches', async () => {
  const dir = await mkdtemp('/tmp/wa-session-');
  try {
    const app = join(dir, 'whatsapp-companion');
    await build({ entryPoints:['linux/session/launcher.mjs'], outfile:app, platform:'node', bundle:true, format:'cjs' });
    await mkdir(join(dir, 'app'));
    await writeFile(join(dir,'app','whatsapp-companion'), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode:0o700 });
    const launch = async (display: string, ...args: string[]) => {
      const env = { ...process.env, HOME:dir, XDG_CONFIG_HOME:dir, XDG_RUNTIME_DIR:dir, WAYLAND_DISPLAY:'wayland-test', DISPLAY:display };
      const { stdout } = await promisify(execFile)(process.execPath, [app, ...args], { env });
      return stdout.trim().split('\n');
    };
    const hidden = ['--remote-debugging-pipe', '--hidden', '--companion-background'];
    expect(await launch(':1', '--hidden', '--ozone-platform=x11')).toEqual(hidden);
    await mkdir(join(dir, 'WhatsApp Companion'));
    await writeFile(join(dir, 'WhatsApp Companion', 'use-xwayland'), '');
    expect(await launch(':1', '--hidden')).toEqual([...hidden, '--ozone-platform=x11']);
    expect(await launch(':1.0')).toEqual(['--remote-debugging-pipe', '--ozone-platform=x11']);
    expect(await launch('', '--hidden')).toEqual(hidden);
    expect(await launch('localhost:10.0', '--hidden')).toEqual(hidden);
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test.skipIf(process.platform !== 'linux')('system shutdown lets Electron finish and preserves genuine failures', async () => {
  const dir = await mkdtemp('/tmp/wa-session-');
  try {
    const app = join(dir, 'whatsapp-companion');
    const env = { ...process.env, XDG_RUNTIME_DIR:dir, XDG_CONFIG_HOME:dir, HOME:dir };
    await build({ entryPoints:['linux/session/launcher.mjs'], outfile:app, platform:'node', bundle:true, format:'cjs' });
    await mkdir(join(dir, 'app'));
    const run = async (body: string, stop = true) => {
      await writeFile(join(dir,'app','whatsapp-companion'), '#!/usr/bin/env node\n' + body, { mode:0o700 });
      const launcher = spawn(process.execPath, [app, '--hidden'], { env });
      const exit = once(launcher, 'exit');
      if (stop) {
        await once(launcher.stdout, 'data');
        launcher.kill('SIGTERM');
      }
      return await exit;
    };
    // Electron's own scope already received SIGTERM. A second one would interrupt cleanup.
    expect(await run(`
      process.on('SIGTERM', () => process.exit(42));
      console.log('draining');
      setTimeout(() => process.exit(0), 250);
    `)).toEqual([0, null]);
    // When only the launcher is stopped it must still forward SIGTERM.
    expect(await run("console.log('ready'); setTimeout(() => process.exit(42), 4000)")).toEqual([0, null]);
    expect(await run("console.log('ready'); setTimeout(() => process.exit(1), 100)")).toEqual([1, null]);
    expect(await run("console.log('ready'); setTimeout(() => process.kill(process.pid, 'SIGKILL'), 100)")).toEqual([1, null]);
    expect(await run("process.kill(process.pid, 'SIGTERM')", false)).toEqual([1, null]);
  } finally { await rm(dir,{recursive:true,force:true}); }
}, 10000);

test.skipIf(process.platform !== 'linux')('private pipe sessions keep the same hidden app and disconnect when shown', async () => {
  // CI puts TMPDIR on a noexec tmpfs. This fake executable needs an executable directory.
  const dir = await mkdtemp('/tmp/wa-session-');
  const env = { ...process.env, XDG_RUNTIME_DIR:dir, XDG_CONFIG_HOME:dir, HOME:dir, PATH:dir + ':' + process.env.PATH };
  const app = join(dir, 'whatsapp-companion');
  const ctl = async (...args: string[]) => (await promisify(execFile)(process.execPath, [app+'-ctl', ...args], { env })).stdout.trim();
  try {
    await build({ entryPoints:['linux/session/launcher.mjs'], outfile:app, platform:'node', bundle:true, format:'cjs' });
    await symlink(app, app+'-ctl');
    await symlink('/bin/false', join(dir,'systemd-run'));
    await mkdir(join(dir, 'app'));
    await writeFile(join(dir,'app','whatsapp-companion'), `#!/usr/bin/env node
const fs = require('node:fs');
if (!process.argv.includes('--remote-debugging-pipe')) process.exit(1);
fs.writeSync(5, 'H');
let visible = false;
process.on('SIGUSR2', () => {
  visible = !visible;
  fs.writeSync(5, visible ? 'V' : 'H');
});
process.on('SIGTERM', () => process.exit());
let pending = '';
new (require('node:net').Socket)({fd:3}).setEncoding('utf8').on('data', chunk => {
  const messages = (pending + chunk).split('\\0');
  pending = messages.pop();
  for (const data of messages) {
    const {id, method, sessionId} = JSON.parse(data);
    const result = method === 'Target.attachToBrowserTarget' ? {sessionId:'fixture'} : {product:'test',targetInfos:[]};
    fs.writeSync(4, JSON.stringify({id, sessionId, result})+'\\0');
  }
});`, {mode:0o700});
    const owner = spawn(process.execPath, [app, '--hidden'], { env, stdio:'inherit' });
    const exit = once(owner, 'exit');
    try {
      await expect.poll(()=>ctl('status')).toMatch(/^Running \d+ hidden$/);
      const running = await ctl('status');
      const port = await ctl('cdp-start');
      const base = 'http://127.0.0.1:' + port;
      const url = base + '/json/version';
      await expect(ctl('cdp-start')).rejects.toThrow('Another agent');
      expect((await fetch(url, {headers:{Origin:'https://example.com'}})).status).toBe(403);
      const info = await (await fetch(url)).json();
      const client = new WebSocket(info.webSocketDebuggerUrl);
      await once(client,'open');
      const response = once(client,'message');
      client.send(JSON.stringify({id:42,method:'Browser.getVersion'}));
      expect(JSON.parse((await response)[0].data)).toMatchObject({id:42,result:{product:'test'}});
      const closed = once(client,'close');
      await ctl('cdp-stop');
      await closed;
      expect(await ctl('status')).toBe(running);
      await expect(fetch(url)).rejects.toThrow();
      const next = await ctl('cdp-start');
      process.kill(Number(running.split(' ')[1]), 'SIGUSR2');
      await expect.poll(()=>ctl('status')).toBe(running.replace('hidden','visible'));
      await expect(fetch('http://127.0.0.1:'+next+'/json/list')).rejects.toThrow();
      await expect(ctl('cdp-start')).rejects.toThrow('visible');
      process.kill(Number(running.split(' ')[1]), 'SIGUSR2');
      await expect.poll(()=>ctl('status')).toBe(running);
      const last = await ctl('cdp-start');
      owner.kill('SIGTERM');
      await expect(ctl('cdp-start')).rejects.toThrow('stopping');
      await expect(fetch('http://127.0.0.1:'+last+'/json/list')).rejects.toThrow();
      await ctl('stop');
      expect((await exit)[0]).toBe(0);
    } finally {
      if (owner.exitCode === null) owner.kill();
      await exit;
    }
  } finally { await rm(dir,{recursive:true,force:true}); }
},15000);
