// Shared animation frame scheduler: runs all live canvas overlays from one requestAnimationFrame
// loop and automatically sleeps whenever the tab is hidden or every registered layer is idle.
export class FrameLoop {
  constructor() {
    this.layers = [];
    this.raf = 0;
    this.last = 0;
    this._tick = t => this.tick(t);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') this.stop();
        else this.wake();
      });
    }
  }
  add(name, layer) {
    if ('on' in layer) {
      let val = layer.on;
      Object.defineProperty(layer, 'on', {
        configurable: true,
        enumerable: true,
        get: () => val,
        set: v => {
          val = !!v;
          if (val) this.wake();
          else if (layer.needsClear) layer.clearIdle();
        },
      });
    }
    this.layers.push({ name, layer });
    this.wake();
    return layer;
  }
  wake() {
    if (this.raf || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
    if (!this.layers.some(e => e.layer.isActive())) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this._tick);
  }
  stop() {
    if (!this.raf) return;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }
  tick(t) {
    this.raf = 0;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const dt = Math.min(0.1, Math.max(0, (t - this.last) / 1000));
    this.last = t;
    let anyActive = false;
    for (const { layer } of this.layers) {
      const active = layer.isActive();
      if (active) {
        anyActive = true;
        layer.frame(t, dt);
      } else if (layer.needsClear) {
        layer.clearIdle();
      }
    }
    if (anyActive) this.raf = requestAnimationFrame(this._tick);
  }
}
