import type { WebContents } from 'electron';

// Nobody sees the tray, so WhatsApp rests there like a background browser tab,
// unless an agent or work under way needs the page to advance. After a launch
// that starts hidden the page rests from the beginning, and an agent has to wake it.
export class TrayRest {
  private drawing: boolean;
  constructor(private contents: Pick<WebContents, 'isDestroyed' | 'setBackgroundThrottling'>, private needsFrames: () => boolean, private resting: boolean) { this.drawing = !resting; }
  /** Right before hiding: allowed later, Chromium leaves the page half awake. */
  enter() { if (this.needsFrames()) return; this.resting = true; this.draw(false); }
  leave() { this.resting = false; this.draw(true); }
  agent(connected: boolean) { if (this.resting) this.draw(connected || this.needsFrames()); }
  /** A new document starts asleep in the tray. An agent may even connect before the first one exists. */
  loaded() { if (this.drawing && !this.contents.isDestroyed()) this.contents.setBackgroundThrottling(false); }
  private draw(on: boolean) {
    if (on === this.drawing || this.contents.isDestroyed()) return;
    this.drawing = on; this.contents.setBackgroundThrottling(!on);
  }
}
