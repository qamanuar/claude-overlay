// Generates the icons with no dependencies. Run: node scripts/make-icons.js
//   assets/iconTemplate(.png|@2x.png)  Mac menu bar: black on transparent (macOS tints it)
//   assets/tray(.png|@2x.png)          Windows tray: orange, visible on light and dark taskbars
//   assets/icon.png                    App/installer icon, 256x256
//   assets/icon-mac.png                macOS app icon, 1024x1024 with Apple's margin
// Shape: a chat bubble with a tail and three dots cut out.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
// pixelAt(x, y) returns [r, g, b, a].
function png(size, pixelAt) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const o = y * (size * 4 + 1) + 1 + x * 4;
      const [r, g, b, a] = pixelAt(x, y);
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Shape in a 16x16 unit space.
function inside(u, v) {
  // Rounded rectangle body: x 1..15, y 2..12, radius 3
  const rx0 = 1, rx1 = 15, ry0 = 2, ry1 = 12, r = 3;
  const cx = Math.min(Math.max(u, rx0 + r), rx1 - r);
  const cy = Math.min(Math.max(v, ry0 + r), ry1 - r);
  let inBody = u >= rx0 && u <= rx1 && v >= ry0 && v <= ry1 &&
    (u - cx) ** 2 + (v - cy) ** 2 <= r * r;
  // Tail: triangle (4,11.5) (8,11.5) (3.5,15)
  const tri = (px, py, ax, ay, bx, by, qx, qy) => {
    const s = (x1, y1, x2, y2, x3, y3) => (x1 - x3) * (y2 - y3) - (x2 - x3) * (y1 - y3);
    const d1 = s(px, py, ax, ay, bx, by), d2 = s(px, py, bx, by, qx, qy), d3 = s(px, py, qx, qy, ax, ay);
    return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
  };
  const inTail = tri(u, v, 4, 11.5, 8, 11.5, 3.5, 15);
  if (!(inBody || inTail)) return false;
  // Three dots cut out
  for (const dx of [4.75, 8, 11.25]) if ((u - dx) ** 2 + (v - 7) ** 2 <= 1.25 ** 2) return false;
  return true;
}

// Fraction (0..1) of pixel (x, y) covered by shape(u, v), where the image spans 0..16 in unit space.
function coverage(size, shape, x, y) {
  const ss = 8, scale = 16 / size;
  let hits = 0;
  for (let i = 0; i < ss; i++) for (let j = 0; j < ss; j++) {
    if (shape((x + (i + 0.5) / ss) * scale, (y + (j + 0.5) / ss) * scale)) hits++;
  }
  return hits / (ss * ss);
}

const ORANGE = [217, 119, 87];

// Bubble alone in one color.
function renderBubble(size, [r, g, b]) {
  return png(size, (x, y) => [r, g, b, Math.round(coverage(size, inside, x, y) * 255)]);
}

// App icon: white bubble on an orange rounded square.
// pad: empty margin around the square in 0..16 units (macOS icons sit inside a ~10% margin).
function renderAppIcon(size, pad = 0.5) {
  const square = (u, v) => {
    const lo = pad, hi = 16 - pad, r = 3.5 * (hi - lo) / 15;
    const cx = Math.min(Math.max(u, lo + r), hi - r), cy = Math.min(Math.max(v, lo + r), hi - r);
    return u >= lo && u <= hi && v >= lo && v <= hi && (u - cx) ** 2 + (v - cy) ** 2 <= r * r;
  };
  // Bubble shrunk to 62% and centered inside the square.
  const k = 0.62 * (16 - 2 * pad) / 15, off = 8 - 8 * k;
  const bubble = (u, v) => inside((u - off) / k, (v - off) / k + 0.4);
  return png(size, (x, y) => {
    const sq = coverage(size, square, x, y);
    const bu = coverage(size, bubble, x, y);
    const mix = (c) => Math.round(c * (1 - bu) + 255 * bu);
    return [mix(ORANGE[0]), mix(ORANGE[1]), mix(ORANGE[2]), Math.round(sq * 255)];
  });
}

const out = path.join(__dirname, '..', 'assets');
fs.writeFileSync(path.join(out, 'iconTemplate.png'), renderBubble(16, [0, 0, 0]));
fs.writeFileSync(path.join(out, 'iconTemplate@2x.png'), renderBubble(32, [0, 0, 0]));
fs.writeFileSync(path.join(out, 'tray.png'), renderBubble(16, ORANGE));
fs.writeFileSync(path.join(out, 'tray@2x.png'), renderBubble(32, ORANGE));
fs.writeFileSync(path.join(out, 'icon.png'), renderAppIcon(256));
fs.writeFileSync(path.join(out, 'icon-mac.png'), renderAppIcon(1024, 1.6));
console.log('Wrote iconTemplate, tray and icon PNGs to assets/');
