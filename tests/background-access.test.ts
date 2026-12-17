import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Duplex } from 'node:stream';
import type { BrowserWindow, WebContents } from 'electron';
import { expect, test } from 'vitest';
import { guardBackgroundAccess } from '../src/main/background-access';

test('background access requires an inactive window and fresh approval after intervention', async () => {
  let focused = false, visible = true, minimized = false, busy = false, enabled = true;
  const win = Object.assign(new EventEmitter(), {
    isFocused: () => focused, isVisible: () => visible, isMinimized: () => minimized,
    isDestroyed: () => false, isEnabled: () => enabled
  });
  const view = new EventEmitter();
  const replies: string[] = [];
  const pipe = new Duplex({
    read() {},
    write(bytes, _, done) { replies.push(bytes.toString().trim()); done(); }
  });
  guardBackgroundAccess(win as BrowserWindow, [view as WebContents], pipe, () => busy);
  await new Promise<void>(resolve => pipe.once('resume', resolve));
  function check(expectation: string) {
    const ticket = randomUUID();
    pipe.push(ticket + '\n');
    expect(replies.shift()).toBe(expectation + ' ' + ticket);
    return ticket;
  }
  check('deny'); // No observed blur yet.
  win.emit('blur');
  focused = true;
  check('deny');
  focused = false;
  enabled = false;
  check('deny');
  enabled = true;
  busy = true;
  check('deny');
  busy = false;
  for (const event of ['focus', 'maximize', 'unmaximize', 'minimize', 'hide', 'close']) {
    win.emit('blur');
    const ticket = check('allow');
    win.emit(event);
    expect(replies.shift()).toBe('cancel ' + ticket);
    check('deny');
  }
  for (const type of ['mouseDown', 'mouseWheel', 'keyDown']) {
    win.emit('blur');
    const ticket = check('allow');
    view.emit('before-mouse-event', {}, { type:'mouseMove' });
    expect(replies).toEqual([]);
    view.emit(type === 'keyDown' ? 'before-input-event' : 'before-mouse-event', {}, { type });
    expect(replies.shift()).toBe('cancel ' + ticket);
    check('deny');
  }
  minimized = true;
  const minimizedJob = check('allow');
  win.emit('restore');
  expect(replies.shift()).toBe('cancel ' + minimizedJob);
  minimized = visible = false;
  const hiddenJob = check('allow');
  win.emit('show');
  expect(replies.shift()).toBe('cancel ' + hiddenJob);
  pipe.destroy();
});
