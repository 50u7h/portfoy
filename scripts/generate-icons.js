// Basit, bağımlılıksız PNG ikon üretici.
// Koyu arka plan üzerinde mavi rounded-square, beyaz yükselen grafik ve altın nokta.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT_DIR = path.join(__dirname, '..', 'public', 'assets');

function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
  return png;
}

function mix(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t
  ];
}

function insideRoundRect(x, y, x0, y0, x1, y1, r) {
  const cx = Math.max(x0 + r, Math.min(x, x1 - r));
  const cy = Math.max(y0 + r, Math.min(y, y1 - r));
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const len = vx * vx + vy * vy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, (wx * vx + wy * vy) / len));
  const dx = px - (ax + t * vx);
  const dy = py - (ay + t * vy);
  return Math.sqrt(dx * dx + dy * dy);
}

function renderIcon(size) {
  const s = size;
  const buf = Buffer.alloc(s * s * 4);
  const bg = [11, 17, 32];
  const blue = [37, 99, 235];
  const white = [248, 250, 252];
  const gold = [245, 158, 11];

  // Grafik çizgisi noktaları (oransal)
  const pts = [
    [0.27, 0.66],
    [0.42, 0.52],
    [0.55, 0.6],
    [0.73, 0.36]
  ].map(([x, y]) => [x * s, y * s]);

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const i = (y * s + x) * 4;
      // Arka plan: hafif dikey degrade
      let col = mix(bg, [15, 23, 42], y / s);
      let alpha = 255;

      // Merkezde mavi rounded kare (maskable güvenli alan içinde)
      const pad = s * 0.16;
      if (insideRoundRect(x, y, pad, pad, s - pad, s - pad, s * 0.16)) {
        col = mix(blue, [29, 78, 216], y / s);
      }

      // Grafik çizgileri
      const lw = Math.max(1.5, s * 0.035);
      let onLine = false;
      for (let k = 0; k < pts.length - 1; k++) {
        if (distToSegment(x, y, pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1]) <= lw) {
          onLine = true;
          break;
        }
      }
      if (onLine) col = white;

      // Altın uç noktası
      const ex = pts[pts.length - 1][0];
      const ey = pts[pts.length - 1][1];
      const er = s * 0.055;
      if ((x - ex) ** 2 + (y - ey) ** 2 <= er * er) col = gold;

      buf[i] = Math.round(col[0]);
      buf[i + 1] = Math.round(col[1]);
      buf[i + 2] = Math.round(col[2]);
      buf[i + 3] = alpha;
    }
  }
  return encodePng(s, s, buf);
}

const sizes = [
  { name: 'icon-192.png', size: 192 },
  { name: 'icon-512.png', size: 512 },
  { name: 'apple-touch-icon.png', size: 180 }
];

for (const { name, size } of sizes) {
  fs.writeFileSync(path.join(OUT_DIR, name), renderIcon(size));
  console.log(name, size + 'x' + size);
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="Portföy">
  <rect width="64" height="64" rx="14" fill="#0b1120"/>
  <rect x="10" y="10" width="44" height="44" rx="10" fill="#2563eb"/>
  <polyline points="18,42 27,33 35,38 46,23" fill="none" stroke="#f8fafc" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="46" cy="23" r="4.5" fill="#f59e0b"/>
</svg>
`;
fs.writeFileSync(path.join(OUT_DIR, 'favicon.svg'), svg, 'utf8');
console.log('favicon.svg');
