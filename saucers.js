// Small, local renderings. The glass, pilot and navigation lights move
// independently of the textured metal. Bake the expensive surfaces once.
const plates = new Map()
const scale = 4
function smooth(value) {
  const x = Math.min(1, Math.max(0, value))
  return x * x * (3 - 2 * x)
}

function plate(ctx, key, w, h, paint) {
  let image = plates.get(key)
  if (!image) {
    image = document.createElement('canvas')
    image.width = scale * w
    image.height = scale * h
    const g = image.getContext('2d', { willReadFrequently: true })
    g.scale(scale, scale)
    g.translate(w / 2, h / 2)
    paint(g)
    plates.set(key, image)
  }
  ctx.drawImage(image, -w / 2, -h / 2, w, h)
}

function paint(ctx, path, fill) {
  ctx.fillStyle = fill
  ctx.fill(new Path2D(path))
}

function oval(ctx, x, y, rx, ry, fill) {
  ctx.beginPath()
  ctx.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI)
  ctx.fillStyle = fill
  ctx.fill()
}

function ramp(ctx, x1, y1, x2, y2, ...colors) {
  const gradient = ctx.createLinearGradient(x1, y1, x2, y2)
  colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color))
  return gradient
}

function glow(ctx, x, y, rx, ry, color) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(rx, ry)
  const light = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  light.addColorStop(0, color)
  light.addColorStop(.32, color + '69')
  light.addColorStop(1, color + '00')
  ctx.globalCompositeOperation = 'lighter'
  ctx.fillStyle = light
  ctx.fillRect(-1, -1, 2, 2)
  ctx.restore()
}

// Concentric machining marks and mottled oxidation on the plating.
function brush(ctx) {
  const { width, height } = ctx.canvas
  const pixels = ctx.getImageData(0, 0, width, height)
  const d = pixels.data
  let seed = 37
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue
    const x = (i / 4) % width - width / 2
    const y = Math.floor(i / 4 / width) + .00044 * x * x
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const wear = 1 + .25 * (seed / 4294967296 - .5) + .05 * Math.sin(2.66 * y) + .035 * Math.cos(.29 * x + .2 * Math.sin(y))
    for (let k = i; k < i + 3; k++) d[k] *= wear
  }
  ctx.putImageData(pixels, 0, 0)
}

