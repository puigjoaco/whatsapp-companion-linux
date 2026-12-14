// Runs in a separate Chromium world. Observe timing and dimensions only.
function measure() {
  return new Promise(resolve => {
    const start = performance.now(), initial = document.timeline.currentTime;
    const animations = new Map();
    for (const animation of document.getAnimations()) {
      if (animation.timeline === document.timeline && animation.playState === 'running'
          && animation.playbackRate !== 0 && Number.isFinite(animation.currentTime)) {
        animations.set(animation, animation.currentTime);
      }
    }
    let frames = 0, last, pending;
    function tick() {
      ++frames;
      last = performance.now();
      pending = requestAnimationFrame(tick);
    }
    pending = requestAnimationFrame(tick);
    setTimeout(() => {
      cancelAnimationFrame(pending);
      const end = performance.now(), current = document.timeline.currentTime;
      // Match by identity. A replacement at the same index is a different animation.
      let compared = 0, changed = 0;
      for (const animation of document.getAnimations()) {
        if (!animations.has(animation) || !Number.isFinite(animation.currentTime)) continue;
        ++compared;
        if (animation.currentTime !== animations.get(animation)) ++changed;
      }
      resolve({
        width: innerWidth, height: innerHeight, frames, compared, changed,
        elapsedMs: Math.round(end - start),
        lastFrameAgeMs: frames ? Math.round(end - last) : null,
        timelineMs: initial == null || current == null ? null : Math.round(current - initial)
      });
    }, 5000);
  });
}

// The caller owns an existing page CDP session. Never connect or retry here.
export async function sampleRendering(cdp) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('Rendering sample timed out')), 8000);
  });
  const send = (method, params) => Promise.race([cdp.send(method, params), deadline]);
  try {
    const { frameTree } = await send('Page.getFrameTree');
    const { executionContextId } = await send('Page.createIsolatedWorld', {
      frameId: frameTree.frame.id, worldName: 'companion-rendering-sample'
    });
    if (!Number.isSafeInteger(executionContextId) || executionContextId <= 0) throw Error('Missing isolated world');
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      contextId: executionContextId, expression: `(${measure})()`, awaitPromise: true, returnByValue: true
    });
    if (exceptionDetails || !result?.value) throw Error('Rendering sample unavailable');
    return result.value;
  } finally { clearTimeout(timer); }
}
