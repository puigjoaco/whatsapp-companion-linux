import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { Duplex } from 'node:stream';
import type { BrowserWindow, WebContents } from 'electron';
import { expect, test } from 'vitest';
import { guardBackgroundAccess, type DenyReason } from '../src/main/background-access';

test('background access requires an inactive window and fresh approval after intervention', async () => {
  let focused = false, visible = true, minimized = false, enabled = true, destroyed = false;
  let busy: DenyReason | undefined;
  const win = Object.assign(new EventEmitter(), {
    isFocused: () => focused, isVisible: () => visible, isMinimized: () => minimized,
    isDestroyed: () => destroyed, isEnabled: () => enabled
  });
  const view = new EventEmitter();
  const replies: string[] = [];
  const pipe = new Duplex({
    read() {},
    write(bytes, _, done) { replies.push(bytes.toString().trim()); done(); }
  });
  const agent: boolean[] = []; pipe.on('error', () => {});
  guardBackgroundAccess(win as BrowserWindow, [view as WebContents], pipe, () => busy, connected => agent.push(connected));
  await new Promise<void>(resolve => pipe.once('resume', resolve));
  function check(expectation: 'allow' | DenyReason) {
    const ticket = randomUUID();
    pipe.push(ticket + '\n');
    expect(replies.shift()).toBe(expectation === 'allow' ? 'allow ' + ticket : 'deny ' + ticket + ' ' + expectation);
    return ticket;
  }
  check('not-blurred'); // No observed blur yet.
  win.emit('blur');
  focused = true;
  check('focused');
  focused = false;
  enabled = false;
  check('dialog');
  enabled = true;
  busy = 'draft';
  check('draft');
  busy = undefined;
  for (const event of ['focus', 'maximize', 'unmaximize', 'minimize', 'hide', 'close']) {
    win.emit('blur');
    const ticket = check('allow');
    win.emit(event);
    expect(replies.shift()).toBe('cancel ' + ticket);
    check('not-blurred');
  }
  for (const type of ['mouseDown', 'mouseWheel', 'keyDown']) {
    win.emit('blur');
    const ticket = check('allow');
    view.emit('before-mouse-event', {}, { type:'mouseMove' });
    expect(replies).toEqual([]);
    view.emit(type === 'keyDown' ? 'before-input-event' : 'before-mouse-event', {}, { type });
    expect(replies.shift()).toBe('cancel ' + ticket);
    check('not-blurred');
  }
  minimized = true;
  const minimizedJob = check('allow');
  win.emit('restore');
  expect(replies.shift()).toBe('cancel ' + minimizedJob);
  minimized = visible = false;
  const hiddenJob = check('allow');
  win.emit('show');
  expect(replies.shift()).toBe('cancel ' + hiddenJob);
  // Session marks are not tickets: they get no answer and grant nothing.
  pipe.push('agent\nidle\n'); expect(agent).toEqual([true, false]); expect(replies).toEqual([]);
  destroyed = true;
  check('closing');
  pipe.push('agent\n'); pipe.destroy(new Error('lost launcher'));
  await expect.poll(() => agent).toEqual([true, false, true, false]); // Nobody stays connected.
});
