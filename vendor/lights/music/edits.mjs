// One instance per Bluetooth connection, only on receivers advertising edits:1.
// Both hosts keep full logical commands for preview, retries and restoration.
// Only an applied receipt advances this copy of the receiver's scene.
export function createSceneEdits() {
  let previous, definition;
  function applied(command, wire) {
    if (command.scene) {
      previous = command;
      definition = wire.edits?.[0] ?? command.id;
    } else if (command.lightMode || command.ledCount != null || command.maxCurrent != null || command.colorOrder) {
      previous = null;
    } else if (previous && command.brightness != null) {
      previous = {...previous, brightness: command.brightness};
    }
  }

  function encode(command) {
    const {scene, live, id, brightness} = command;
    if (!previous || !definition || !id || id === definition || live !== 1 ||
        scene?.[0] !== 2 || previous.scene[0] !== 2 ||
        scene[1].length !== previous.scene[1].length ||
        ['ledCount', 'maxCurrent', 'colorOrder'].some(key => previous[key] !== command[key]) ||
        command.transition[0] !== previous.transition[0] || command.transition[1] !== previous.transition[1]) {
      return command;
    }
    const edits = [definition];
    for (const [index, node] of scene[1].entries()) {
      const old = previous.scene[1][index];
      if (node === old) continue;
      // Schema 2 packs fixed-width hex. Keep identity, role, effect, parent,
      // blend, direction, count and seed fixed, including the layer order.
      if (node.slice(0,7) !== old.slice(0,7) || node[27] !== old[27] ||
          node.slice(32,35) !== old.slice(32,35) || node.slice(37) !== old.slice(37)) return command;
      const read = (start, width = 2) => parseInt(node.slice(start, start + width), 16);
      const row = [read(0), read(25), read(35), read(28), read(30)];
      if (node.slice(7,25) !== old.slice(7,25)) row.push(read(7,6), read(13,6), read(19,6));
      edits.push(row);
    }
    if (edits.length === 1) return command;
    const wire = {id, live, edits};
    if (brightness !== previous.brightness) wire.brightness = brightness;
    return wire;
  }
  return {encode, applied};
}
