import { createHash, randomUUID } from 'node:crypto';
import type { Snapshot, State } from '../shared/model';
import type { Store } from './store';

// Modern WhatsApp exposes opaque message IDs, not a conversation identifier.
// Recognize an observed conversation through overlap, never names, text or participants.
// These IDs scope local preferences/style ONLY. They cannot authorize a send.
// Each flush rewrites the whole manifest, so batch new anchors for a while:
// pending ones already count for overlap and close() drains them. A crash
// loses at most this window; recognition survives while a saved message is
// still visible on return.
export const ANCHOR_FLUSH_MS = 30_000;
// Every opened chat gets a scope, but few ever get a setting. Dropping a bare one,
// which nothing saved refers to, loses nothing: its chat starts a new scope next
// time. Keep the most recently used of them, well above the 50 chats Assistant
// keeps work for, so that a dropped scope has none in progress.
export const MAX_BARE_SCOPES = 100;
const MAX_SCOPES = 2000;
export class Conversations {
  private pending = new Map<string, string[]>();
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private store: Store, private onError: () => void = () => {}) {}
  // Droppable scopes, least recently used first. Searching all other saved data for
  // scope IDs, instead of a list of fields, also protects settings added later.
  private bare({ conversations, ...rest }: State) {
    const referenced = new Set(JSON.stringify(rest).match(/local:[0-9a-f-]{36}/g));
    return Object.keys(conversations).filter(id => !referenced.has(id) && !this.pending.has(id));
  }
  // Part of every save made here.
  private trim(state: State) {
    const bare = this.bare(state), total = Object.keys(state.conversations).length;
    for (const id of bare.slice(0, Math.max(0, bare.length - MAX_BARE_SCOPES, total - MAX_SCOPES))) delete state.conversations[id];
  }
  flush() {
    clearTimeout(this.timer); this.timer = undefined;
    if (!this.pending.size) return;
    const pending = new Map(this.pending);
    this.store.update(state => {
      for (const [id, anchors] of pending) {
        const wanted = new Set(anchors);
        state.conversations[id] = [...(state.conversations[id] ?? []).filter(anchor => !wanted.has(anchor)), ...anchors].slice(-200);
      }
      this.trim(state);
    });
    this.pending.clear();
  }
  close() { this.flush(); }
  private queue(id: string, anchors: string[]) {
    this.pending.set(id, anchors);
    if (!this.timer) this.timer = setTimeout(() => {
      try { this.flush(); } catch { this.onError(); }
    }, ANCHOR_FLUSH_MS);
  }
  identify(snapshot: Snapshot): string | null {
    if (!snapshot.conversationOpen) return null;
    if (snapshot.chatId) return snapshot.chatId;
    const anchors = [...new Set(snapshot.messages.map(m => m.id).filter(id => /^[A-Za-z0-9_-]{6,150}$/.test(id)))].map(id => createHash('sha256').update(id).digest('hex'));
    if (!anchors.length) return null;
    const wanted = new Set(anchors);
    const matches = Object.entries({ ...this.store.state.conversations, ...Object.fromEntries(this.pending) }).filter(([, saved]) => saved.some(id => wanted.has(id)));
    // Mixed/transitional DOM snapshots must never merge two private profiles.
    if (matches.length > 1) return null;
    // Bare scopes make room; only chats with something saved can fill the limit.
    if (!matches.length && Object.keys(this.store.state.conversations).length >= MAX_SCOPES && !this.bare(this.store.state).length) return null;
    const id = matches[0]?.[0] ?? `local:${randomUUID()}`;
    const saved = matches[0]?.[1] ?? [];
    // Key order is order of use. Store compares by value, so moving a key is not a
    // change to save by itself; the new order goes out with the next save.
    const { conversations } = this.store.state, known = conversations[id];
    if (known) { delete conversations[id]; conversations[id] = known; }
    if (anchors.some(anchor => !saved.includes(anchor))) {
      const next = [...saved.filter(anchor => !wanted.has(anchor)), ...anchors].slice(-200);
      // First recognition is durable before assigning an ID. Further anchors
      // are noncritical observations; keep them available for overlap now and
      // save bursts together. Explicit preferences/profile saves stay synchronous.
      if (!matches.length) this.store.update(state => { state.conversations[id] = next; this.trim(state); });
      else this.queue(id, next);
    }
    return id;
  }
}
