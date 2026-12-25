import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ created: [] as any[], images: [] as any[], failMenu: false }));
vi.mock('electron', () => ({
  nativeImage: {
    createEmpty: () => {
      const image = { addRepresentation: vi.fn() }; mocks.images.push(image); return image;
    },
    createFromPath: (path: string) => ({
      isEmpty: () => false, toPNG: () => Buffer.from(path),
      toBitmap: () => Buffer.alloc((path.endsWith('44.png') ? 44 : 22) ** 2 * 4)
    }),
    createFromBitmap: (bitmap: Buffer) => ({ toPNG: () => bitmap })
  },
  Menu: { buildFromTemplate: (template: unknown) => { if (mocks.failMenu) throw new Error('menu failed'); return template; } },
  Tray: class {
    setImage = vi.fn(); setToolTip = vi.fn(); on = vi.fn(); setContextMenu = vi.fn();
    destroyed = false; isDestroyed = () => this.destroyed;
    destroy = vi.fn(() => { this.destroyed = true; });
    constructor(public image: unknown) { mocks.created.push(this); }
  }
}));

import { createCompanionTray } from '../src/main/tray';

beforeEach(() => { mocks.created.length = mocks.images.length = 0; mocks.failMenu = false; });
afterEach(() => { vi.restoreAllMocks(); });
const setup = () => createCompanionTray('/assets', {
  open: vi.fn(), activate: vi.fn(), notifications: () => false, startAtLogin: () => false,
  toggleNotifications: vi.fn(), toggleStartAtLogin: vi.fn(), quit: vi.fn()
});

test('starts with the unchanged 1x/2x icons and only updates when the displayed value changes', () => {
  const companion = setup(), tray = mocks.created[0];
  expect(mocks.images[0].addRepresentation.mock.calls).toEqual([
    [{ scaleFactor: 1, buffer: Buffer.from('/assets/tray-22.png') }],
    [{ scaleFactor: 2, buffer: Buffer.from('/assets/tray-44.png') }]
  ]);
  companion.setUnreadCount(0); expect(tray.setImage).not.toHaveBeenCalled();
  companion.setUnreadCount(1); expect(tray.setImage).toHaveBeenCalledOnce();
  companion.setUnreadCount(1); expect(tray.setImage).toHaveBeenCalledOnce();
  companion.setUnreadCount(3); expect(tray.setImage).toHaveBeenCalledTimes(2);
  companion.setUnreadCount(10); expect(tray.setImage).toHaveBeenCalledTimes(3);
  companion.setUnreadCount(12); companion.setUnreadCount(999);
  expect(tray.setImage).toHaveBeenCalledTimes(3);
  expect(mocks.images).toHaveLength(4);
  for (const image of mocks.images) expect(image.addRepresentation.mock.calls.map(([options]: any[]) => options.scaleFactor)).toEqual([1, 2]);
});

test('restores the exact original image at zero and can add the badge again', () => {
  const companion = setup(), tray = mocks.created[0];
  companion.setUnreadCount(9); companion.setUnreadCount(0);
  expect(tray.setImage).toHaveBeenLastCalledWith(tray.image);
  companion.setUnreadCount(0); expect(tray.setImage).toHaveBeenCalledTimes(2);
  companion.setUnreadCount(9); expect(tray.setImage).toHaveBeenCalledTimes(3);
  companion.setUnreadCount(NaN); expect(tray.setImage).toHaveBeenLastCalledWith(tray.image);
});

test('ignores updates after tray destruction', () => {
  const companion = setup(), tray = mocks.created[0];
  tray.destroy(); companion.setUnreadCount(1);
  expect(tray.setImage).not.toHaveBeenCalled();
});

test('destroys the tray if menu setup fails', () => {
  mocks.failMenu = true;
  expect(setup).toThrow('menu failed');
  expect(mocks.created[0].destroy).toHaveBeenCalledOnce();
});

test('the Plasma hover menu action only shows, while a normal tray click still activates', () => {
  const open = vi.fn(), activate = vi.fn();
  const companion = createCompanionTray('/assets', {
    open, activate, notifications: () => true, startAtLogin: () => false,
    toggleNotifications: vi.fn(), toggleStartAtLogin: vi.fn(), quit: vi.fn()
  });
  const tray = mocks.created[0];
  const menu = tray.setContextMenu.mock.lastCall[0];
  const show = menu.find((item: any) => item.label === 'Open WhatsApp Companion');
  show.click(); show.click();
  expect(open).toHaveBeenCalledTimes(2);
  expect(activate).not.toHaveBeenCalled();
  tray.on.mock.calls.find(([event]: any[]) => event === 'click')[1]();
  expect(activate).toHaveBeenCalledOnce();
  companion.refresh();
  tray.setContextMenu.mock.lastCall[0][0].click();
  expect(open).toHaveBeenCalledTimes(3);
});

