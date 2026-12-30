import zlib from 'node:zlib';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

// Tiny 5x7 bitmap font for "SAMPLE" + digits/letters used on placeholder KYC PNGs
const FONT_5X7: Record<string, string[]> = {
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  M: ['10001', '11011', '10101', '10001', '10001', '10001', '10001'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
};

/**
 * Generates a crisp valid PNG placeholder image stamped with "SAMPLE" (zero native dependencies).
 */
export function generateSampleKycPng(label: 'SAMPLE NID' | 'SAMPLE TRADE', accent: 'blue' | 'orange'): Buffer {
  const width = 420;
  const height = 240;
  const raw = Buffer.alloc((width * 3 + 1) * height);

  const bg: [number, number, number] = accent === 'blue' ? [239, 246, 255] : [255, 247, 237];
  const border: [number, number, number] = accent === 'blue' ? [8, 56, 140] : [234, 88, 12];
  const stripe: [number, number, number] = accent === 'blue' ? [219, 234, 254] : [254, 215, 170];
  const ink: [number, number, number] = accent === 'blue' ? [8, 56, 140] : [154, 52, 18];

  const setPx = (x: number, y: number, rgb: [number, number, number]) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const off = y * (width * 3 + 1) + 1 + x * 3;
    raw[off] = rgb[0];
    raw[off + 1] = rgb[1];
    raw[off + 2] = rgb[2];
  };

  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 3 + 1)] = 0; // filter none
    for (let x = 0; x < width; x += 1) {
      const isBorder = x < 8 || y < 8 || x >= width - 8 || y >= height - 8;
      const isDiag = ((x + y) % 40) < 6;
      const isHeader = y >= 16 && y < 50 && x >= 16 && x < width - 16;
      if (isBorder) setPx(x, y, border);
      else if (isHeader) setPx(x, y, border);
      else setPx(x, y, isDiag ? stripe : bg);
    }
  }

  // Stamp bold block text centered
  const scale = 6;
  const charW = 6 * scale;
  const textW = label.length * charW;
  const startX = Math.max(16, Math.floor((width - textW) / 2));
  const startY = Math.floor((height - 7 * scale) / 2) + 18;

  for (let idx = 0; idx < label.length; idx += 1) {
    const ch = label[idx].toUpperCase();
    const glyph = FONT_5X7[ch] || FONT_5X7[' '];
    for (let r = 0; r < glyph.length; r += 1) {
      for (let c = 0; c < 5; c += 1) {
        if (glyph[r][c] === '1') {
          for (let dy = 0; dy < scale; dy += 1) {
            for (let dx = 0; dx < scale; dx += 1) {
              setPx(startX + idx * charW + c * scale + dx, startY + r * scale + dy, ink);
            }
          }
        }
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
