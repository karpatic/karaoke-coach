// Older protocol-2 Dual Color Sweep moves a whole step on every update.
// A standalone effect sees every write. In a scene only changes to that
// specific node force a step. Preserve other layers' independent timing.
export function createSweepClock() {
  let steps = new Map();

  function remaining(previous, next, now) {
    if (!previous) return 0;
    const faster = Math.max(previous.node.speed, next.speed);
    // One 50 ms render tick is already included in the acknowledged write.
    return Math.max(0, previous.time + 950 - Math.floor(9.5 * faster) - now);
  }

  function changed(previous, node) {
    return !previous || Object.keys(node).some(key => node[key] !== previous.node[key]);
  }

  return {
    applied(pattern, now) {
      const next = new Map();
      if (pattern?.lightMode === 'sweepdual') next.set(0, {node: pattern, time: now});
      for (const node of pattern?.scene?.layers || []) {
        if (node.mode !== 'sweepdual') continue;
        const previous = steps.get(node.id);
        next.set(node.id, changed(previous, node) ? {node, time: now} : previous);
      }
      steps = next;
    },
    pace(pattern, now) {
      if (pattern?.lightMode === 'sweepdual') return {pattern, wait: remaining(steps.get(0), pattern, now)};
      if (!pattern?.scene || !steps.size) return {pattern, wait: 0};
      let wait = 0;
      const layers = pattern.scene.layers.map(node => {
        if (node.mode !== 'sweepdual') return node;
        const previous = steps.get(node.id);
        const delay = remaining(previous, node, now);
        if (!delay || !changed(previous, node)) return node;
        // An authored scene may predate the white mask used by new pairs.
        // Let the head take one step instead of leaking a hidden side or
        // keeping a newly audible side dark for up to a second.
        const invisible = n => n.opacity === 0 || n.gain === 0;
        if (invisible(previous.node) !== invisible(node)) return node;
        wait = wait ? Math.min(wait, delay) : delay;
        return previous.node;
      });
      return {pattern: wait ? {scene: {version: 2, layers}} : pattern, wait};
    }
  };
}