test('a hidden drag reveal arm keeps overlapping activations show-only until expiry, including after menu refresh', () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  const open = vi.fn(), activate = vi.fn();
  const companion = createCompanionTray('/assets', {
    open, activate, notifications: () => false, startAtLogin: () => false,
    toggleNotifications: vi.fn(), toggleStartAtLogin: vi.fn(), quit: vi.fn()
  });
  const tray = mocks.created[0];
  const arm = tray.setContextMenu.mock.lastCall[0].find((item: any) => item.id === 'companion-prepare-drag-reveal');
  expect(arm.visible).toBe(false);
  const click = tray.on.mock.calls.find(([event]: any[]) => event === 'click')[1];
  arm.click(); companion.refresh(); click();
  expect(open).toHaveBeenCalledOnce(); expect(activate).not.toHaveBeenCalled();
  clock.mockReturnValue(3099); click();
  expect(open).toHaveBeenCalledTimes(2); expect(activate).not.toHaveBeenCalled();
  clock.mockReturnValue(3100); click();
  expect(open).toHaveBeenCalledTimes(2); expect(activate).toHaveBeenCalledOnce();
  arm.click(); click(); expect(open).toHaveBeenCalledTimes(3);
});

test('an unconsumed arm expires after three seconds and Open remains show-only', () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  const open = vi.fn(), activate = vi.fn();
  createCompanionTray('/assets', {
    open, activate, notifications: () => false, startAtLogin: () => false,
    toggleNotifications: vi.fn(), toggleStartAtLogin: vi.fn(), quit: vi.fn()
  });
  const tray = mocks.created[0], menu = tray.setContextMenu.mock.lastCall[0];
  const click = tray.on.mock.calls.find(([event]: any[]) => event === 'click')[1];
  menu.find((item: any) => item.id === 'companion-prepare-drag-reveal').click();
  clock.mockReturnValue(3100); click();
  expect(open).not.toHaveBeenCalled(); expect(activate).toHaveBeenCalledOnce();
  menu[0].click(); menu[0].click();
  expect(open).toHaveBeenCalledTimes(2); expect(activate).toHaveBeenCalledOnce();
});

test('Plasma widget menu actions reach the app items after Plasma adds accelerator markers', () => {
  const callbacks = { open: vi.fn(), toggleNotifications: vi.fn(), toggleStartAtLogin: vi.fn(), quit: vi.fn() };
  createCompanionTray('/assets', { ...callbacks, activate: vi.fn(), notifications: () => false, startAtLogin: () => false });
  const menu = mocks.created[0].setContextMenu.mock.lastCall[0];
  const qml = readFileSync(new URL('../linux/plasma-tray/package/contents/ui/main.qml', import.meta.url), 'utf8');
  const actions = [...qml.matchAll(/PlasmaCore\.Action \{ text: "([^"]+)";[^\n]*onTriggered: ([^\n]+?) \}/g)];
  expect(actions.map(([, label]) => label)).toEqual(['Open WhatsApp Companion', 'Notifications', 'Start at login', 'Quit']);
  for (const [, label, handler] of actions) {
    if (handler === 'sni.show()') continue;
    // KAcceleratorManager rewrites the visible text, for example to "&Quit".
    const argument = /^root\.trigger\(text\)$/.test(handler) ? '&' + label : /^root\.trigger\("([^"]+)"\)$/.exec(handler)?.[1];
    menu.find((item: any) => item.label === argument)?.click();
  }
  expect(callbacks.open).not.toHaveBeenCalled();
  for (const callback of [callbacks.toggleNotifications, callbacks.toggleStartAtLogin, callbacks.quit]) expect(callback).toHaveBeenCalledOnce();
});

test('WhatsApp rests in the tray, draws for a connected agent or work under way, and agents change nothing elsewhere', async () => {
  const { TrayRest } = await import('../src/main/tray-rest');
  let busy = false;
  const calls: boolean[] = [], rest = new TrayRest({ isDestroyed: () => false, setBackgroundThrottling: allowed => { calls.push(allowed); } }, () => busy, false);
  const expectCalls = (...added: boolean[]) => expect(calls.splice(0)).toEqual(added);
  rest.agent(true); rest.agent(false); expectCalls(); // Shown.
  rest.enter(); rest.enter(); expectCalls(true); // Repeating it would wake the page.
  rest.agent(true); rest.agent(true); rest.agent(false); expectCalls(false, true);
  rest.agent(true); busy = true; rest.agent(false); expectCalls(false); // The agent left its sticker send running.
  busy = false; rest.agent(true); rest.agent(false); expectCalls(true);
  rest.agent(true); rest.leave(); rest.agent(false); expectCalls(false);
  busy = true; rest.enter(); rest.agent(true); rest.agent(false); expectCalls();
});

test('after a launch that starts hidden, an agent wakes WhatsApp and showing the window does too', async () => {
  const { TrayRest } = await import('../src/main/tray-rest');
  const calls: boolean[] = [], start = () => new TrayRest({ isDestroyed: () => false, setBackgroundThrottling: allowed => { calls.push(allowed); } }, () => false, true);
  const rest = start(); expect(calls).toEqual([]);
  rest.agent(true); rest.agent(false); expect(calls.splice(0)).toEqual([false, true]);
  rest.leave(); rest.agent(true); rest.agent(false); expect(calls.splice(0)).toEqual([false]);
  start().leave(); expect(calls.splice(0)).toEqual([false]);
  // cdp-start can start the app itself: the agent connects before there is a page to wake.
  const early = start(); early.loaded(); expect(calls).toEqual([]);
  early.agent(true); early.loaded(); early.loaded(); expect(calls.splice(0)).toEqual([false, false, false]);
  early.agent(false); early.loaded(); expect(calls).toEqual([true]);
});
