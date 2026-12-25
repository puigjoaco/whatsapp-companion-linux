import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { Store } from '../src/main/store';
import { ANCHOR_FLUSH_MS, Conversations, MAX_BARE_SCOPES } from '../src/main/conversations';
import { emptySnapshot, actionSchema, defaultAuto, initialState, snapshotSchema, type Snapshot, type State } from '../src/shared/model';
import { resolveSettings, setPreferences, resetPreferences } from '../src/core/settings';
import { buildPrompt } from '../src/main/providers';
import { Assistant } from '../src/main/assistant';
import type { Vault } from '../src/main/vault';
const dirs: string[] = [];
const registries: Conversations[] = [];
afterEach(() => { registries.splice(0).forEach(registry => registry.close()); dirs.forEach(dir => rmSync(dir, { recursive: true, force: true })); dirs.length = 0; });
const setup = () => { const dir = mkdtempSync(join(tmpdir(), 'companion-conversations-')); dirs.push(dir); const store = new Store(dir); const registry = new Conversations(store); registries.push(registry); return { dir, store, registry }; };
const snapshot = (ids: string[], name = 'Same display name'): Snapshot => ({ ...emptySnapshot, kind: 'unknown', conversationOpen: true, ready: true, name, messages: ids.map(id => ({ id, text: 'PRIVATE MESSAGE CONTENT', outgoing: true })) });
// Synthetic chats: scope n is recognized by message n.
const scope = (n: number) => `local:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const message = (n: number) => `CHAT${String(n).padStart(6, '0')}`;
const fill = (state: State, from: number, to: number) => { for (let n = from; n < to; n++) state.conversations[scope(n)] = [createHash('sha256').update(message(n)).digest('hex')]; };
const scopes = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => scope(from + i));
test('recognition persists across restart and rename, without names or message content', () => {
  const { store, registry, dir } = setup();
  const id = registry.identify(snapshot(['OPAQUE111', 'OPAQUE222']))!;
  store.update(s => setPreferences(s, id, { tone: 'professional' }));
  const reopened = new Store(dir), next = new Conversations(reopened); registries.push(next);
  expect(next.identify(snapshot(['OPAQUE222', 'OPAQUE333'], 'Renamed'))).toBe(id);
  expect(resolveSettings(reopened.state, 'unknown', id).values.tone).toBe('professional');
  const data = readFileSync(join(dir, 'companion.json'), 'utf8');
  expect(data).not.toContain('Same display name'); expect(data).not.toContain('PRIVATE MESSAGE'); expect(data).not.toContain('OPAQUE222');
});
test('duplicate names and disjoint history cannot adopt another chat’s instructions or style', () => {
  const { store, registry } = setup();
  const a = registry.identify(snapshot(['CHAT_A_001']))!, b = registry.identify(snapshot(['CHAT_B_001']))!;
  expect(a).not.toBe(b);
  store.update(s => { setPreferences(s, a, { instructions: 'Private work context', style: 'conversation' }); s.profiles[a] = { description: 'Private writing traits', samples: 5, source: 'edited', updatedAt: 1 }; });
  const prefs = resolveSettings(store.state, 'unknown', b).values;
  const prompt = buildPrompt(store.state, { ...prefs, style: 'conversation' }, { ...snapshot(['CHAT_B_001']), settingsId: b });
  expect(prefs.instructions).toBe(''); expect(prompt.system).not.toContain('Private work'); expect(prompt.system).not.toContain('Private writing');
  expect(registry.identify(snapshot(['CHAT_A_001']))).toBe(a);
  const disjoint = registry.identify(snapshot(['NEW_NO_OVERLAP']))!;
  expect(disjoint).not.toBe(a); expect(resolveSettings(store.state, 'unknown', disjoint).values.instructions).toBe('');
});
test('mixed anchors fail closed without merging or updating existing identities', () => {
  const { registry, store } = setup(); registry.identify(snapshot(['CHAT_A_001'])); registry.identify(snapshot(['CHAT_B_001']));
  const before = structuredClone(store.state.conversations);
  expect(registry.identify(snapshot(['CHAT_A_001', 'CHAT_B_001', 'UNRELATED']))).toBeNull();
  expect(store.state.conversations).toEqual(before);
  expect(registry.identify({ ...snapshot(['CHAT_A_001']), conversationOpen: false })).toBeNull();
});
test('visible conversations retain recognition without a ready composer, but hidden history cannot identify them', () => {
  const { registry } = setup();
  const visible = snapshot(['CHAT_A_001']);
  const id = registry.identify(visible);
  expect(registry.identify({ ...visible, ready: false })).toBe(id);
  expect(registry.identify({ ...visible, conversationOpen: false, ready: false })).toBeNull();
});
test('only new anchors write to disk, anchors are bounded, and capacity does not evict private settings', () => {
  const { registry, store } = setup();
  const first = registry.identify(snapshot(['FIRST001']))!;
  const update = vi.spyOn(store, 'update');
  registry.identify(snapshot(['FIRST001'])); expect(update).not.toHaveBeenCalled();
  let previous = 'FIRST001';
  for (let i = 0; i < 220; i++) { const next = `NEXT${String(i).padStart(6, '0')}`; expect(registry.identify(snapshot([previous, next]))).toBe(first); previous = next; }
  registry.flush();
  expect(store.state.conversations[first]).toHaveLength(200);
  // Chats without settings make room, so only saved settings can reach the limit.
  fill(store.state, 1, 2000);
  for (const id of Object.keys(store.state.conversations)) store.state.chats[id] = { tone: 'direct' };
  expect(registry.identify(snapshot(['UNSEEN001']))).toBeNull(); expect(update).toHaveBeenCalledTimes(1);
  expect(Object.keys(store.state.conversations)).toHaveLength(2000);
  // Clearing one chat's settings frees its place.
  delete store.state.chats[scope(1)];
  expect(registry.identify(snapshot(['UNSEEN001']))).toMatch(/^local:/);
  expect(Object.keys(store.state.conversations)).toHaveLength(2000); expect(store.state.conversations[scope(1)]).toBeUndefined();
  expect(registry.identify(snapshot([previous]))).toBe(first);
});
test('local identity scopes preferences/style, cannot be supplied by remote or authorize auto sending', () => {
  const { store, registry } = setup(), snap = snapshot(['CHAT_A_001']);
  const id = registry.identify(snap)!;
  expect(snapshotSchema.safeParse({ ...snap, settingsId: id }).success).toBe(false);
  expect(actionSchema.safeParse({ type: 'autoPermission', chatId: id, permission: 'enable' }).success).toBe(false);
  store.update(s => { s.global.aiFeatures = true; setPreferences(s, id, { style: 'conversation', learnFromSent: true, tone: 'friendly' }); });
  const assistant = new Assistant(store, {} as Vault, { send() {}, focus() {} }, () => {}, true);
  assistant.receive({ ...snapshot(['CHAT_A_001', 'CHAT_A_002', 'CHAT_A_003', 'CHAT_A_004', 'CHAT_A_005']), settingsId: id });
  expect(store.state.profiles[id]?.samples).toBe(5);
  expect(store.state.auto).toEqual({});
  store.update(s => resetPreferences(s, id));
  expect(resolveSettings(store.state, 'unknown', id).values.tone).toBe('natural');
});


test('anchor observations coalesce, remain usable for overlap before flush and drain on close', async () => {
  vi.useFakeTimers();
  try {
    const { registry, store, dir } = setup(), first = registry.identify(snapshot(['FIRST001']))!;
    const update = vi.spyOn(store, 'update');
    expect(registry.identify(snapshot(['FIRST001', 'SECOND001']))).toBe(first);
    expect(registry.identify(snapshot(['SECOND001', 'THIRD001']))).toBe(first);
    expect(update).not.toHaveBeenCalled(); await vi.advanceTimersByTimeAsync(ANCHOR_FLUSH_MS);
    expect(update).toHaveBeenCalledTimes(1); expect(store.state.conversations[first]).toHaveLength(3);
    registry.identify(snapshot(['THIRD001', 'FOURTH001'])); registry.close();
    expect(update).toHaveBeenCalledTimes(2); expect(new Store(dir).state.conversations[first]).toHaveLength(4);
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});

test('messages arriving a second apart share one manifest write per flush window', async () => {
  vi.useFakeTimers();
  try {
    const { registry, store } = setup(), first = registry.identify(snapshot(['MSG000']))!;
    const update = vi.spyOn(store, 'update');
    for (let i = 1; i <= 20; i++) {
      expect(registry.identify(snapshot([`MSG${String(i - 1).padStart(3, '0')}`, `MSG${String(i).padStart(3, '0')}`]))).toBe(first);
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(update).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(ANCHOR_FLUSH_MS);
    expect(update).toHaveBeenCalledTimes(1); expect(store.state.conversations[first]).toHaveLength(21);
  } finally { vi.useRealTimers(); }
});

test('failed observation saves retain anchors for retry without merging identities', () => {
  const { registry, store } = setup(), first = registry.identify(snapshot(['FIRST001']))!;
  registry.identify(snapshot(['FIRST001', 'SECOND001']));
  const update = vi.spyOn(store, 'update').mockImplementationOnce(() => { throw new Error('disk full'); });
  expect(() => registry.flush()).toThrow('disk full');
  expect(registry.identify(snapshot(['SECOND001']))).toBe(first);
  update.mockRestore(); registry.flush(); expect(store.state.conversations[first]).toHaveLength(2);
});

test('thousands of chats without settings shrink in one save and never block a new chat', () => {
  const { registry, store, dir } = setup();
  store.update(state => { fill(state, 0, 3000); state.links.skipChats = [scope(0), scope(1500)]; });
  const update = vi.spyOn(store, 'update'), id = registry.identify(snapshot(['UNSEEN001']));
  expect(id).toMatch(/^local:/); expect(update).toHaveBeenCalledTimes(1);
  const saved = new Store(dir).state;
  expect(Object.keys(saved.conversations)).toEqual([scope(0), scope(1500), ...scopes(3001 - MAX_BARE_SCOPES, 3000), id]);
  expect(saved.links.skipChats).toEqual([scope(0), scope(1500)]);
  expect(registry.identify(snapshot([message(1500)]))).toBe(scope(1500));
  // A forgotten chat had nothing saved; it is simply recognized as new.
  expect(registry.identify(snapshot([message(1499)]))).toMatch(/^local:(?!00000000)/);
});

test('any saved reference keeps a scope, including fields added later', () => {
  const state = initialState(), store = { state, update: (change: (state: State) => void) => change(state) } as unknown as Store;
  fill(state, 0, 2 * MAX_BARE_SCOPES);
  state.chats[scope(0)] = {}; state.auto[scope(2)] = defaultAuto; state.ledger[scope(3)] = []; state.links.skipChats = [scope(4)];
  state.profiles[scope(1)] = { description: '', samples: 5, updatedAt: 1, source: 'edited' };
  Object.assign(state, { later: { [scope(5)]: true, nested: [{ chat: scope(6) }] } });
  const id = new Conversations(store).identify(snapshot(['UNSEEN001']));
  expect(Object.keys(state.conversations)).toEqual([...scopes(0, 7), ...scopes(MAX_BARE_SCOPES + 1, 2 * MAX_BARE_SCOPES), id]);
});

test('the most recently used chats are kept, not the last created, and restarts remember the order', () => {
  const { registry, store, dir } = setup();
  store.update(state => fill(state, 0, MAX_BARE_SCOPES));
  const update = vi.spyOn(store, 'update');
  expect(registry.identify(snapshot([message(0)]))).toBe(scope(0)); expect(update).not.toHaveBeenCalled();
  const id = registry.identify(snapshot(['UNSEEN001']))!;
  const reopened = new Store(dir), next = new Conversations(reopened); registries.push(next);
  expect(Object.keys(reopened.state.conversations)).toEqual([...scopes(2, MAX_BARE_SCOPES), scope(0), id]);
  const newest = next.identify(snapshot(['UNSEEN002']));
  expect(Object.keys(reopened.state.conversations)).toEqual([...scopes(3, MAX_BARE_SCOPES), scope(0), id, newest]);
});

test('chats with unsaved anchors are kept, batched saves also shrink, and a failed save forgets nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'companion-conversations-')); dirs.push(dir);
  let fail = false;
  const store = new Store(dir, step => { if (fail && step === 'manifest:sync') throw new Error('disk full'); }), registry = new Conversations(store); registries.push(registry);
  store.update(state => fill(state, 0, 1)); registry.identify(snapshot([message(0), 'UNSAVED001']));
  store.update(state => fill(state, 1, 2 * MAX_BARE_SCOPES));
  const before = Object.keys(store.state.conversations); fail = true;
  expect(() => registry.identify(snapshot(['UNSEEN001']))).toThrow('disk full'); expect(() => registry.flush()).toThrow('disk full');
  expect(Object.keys(store.state.conversations)).toEqual(before);
  fail = false; registry.flush();
  expect(Object.keys(store.state.conversations)).toHaveLength(MAX_BARE_SCOPES + 1); expect(store.state.conversations[scope(0)]).toHaveLength(2);
});
