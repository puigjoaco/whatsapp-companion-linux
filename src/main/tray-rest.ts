import type { WebContents } from 'electron';

// Nobody sees the tray, so WhatsApp rests there like a background browser tab,
// unless an agent or work under way needs the page to advance. A launch that
// starts hidden never enters here: its page is hidden already.
export class TrayRest {
  private resting = false;
  private drawing = true;
  constructor(private contents: Pick<WebContents, 'isDestroyed' | 'setBackgroundThrottling'>, private needsFrames: () => boolean) {}
  /** Right before hiding: allowed later, Chromium leaves the page half awake. */
  enter() { if (this.needsFrames()) return; this.resting = true; this.draw(false); }
  leave() { this.resting = false; this.draw(true); }
  agent(connected: boolean) { if (this.resting) this.draw(connected || this.needsFrames()); }
  private draw(on: boolean) {
    if (on === this.drawing || this.contents.isDestroyed()) return;
    this.drawing = on; this.contents.setBackgroundThrottling(!on);
  }
}
