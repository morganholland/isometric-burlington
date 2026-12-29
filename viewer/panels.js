// Exclusive panel/dialog coordinator: guarantees floating cards never collide (such as Help ?
// overlapping Places ★) and handles Escape dismissal in predictable top-most order.
export class PanelManager {
  constructor() {
    this.panels = new Map();
    this.order = [];
  }
  // Register a panel with { isOpen, close, exclusive?: boolean }.
  // Escape checks panels in registration order (first registered = highest priority).
  register(name, spec) {
    this.panels.set(name, { exclusive: true, ...spec });
    this.order.push(name);
  }
  isOpen(name) {
    return !!this.panels.get(name)?.isOpen();
  }
  anyOpen(names = this.order) {
    return names.some(n => this.isOpen(n));
  }
  close(name, restoreFocus = false) {
    const p = this.panels.get(name);
    if (p && p.isOpen()) p.close(restoreFocus);
  }
  closeOthers(keep) {
    const keepSet = new Set(Array.isArray(keep) ? keep : [keep]);
    for (const [name, p] of this.panels) {
      if (!keepSet.has(name) && p.exclusive && p.isOpen()) p.close(false);
    }
  }
  handleEscape() {
    for (const name of this.order) {
      const p = this.panels.get(name);
      if (p && p.isOpen()) {
        p.close(true);
        return name;
      }
    }
    return null;
  }
}
