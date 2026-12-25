import type { BrowserWindow, WebContents } from 'electron';
import type { Duplex } from 'node:stream';
import { createInterface } from 'node:readline';

// A refusal names only its category, never chat content.
export type DenyReason = 'closing' | 'dialog' | 'focused' | 'not-blurred' | 'loading' | 'panel' |
  'sticker-maker' | 'assistant' | 'draft' | 'composing' | 'chat-loading';

// Only the local launcher has the other end. No page data goes over this pipe.
export function guardBackgroundAccess(win: BrowserWindow, views: WebContents[], pipe: Duplex, busy: () => DenyReason | undefined, agent: (connected: boolean) => void) {
  let blurred = false;
  let granted: string | undefined;
  const takeover = () => {
    blurred = false;
    if (granted && pipe.writable) pipe.write('cancel ' + granted + '\n');
    granted = undefined;
  };
  win.on('blur', () => { blurred = true; });
  win.on('focus', takeover);
  win.on('show', takeover);
  win.on('restore', takeover);
  win.on('hide', takeover);
  win.on('minimize', takeover);
  win.on('maximize', takeover);
  win.on('unmaximize', takeover);
  win.on('close', takeover);
  for (const view of views) {
    view.on('render-process-gone', takeover);
    view.on('before-input-event', takeover);
    view.on('before-mouse-event', (_event, mouse) => {
      if (mouse.type === 'mouseDown' || mouse.type === 'mouseWheel') takeover();
    });
  }
  const lines = createInterface({ input: pipe });
  lines.on('error', () => pipe.destroy());
  pipe.on('close', () => agent(false));
  lines.on('line', ticket => {
    // Sent around every agent session, whichever way it connects.
    if (ticket === 'agent' || ticket === 'idle') return agent(ticket === 'agent');
    if (!pipe.writable || !/^[a-f0-9-]{36}$/.test(ticket)) return;
    // An app-modal prompt also blurs its parent while the user is in Companion.
    const reason = win.isDestroyed() ? 'closing' : !win.isEnabled() ? 'dialog' : win.isFocused() ? 'focused' :
      win.isVisible() && !win.isMinimized() && !blurred ? 'not-blurred' : busy();
    granted = reason ? undefined : ticket;
    pipe.write((reason ? 'deny ' + ticket + ' ' + reason : 'allow ' + ticket) + '\n');
  });
}