function hull(ctx, crew) {
  const metal = ramp(ctx, -59, -6, 59, 1, '#304054', '#bddeed', '#425264', '#91a4b0', '#f3f2e9',
    '#627385', '#273443', '#677587', '#1d2535', '#27374a', '#a4c2c6')
  const deck = crew
    ? ramp(ctx, -58, -4, 58, 1, '#546079', '#f5d7ac', '#a98162', '#ffe7bb', '#bcb4a1', '#715643', '#463125', '#6c5949', '#343d50', '#dba876')
    : metal
  const tint = crew ? '#ff9a43' : '#38cfff'
  const rim = crew ? '#ffefd0' : '#deffff'
  paint(ctx, 'M-59 1 L-44 -5 Q0 -12 44 -5 L59 1 Q54 11 0 15 Q-54 11 -59 1', metal)
  oval(ctx, 0, 4, 57, 10, '#070d17')
  oval(ctx, 0, 6, 50, 9.4, ramp(ctx, -50, 0, 50, 0, '#596774', '#0c1823', '#233345', '#050a12', '#344350'))
  oval(ctx, 0, 7, 43, 9, '#080d18')
  oval(ctx, 0, 7.2, 38, 8.9, deck)
  oval(ctx, 0, 6.8, 37.7, 8.4, '#152338')
  oval(ctx, 0, 10, 30, 7.6, ramp(ctx, 0, 8, 0, 18, '#070b0f', '#112237', '#546477', '#131926'))
  // Recessed cooling vanes around the lower torus.
  for (let j = -22; j <= 22; j++) {
    const a = j * .065
    ctx.save()
    ctx.translate(46 * Math.sin(a), 4.6 + 8.1 * Math.cos(a))
    ctx.rotate(-.34 * Math.sin(a))
    ctx.fillStyle = j % 5 ? '#00050e' : tint
    ctx.fillRect(-Math.cos(a), -.85, 2 * Math.cos(a), 1.7)
    ctx.restore()
  }
  oval(ctx, 0, 13, 24, 6.2, metal)
  oval(ctx, 0, 13, 23.8, 5.4, '#020710')
  oval(ctx, 0, 13.2, 19, 4.3, tint)
  oval(ctx, 0, 13.2, 18, 3.75, rim)
  oval(ctx, 0, 13, 16.2, 3.35, '#1b3748')
  oval(ctx, 0, 12.8, 13.4, 2.5, '#04080e')
  for (let i = 0; i < 20; i++) {
    const a = i * .1 * Math.PI
    oval(ctx, 12 * Math.cos(a), 13 + 2.2 * Math.sin(a), .7, .38, tint)
  }
  oval(ctx, 0, 13, 9.6, 1.65, tint)
  oval(ctx, 0, 13, 7.7, 1, rim)
  // The upper shoulder is a heavier casting, cut into radial panels.
  const shell = 'M-59 1 Q-50 -5 -42 -5 L-25 -13 Q0 -17 25 -13 L42 -5 Q50 -5 59 1 Q0 11 -59 1'
  paint(ctx, shell, deck)
  ctx.save()
  ctx.clip(new Path2D(shell))
  for (let j = -9; j < 9; j++) {
    const x = 62 * Math.sin(j * .165)
    const x2 = 62 * Math.sin((j + 1) * .165)
    paint(ctx, `M${x * .36} -16 L${x} 6 H${x2} L${x2 * .36} -16`, j % 3 ? '#09162930' : '#fff7dc21')
    paint(ctx, `M${x * .36} -16 L${x} 6 h.48 Z`, '#051221bb')
  }
  paint(ctx, 'M-59 2 Q0 -7 59 2 V8 H-59', ramp(ctx, 0, -2, 0, 7, '#fffbe683', '#31405c33', '#060e1dd9'))
  paint(ctx, 'M-46 -6 Q0 -12 46 -6 Q0 -13 -46 -6', '#090f19dc')
  for (const side of [-1, 1]) {
    ctx.save()
    ctx.scale(side, 1)
    paint(ctx, 'M26 -10 L47 -3.4 L40 -3.7 L24 -9.3', '#131c25ba')
    paint(ctx, 'M23 -9.2 L40 -3.7 L38 -3.7 L22 -8.8', '#fff5ce8a')
    for (let i = 0; i < 5; i++) oval(ctx, 30 + i * 2.25, -8 + .73 * i, .6, .38, rim)
    ctx.restore()
  }
  paint(ctx, 'M-11 -10 L13 -10 L20 -4 Q0 -5 -20 -4', '#283a5040')
  ctx.restore()
  paint(ctx, 'M-59 .7 Q0 8 59 .7 L59 3 Q0 13 -59 3', '#06111e')
  paint(ctx, 'M-59 .7 Q0 8 59 .7 Q0 9.3 -59 .7', metal)
  paint(ctx, 'M-59 3 Q0 12 59 3 L58 4.5 Q0 15 -58 4.5', deck)
  for (let j = -6; j <= 6; j++) {
    const x = 48 * Math.sin(j * .233)
    const y = 4.1 - .0011 * x * x
    oval(ctx, x, y - 3.8, 2, .68, '#111c25')
    oval(ctx, x, y - 3.94, 1.42, .3, rim)
    if (j % 2 === 0) glow(ctx, x, y - 3.8, 4, 2, tint)
  }
  oval(ctx, 0, -12.7, 26.5, 3, metal)
  oval(ctx, 0, -13.5, 25.6, 2.5, '#020810')
  brush(ctx)
  glow(ctx, -17, -4.8, 11, 1, '#f3faff')
  glow(ctx, -52, 1.8, 8, 2, '#68bbeb')
  glow(ctx, 0, 14, 36, 10, crew ? '#512508' : '#0c4672')
}

