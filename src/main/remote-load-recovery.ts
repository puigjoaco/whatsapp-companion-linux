import { loginExecutable } from './autostart';
import type { StartupDetails, StartupEvent } from './startup-diagnostics';

export const STALL_RELAUNCH_MARKER = '--relaunched-after-stall';
export const remoteLoadThresholds = { stalledMs: 45_000, repeatStalledMs: 60_000, retryMs: [2000, 5000, 15_000, 30_000, 60_000], silentMs: 60_000 };
// This many silent checks in a row mean that the page is stuck.
export const SILENT_CHECKS = 5;
// Only this long without another renderer crash restarts crash backoff.
export const CRASH_STABLE_MS = 10 * 60_000;
export class CrashBackoff {
  private crashes = 0;
  private last = -Infinity;
  constructor(private retryMs = remoteLoadThresholds.retryMs) {}
  next() {
    const now = performance.now();
    this.crashes = now - this.last >= CRASH_STABLE_MS ? 1 : Math.min(this.crashes + 1, this.retryMs.length);
    this.last = now;
    return this.retryMs[this.crashes - 1];
  }
}
type Options = {
  load: () => void; stop: () => void; closing: () => boolean; visible: () => boolean;
  kill: () => void; held: () => boolean;
  relaunch: (options: { execPath: string; args: string[] }) => void;
  execPath: string; args: string[]; env: NodeJS.ProcessEnv;
  record: (event: StartupEvent, details: StartupDetails) => void;
};
export class RemoteLoadRecovery {
  private retryTimer?: ReturnType<typeof setTimeout>;
  private stallTimer?: ReturnType<typeof setTimeout>;
  private silentTimer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private failed = false;
  private failures = 0;
  private stalls = 0;
  private attempt = 0;
  private crashBackoff: CrashBackoff;
  constructor(private options: Options, private thresholds = remoteLoadThresholds) { this.crashBackoff = new CrashBackoff(thresholds.retryMs); }
  navigate(mainFrame: boolean, sameDocument: boolean) {
    if (!mainFrame || this.inactive()) return;
    this.clearRetry();
    if (sameDocument) return;
    this.clearStall(); this.failed = false;
    const marked = this.options.args.includes(STALL_RELAUNCH_MARKER);
    this.stallTimer = setTimeout(() => this.stalled(), marked && this.stalls > 0 ? this.thresholds.repeatStalledMs : this.thresholds.stalledMs);
  }
  commit(httpResponseCode: number) {
    this.clearStall(); clearTimeout(this.silentTimer);
    if (this.failed || this.inactive()) return;
    // An HTTP error answer commits and reaches dom-ready like a page, but WhatsApp is not in it.
    if (httpResponseCode >= 400) this.retry({ status: Math.min(httpResponseCode, 599) });
    else if (httpResponseCode >= 200) this.success();
  }
  domReady() { this.clearStall(); if (!this.failed) this.success(); }
  fail(code: number, mainFrame: boolean, provisional = false) {
    if (!mainFrame || this.inactive()) return;
    this.clearStall();
    if (code === -3) return;
    clearTimeout(this.silentTimer); // An error page replaces the document, without a commit() here.
    this.failed = true;
    if (!provisional) this.retry({ code: Number.isFinite(code) ? Math.max(-1000, Math.min(0, Math.trunc(code))) : 0 });
  }
  private retry(details: StartupDetails) {
    this.failed = true;
    this.failures = Math.min(this.failures + 1, this.thresholds.retryMs.length);
    this.attempt = Math.min(this.attempt + 1, Number.MAX_SAFE_INTEGER);
    this.options.record('load-failed', { ...details, attempt: this.attempt });
    this.schedule(this.thresholds.retryMs[this.failures - 1]);
  }
  private schedule(delay: number) {
    this.clearRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if (!this.inactive()) this.reload();
    }, delay);
  }
  // A dead renderer sends no navigation or heartbeat, so nothing else reloads it.
  // Successful loads do not reset this backoff: a page that dies while loading
  // must not reload every 2 s.
  crashed() {
    if (this.inactive()) return;
    this.clearStall(); clearTimeout(this.silentTimer);
    this.attempt = Math.min(this.attempt + 1, Number.MAX_SAFE_INTEGER);
    this.schedule(this.crashBackoff.next());
  }
  // The page reports every few seconds. One that is stuck in its own code goes
  // silent for good, and a reload would wait for the same process: only ending
  // that process brings WhatsApp back, through crashed(). So a new navigation
  // does not stop the checks until its document commits. Separate checks keep a
  // computer that was suspended from looking like a stuck page.
  reported(silent = 0) {
    clearTimeout(this.silentTimer);
    if (this.inactive()) return;
    this.silentTimer = setTimeout(() => {
      if (this.inactive()) return;
      if (this.options.held()) this.reported();
      else if (silent + 1 < SILENT_CHECKS) this.reported(silent + 1);
      else { this.options.record('page-stuck', {}); this.options.kill(); }
    }, this.thresholds.silentMs);
  }
  close() { this.stopped = true; this.clearRetry(); this.clearStall(); clearTimeout(this.silentTimer); }
  private inactive() { return this.stopped || this.options.closing(); }
  private clearRetry() { clearTimeout(this.retryTimer); this.retryTimer = undefined; }
  private clearStall() { clearTimeout(this.stallTimer); this.stallTimer = undefined; }
  private success() { this.failed = false; this.failures = this.stalls = this.attempt = 0; this.clearRetry(); }
  private reload() { this.options.record('load-retry', { attempt: this.attempt }); this.options.load(); }
  private stalled() {
    this.stallTimer = undefined;
    if (this.inactive()) return;
    this.stalls = Math.min(this.stalls + 1, Number.MAX_SAFE_INTEGER);
    this.attempt = Math.min(this.attempt + 1, Number.MAX_SAFE_INTEGER);
    this.options.record('navigation-stalled', { attempt: this.attempt });
    if (this.stalls >= 2 && !this.options.args.includes(STALL_RELAUNCH_MARKER)) {
      this.close(); this.options.record('relaunch', { attempt: this.attempt });
      this.options.relaunch({ execPath: loginExecutable(this.options.env, this.options.execPath),
        args: [...this.options.args.filter(arg => arg !== '--hidden' || !this.options.visible()), STALL_RELAUNCH_MARKER] });
      return;
    }
    this.options.stop();
    if (!this.inactive()) this.reload();
  }
}
