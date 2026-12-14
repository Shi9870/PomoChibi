#!/usr/bin/env node
// Removes pixels that leak across cell boundaries in a grid sprite sheet.
//
// Every 8-connected group of non-transparent pixels is assigned to the cell
// that contains most of its pixels; its pixels in any other cell are cleared.
// This removes, for example, the left edge of frame N+1 painted into the right
// edge of frame N, without touching anything that stays inside its own cell.
//
// Usage:
//   node scripts/isolate-sprite-frames.mjs <input.png> [output.png] --columns 8 --rows 3
//   node scripts/isolate-sprite-frames.mjs <input.png> --columns 8 --rows 3 --check
//
// --check only reports and exits with code 1 when visible pixels leak across
// cells. Supports 8-bit RGBA / RGB, non-interlaced PNG (no dependencies).

import { readFileSync, writeFileSync } from "node:fs";
import { inflateSync, deflateSync } from "node:zlib";

const VISIBLE_ALPHA = 16;

function parseArgs(argv) {
  const positional = [];
  const options = { columns: 0, rows: 0, check: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--columns") options.columns = Number(argv[++i]);
    else if (arg === "--rows") options.rows = Number(argv[++i]);
    else if (arg === "--check") options.check = true;
    else positional.push(arg);
  }
  const [input, output = input] = positional;
  if (!input || !Number.isInteger(options.columns) || !Number.isInteger(options.rows) || options.columns < 1 || options.rows < 1) {
    console.error("Usage: isolate-sprite-frames.mjs <input.png> [output.png] --columns N --rows N [--check]");
    process.exit(2);
  }
  return { input, output, ...options };
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function decodePng(file) {
  const signature = "89504e470d0a1a0a";
  if (file.subarray(0, 8).toString("hex") !== signature) throw new Error("Not a PNG file");
  let offset = 8;
  let header = null;
  const idat = [];
  while (offset < file.length) {
    const length = file.readUInt32BE(offset);
    const type = file.toString("latin1", offset + 4, offset + 8);
    const data = file.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        interlace: data[12],
      };
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  if (!header) throw new Error("PNG has no IHDR chunk");
  const { width, height, bitDepth, colorType, interlace } = header;
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2) || interlace !== 0) {
    throw new Error(`Unsupported PNG format (bit depth ${bitDepth}, color type ${colorType}, interlace ${interlace})`);
  }
  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(idat));
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = y * stride;
    const prev = out - stride;
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? pixels[out + x - channels] : 0;
      const b = y > 0 ? pixels[prev + x] : 0;
      const c = y > 0 && x >= channels ? pixels[prev + x - channels] : 0;
      let value = line[x];
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += (a + b) >> 1;
      else if (filter === 4) value += paeth(a, b, c);
      else if (filter !== 0) throw new Error(`Unknown PNG filter ${filter}`);
      pixels[out + x] = value & 0xff;
    }
  }
  if (channels === 4) return { width, height, rgba: pixels };
  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0, j = 0; i < pixels.length; i += 3, j += 4) {
    rgba[j] = pixels[i];
    rgba[j + 1] = pixels[i + 1];
    rgba[j + 2] = pixels[i + 2];
    rgba[j + 3] = 255;
  }
  return { width, height, rgba };
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

function encodePng({ width, height, rgba }) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  const candidate = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const row = y * stride;
    let bestFilter = 0;
    let bestScore = Infinity;
    let best = null;
    for (let filter = 0; filter <= 4; filter += 1) {
      let score = 0;
      for (let x = 0; x < stride; x += 1) {
        const a = x >= 4 ? rgba[row + x - 4] : 0;
        const b = y > 0 ? rgba[row - stride + x] : 0;
        const c = y > 0 && x >= 4 ? rgba[row - stride + x - 4] : 0;
        const predictor = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : paeth(a, b, c);
        const value = (rgba[row + x] - predictor) & 0xff;
        candidate[x] = value;
        score += value < 128 ? value : 256 - value;
      }
      if (score < bestScore) {
        bestScore = score;
        bestFilter = filter;
        best = Buffer.from(candidate);
      }
    }
    raw[y * (stride + 1)] = bestFilter;
    best.copy(raw, y * (stride + 1) + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function isolateFrames(image, columns, rows) {
  const { width, height, rgba } = image;
  if (width % columns !== 0 || height % rows !== 0) {
    throw new Error(`${width}x${height} does not divide into ${columns}x${rows} cells`);
  }
  const cellWidth = width / columns;
  const cellHeight = height / rows;
  const cellCount = columns * rows;
  const cellOf = (index) => {
    const x = index % width;
    const y = (index - x) / width;
    return Math.floor(y / cellHeight) * columns + Math.floor(x / cellWidth);
  };

  // Label 8-connected components of non-transparent pixels.
  const labels = new Int32Array(width * height).fill(-1);
  const stack = new Int32Array(width * height);
  const components = [];
  for (let start = 0; start < width * height; start += 1) {
    if (labels[start] !== -1 || rgba[start * 4 + 3] === 0) continue;
    const id = components.length;
    const counts = new Uint32Array(cellCount);
    const visibleCounts = new Uint32Array(cellCount);
    let top = 0;
    stack[top++] = start;
    labels[start] = id;
    while (top > 0) {
      const index = stack[--top];
      const cell = cellOf(index);
      counts[cell] += 1;
      if (rgba[index * 4 + 3] >= VISIBLE_ALPHA) visibleCounts[cell] += 1;
      const x = index % width;
      const y = (index - x) / width;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if ((dx === 0 && dy === 0) || nx < 0 || nx >= width) continue;
          const next = ny * width + nx;
          if (labels[next] !== -1 || rgba[next * 4 + 3] === 0) continue;
          labels[next] = id;
          stack[top++] = next;
        }
      }
    }
    let owner = 0;
    for (let cell = 1; cell < cellCount; cell += 1) if (counts[cell] > counts[owner]) owner = cell;
    components.push({ owner, counts, visibleCounts });
  }

  const report = [];
  for (const [id, component] of components.entries()) {
    for (let cell = 0; cell < cellCount; cell += 1) {
      if (cell === component.owner || component.counts[cell] === 0) continue;
      report.push({ component: id, from: component.owner, into: cell, pixels: component.counts[cell], visible: component.visibleCounts[cell] });
    }
  }

  const output = Buffer.from(rgba);
  let cleared = 0;
  for (let index = 0; index < width * height; index += 1) {
    const label = labels[index];
    if (label === -1 || components[label].owner === cellOf(index)) continue;
    output.fill(0, index * 4, index * 4 + 4);
    cleared += 1;
  }
  return { image: { width, height, rgba: output }, report, cleared, cellWidth, cellHeight };
}

const args = parseArgs(process.argv.slice(2));
const source = decodePng(readFileSync(args.input));
const result = isolateFrames(source, args.columns, args.rows);
const visibleLeaks = result.report.filter((leak) => leak.visible > 0);

console.log(`${args.input}: ${source.width}x${source.height}, cells ${result.cellWidth}x${result.cellHeight}`);
for (const leak of visibleLeaks.sort((a, b) => a.into - b.into)) {
  console.log(`  frame ${leak.from} leaks into frame ${leak.into}: ${leak.pixels} px (${leak.visible} with alpha >= ${VISIBLE_ALPHA})`);
}
console.log(`  ${result.report.length} leaks total, ${visibleLeaks.length} visible, ${result.cleared} px to clear`);

if (args.check) {
  process.exit(visibleLeaks.length > 0 ? 1 : 0);
}
writeFileSync(args.output, encodePng(result.image));
console.log(`  wrote ${args.output}`);