// Polarised glass reflects the horizon and a sliver of bright sky.
function canopy(ctx) {
  const shell = 'M-24.8 0 C-21 -22 19 -24 24.8 0 Q0 4 -24.8 0'
  paint(ctx, shell, ramp(ctx, -3, -17, 0, 0, '#ebffff', '#688ba4', '#14334c', '#081425', '#070e18'))
  ctx.save()
  ctx.clip(new Path2D(shell))
  glow(ctx, -12, -12, 14, 8, '#76b9de')
  paint(ctx, 'M-26 -12 Q-2 -4 20 -12 L25 -4 Q-5 1 -26 -6', ramp(ctx, -24, 0, 21, 0, '#baf7ff99', '#51869f88', '#12293977', '#90dfffb2'))
  paint(ctx, 'M-23 -6 Q-3 -.5 24 -6 Q-4 -1.5 -23 -6', '#d2f4ff9a')
  paint(ctx, 'M-17 0 C-15 -12 -9 -15 -4 -17 Q-13 -15 -16 0', '#d2f4ff80')
  paint(ctx, 'M15 0 Q12 -15 1 -17 Q13 -16 16.3 0', '#041120bc')
  ctx.restore()
  paint(ctx, 'M-25 -1 Q0 2 25 -1 L25 .5 Q0 4 -25 .5', ramp(ctx, -24, 0, 24, 0, '#556472', '#e7f2fe', '#243440', '#608490'))
  glow(ctx, -13, -13.5, 7, 2, '#d4f6ff')
  paint(ctx, 'M-24 -.8 Q-12 -1 10 1 L14 1.2 L7 1.5 Q-11 1 -24 -.8', '#b8cddd9c')
}

// A shallow relief map gives the pilot soft modelling under two different
// light sources. Calculate normals once, leaving the gaze free to animate.
function face(ctx) {
  const { width: n } = ctx.canvas
  const pixels = ctx.createImageData(n, n)
  const depth = new Float32Array(n * n)
  const bump = (x, y) => Math.exp(-x * x - y * y)
  for (let i = 0; i < depth.length; i++) {
    const x = Math.abs((i % n - n / 2) / scale)
    const y = (Math.floor(i / n) - n / 2) / scale
    const u = x - 6.1, v = y - 1 + .52 * u
    const cap = 1 - (x / (14.8 - 6.2 * smooth((y + 6) / 22))) ** 2 - (y / 16.5) ** 2
    if (cap <= 0) continue
    depth[i] = Math.max(0, 14 * Math.sqrt(cap) - 3.1 * bump(u / 5.5, v / 3.9)
      + 1.38 * bump(u / 5.5, (v + 4.5) / 1.75) + 1.3 * bump(x / 1.65, (y - 5.3) / 4)
      + 1.6 * bump(u / 3.8, (v - 5) / 2) - .65 * bump(x / 3, (y - 10.2) / .65))
  }
  for (let i = 0; i < depth.length; i++) {
    if (!depth[i]) continue
    const dx = (depth[i - 1] - depth[i + 1]) * scale / 2
    const dy = (depth[i - n] - depth[i + n]) * scale / 2
    const length = Math.sqrt(dx * dx + dy * dy + 1)
    const key = Math.max(0, (.48 - .61 * dx - .62 * dy) / length)
    const rim = Math.max(0, (dx - .18 * dy) / length) ** 4
    const warm = Math.max(0, (dy - .15) / length) ** 2
    const grain = Math.imul(i ^ (i << 17), 0x4f1bbcd) >>> 24
    const skin = 38 + 163 * key + .039 * (grain - 128) + 2 * Math.cos(8 * depth[i])
    const d = pixels.data
    d[4 * i] = skin * .9 + 160 * warm + 34 * rim
    d[4 * i + 1] = skin * 1.04 + 75 * warm + 147 * rim
    d[4 * i + 2] = skin * 1.08 + 38 * warm + 207 * rim
    d[4 * i + 3] = 255
  }
  ctx.putImageData(pixels, 0, 0)
  paint(ctx, 'M-3 10.2 Q0 9.6 3 10.2 Q0 10.8 -3 10.2', '#15202a')
  for (const side of [-1, 1]) oval(ctx, side * .88, 7, .33, .62, '#0c1319')
}

