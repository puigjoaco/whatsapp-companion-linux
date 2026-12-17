import { lstatSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

// Connect only to the running launcher. The socket is the job's ownership
// handle: closing it cannot affect a replacement job, even after a disconnect.
export async function connectBackground(chromium) {
  const runtime = process.env.XDG_RUNTIME_DIR || '/run/user/' + process.getuid();
  const dir = lstatSync(runtime);
  if (!dir.isDirectory() || dir.uid !== process.getuid() || (dir.mode & 0o077)) throw Error('Private runtime directory required');
  const socket = createConnection(join(runtime, 'whatsapp-companion.sock'));
  const transport = {
    send: message => socket.write(JSON.stringify(message) + '\n'),
    close: () => socket.destroy()
  };
  const lines = createInterface({ input:socket });
  const timer = setTimeout(transport.close, 6000);
  try {
    await new Promise((resolve, reject) => {
      lines.on('error', error => { socket.destroy(); reject(error); });
      socket.once('close', () => {
        reject(Error('Background access unavailable'));
        transport.onclose?.();
      });
      lines.once('line', line => {
        if (line !== 'ready') return reject(Error(line));
        // Playwright installs frame listeners in promise continuations. Give
        // each CDP message a turn even when several arrive in one socket read.
        lines.on('line', data => setImmediate(() => {
          if (socket.destroyed) return;
          try { transport.onmessage?.(JSON.parse(data)); }
          catch { socket.destroy(); }
        }));
        resolve();
      });
      socket.write('background\n');
    });
    clearTimeout(timer);
    return await chromium.connectOverCDP(transport, { noDefaults:true, timeout:8000 });
  } catch (error) {
    socket.destroy();
    throw error;
  } finally { clearTimeout(timer); }
}
