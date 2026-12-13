import {hiddenSide, upperIds} from './blend.mjs';

// Moving a fader can create a new object for the same set of effects.
// Keep their clocks across those edits, never across a new stack.
export function sameEffects(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  if (!a.scene || !b.scene) return a.lightMode === b.lightMode;
  return a.scene.layers.length === b.scene.layers.length && a.scene.layers.every((node, index) => {
    const other = b.scene.layers[index];
    return node.id === other.id && node.mode === other.mode && node.role === other.role &&
      node.parent === other.parent && node.seed === other.seed;
  });
}

function sameRoutes(a, b) {
  return a === b || (a.length === b.length && a.every((route, index) => {
    const other = b[index];
    return route.layer === other.layer && route.field === other.field &&
      route.band === other.band && route.shape === other.shape;
  }));
}

export function sameControls(a, b) {
  return a === b || Object.keys(a).every(key => a[key] === b[key]);
}

function playingSide(pattern, mix, hidden) {
  const layers = pattern.scene.layers;
  const right = upperIds(layers, mix.blend);
  const playingRight = hidden === 'left';
  const level = playingRight ? 'rightLevel' : 'leftLevel';
  const visible = id => right.has(id) === playingRight;
  return {
    layers: layers.filter(node => visible(node.id)),
    routes: mix.routes.filter(r => r.layer ? visible(r.layer) : r.field === level),
    // Pair assembly moves shared routes to the end of the list.
    shared: mix.routes.filter(r => r.field === 'brightness' || r.field === 'blend')
  };
}

export function keepAttacks(before, a, after, b) {
  if (!a || !b) return false;
  if (a.blend?.layer === b.blend?.layer && sameEffects(before, after) &&
      sameRoutes(a.routes, b.routes)) return true;

  // Only inspect group membership on a structural change. Loading the
  // hidden side must not erase an attack waiting for the next scene slot.
  const hidden = hiddenSide(a);
  if (!hidden || hiddenSide(b) !== hidden) return false;
  const prev = playingSide(before, a, hidden), next = playingSide(after, b, hidden);
  return prev.layers.length === next.layers.length &&
    prev.layers.every((node, i) => sameControls(node, next.layers[i])) &&
    sameRoutes(prev.routes, next.routes) && sameRoutes(prev.shared, next.shared);
}