function occupant(ctx, t) {
  const tilt = Math.sin(2.9 * t - 1)
  paint(ctx, 'M-19 2 Q-19 -9 -6 -9 L-5 -16 H5 L6 -9 Q19 -9 19 2', ramp(ctx, -19, -7, 19, -3, '#e5ecf8', '#425574', '#132239', '#080e1d', '#4d8096'))
  paint(ctx, 'M-7 -11 L-4 -4 L0 -2 L6 -5 L8 -11 L5 -11 L0 -6 L-4 -11', '#a8ada1')
  paint(ctx, 'M-6 -11 Q-9 -7 0 -3 Q10 -7 7 -11', '#0c1423')
  for (const side of [-1, 1]) {
    ctx.save()
    ctx.scale(side, 1)
    paint(ctx, 'M6 -9 Q12 -12 16 -7 L14 1 H9', '#1f2c42')
    paint(ctx, 'M7 -7 Q12 -11 16 -6 L14 -4 L10 -5 L9 1', '#687887')
    paint(ctx, 'M9 -8 Q14 -9 17 -5 Q14 -8 9 -7', '#d9fbff')
    paint(ctx, 'M10 -1 V-4 H14 V-1', '#172334')
    glow(ctx, 12.2, -2.7, 3.1, 1.6, '#e8932c')
    oval(ctx, 12, -2.6, 1.45, .45, '#ffe7aa')
    ctx.restore()
  }
  ctx.save()
  ctx.translate(1.8 * tilt, -20.15 + .6 * Math.cos(4 * t))
  ctx.rotate(.1 * tilt)
  plate(ctx, 'skin', 36, 36, face)
  const blink = .96 * Math.max(0, Math.cos(3 * t + .8)) ** 70
  for (const side of [-1, 1]) {
    ctx.save()
    ctx.translate(6 * side + .4 * tilt, 1)
    ctx.rotate(-side * .58)
    ctx.scale(1, 1 - blink)
    paint(ctx, 'M-5.55 0 C-4.4 -4.6 3.4 -5.2 5.55 -.9 C4.8 4 -3 5 -5.55 0',
      ramp(ctx, -1, -4, 1, 3.8, '#829eb0', '#15202a', '#020406', '#040712', '#655245'))
    oval(ctx, -1.5 + tilt, -1.8, 1.3, .47, '#d0f4ff')
    oval(ctx, 1 + tilt, -2, .45, .33, '#7bbfe9')
    ctx.restore()
  }
  ctx.restore()
}

function fly(ctx, t, crew) {
  ctx.save()
  if (crew) {
    ctx.translate(0, 10)
    ctx.scale(.91, .91)
  }
  plate(ctx, crew ? 'bronze' : 'steel', 124, 48, crew ? g => hull(g, true) : g => hull(g, false))
  ctx.save()
  ctx.translate(0, -13.5)
  const open = crew ? smooth((t - .06) / .56) : 0
  if (crew && open > 0) {
    ctx.save()
    ctx.translate(-23, -.5)
    ctx.rotate(-2.25 * open)
    paint(ctx, 'M-1 0 L3 -1 L14 0 V1.4 L4 2', '#66798a')
    paint(ctx, 'M0 0 L13 .3 V1.3 L0 2', '#aabbbc')
    ctx.restore()
  }
  ctx.translate(-24, 0)
  ctx.rotate(-2.17 * open)
  ctx.translate(24, 0)
  plate(ctx, 'glass', 54, 36, canopy)
  ctx.restore()
  if (crew) {
    ctx.save()
    ctx.translate(0, -13.5)
    ctx.beginPath()
    ctx.rect(-23, -40, 46, 40.8)
    ctx.clip()
    ctx.translate(0, 39 * (1 - smooth((t - .28) / .42)))
    if (t > .28) occupant(ctx, t)
    ctx.restore()
    oval(ctx, -23.5, -13, 3.3, 2.6, '#35485a')
    oval(ctx, -23.5, -13, 2.15, 1.8, '#0e1a28')
    glow(ctx, -23.5, -13.4, 2.9, 1.9, '#ffb04b')
    glow(ctx, 0, -12.8, 13, 2, '#f99541')
  }
  const tint = crew ? '#ffa340' : '#21baff'
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI / 10 + t * .59) % Math.PI
    const x = 57.5 * Math.cos(a)
    const y = 1.92 + 3.82 * Math.sin(a) ** 2
    const pulse = .56 + .44 * Math.cos(2 * a + 5 * t)
    glow(ctx, x, y, 5 + pulse, 2.2 + pulse, tint)
    oval(ctx, x, y, .4 + 1.5 * Math.sin(a), .48, '#f3ffff')
  }
  glow(ctx, 0, 14.2, 16 + 5 * Math.cos(6 * t), 8, crew ? '#b85e19' : '#0267a7')
  ctx.restore()
}

export function saucer(ctx, t = 0) { fly(ctx, t, false) }
export function pilot(ctx, t = 0) { fly(ctx, t, true) }
