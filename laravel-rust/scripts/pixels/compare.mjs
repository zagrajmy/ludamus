// Pixel comparison of two screenshots: pad to one size, pixelmatch, and box the regions that differ.

import { readFileSync, writeFileSync } from "node:fs";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

const CELL = 8;
const MAX_BOXES = 12;

// The padding colour differs per side, so the area one page has and the other lacks counts
// as different whatever the page's own background is.
const padded = (image, width, height, fill) => {
  if (image.width === width && image.height === height) {
    return image.data;
  }
  const data = Buffer.alloc(width * height * 4);
  for (let offset = 0; offset < data.length; offset += 4) {
    data[offset] = fill;
    data[offset + 1] = 0;
    data[offset + 2] = 255 - fill;
    data[offset + 3] = 255;
  }
  for (let row = 0; row < image.height; row += 1) {
    image.data.copy(data, row * width * 4, row * image.width * 4, (row + 1) * image.width * 4);
  }
  return data;
};

const boxesOf = (mask, width, height) => {
  const columns = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  const cells = new Uint32Array(columns * rows);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      // pixelmatch's mask: differing pixels are red, anti-aliasing is yellow, the rest is clear.
      if (mask[offset + 3] !== 0 && mask[offset + 1] < 128) {
        cells[Math.floor(y / CELL) * columns + Math.floor(x / CELL)] += 1;
      }
    }
  }
  const seen = new Uint8Array(cells.length);
  const boxes = [];
  for (let start = 0; start < cells.length; start += 1) {
    if (cells[start] === 0 || seen[start] === 1) {
      continue;
    }
    const box = { bottom: 0, left: columns, pixels: 0, right: 0, top: rows };
    const queue = [start];
    seen[start] = 1;
    while (queue.length > 0) {
      const cell = queue.pop();
      const column = cell % columns;
      const row = Math.floor(cell / columns);
      box.pixels += cells[cell];
      box.left = Math.min(box.left, column);
      box.right = Math.max(box.right, column);
      box.top = Math.min(box.top, row);
      box.bottom = Math.max(box.bottom, row);
      // Two cells apart still joins: the letters of one line of text are one region.
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const nextColumn = column + dx;
          const nextRow = row + dy;
          if (nextColumn < 0 || nextRow < 0 || nextColumn >= columns || nextRow >= rows) {
            continue;
          }
          const next = nextRow * columns + nextColumn;
          if (cells[next] !== 0 && seen[next] === 0) {
            seen[next] = 1;
            queue.push(next);
          }
        }
      }
    }
    boxes.push({
      height: Math.min(height, (box.bottom + 1) * CELL) - box.top * CELL,
      pixels: box.pixels,
      width: Math.min(width, (box.right + 1) * CELL) - box.left * CELL,
      x: box.left * CELL,
      y: box.top * CELL,
    });
  }
  boxes.sort((a, b) => b.pixels - a.pixels);
  return { boxes: boxes.slice(0, MAX_BOXES), regions: boxes.length };
};

/** Compares two PNG files; `diffFile`, when given, receives the diff image. */
export const comparePngs = (djangoFile, rustFile, diffFile) => {
  const djangoBytes = readFileSync(djangoFile);
  const rustBytes = readFileSync(rustFile);
  const django = PNG.sync.read(djangoBytes);
  const rust = PNG.sync.read(rustBytes);
  const size = {
    django: { height: django.height, width: django.width },
    rust: { height: rust.height, width: rust.width },
  };
  if (djangoBytes.equals(rustBytes)) {
    return { boxes: [], diffPixels: 0, ratio: 0, regions: 0, size };
  }
  const width = Math.max(django.width, rust.width);
  const height = Math.max(django.height, rust.height);
  const mask = new PNG({ height, width });
  const diffPixels = pixelmatch(
    padded(django, width, height, 255),
    padded(rust, width, height, 0),
    mask.data,
    width,
    height,
    { diffMask: diffFile === undefined, threshold: 0.1 },
  );
  if (diffFile !== undefined) {
    writeFileSync(diffFile, PNG.sync.write(mask));
    return { diffPixels, ratio: diffPixels / (width * height), size };
  }
  return {
    ...boxesOf(mask.data, width, height),
    diffPixels,
    ratio: diffPixels / (width * height),
    size,
  };
};

/** A PNG of the same region of both screenshots side by side, Django on the left. */
export const cropPair = ({ box, djangoFile, margin = 24, outFile, rustFile }) => {
  const django = PNG.sync.read(readFileSync(djangoFile));
  const rust = PNG.sync.read(readFileSync(rustFile));
  const x = Math.max(0, box.x - margin);
  const y = Math.max(0, box.y - margin);
  const width = Math.min(900, box.width + margin * 2);
  const height = Math.min(1100, box.height + margin * 2);
  const gap = 12;
  const sheet = new PNG({ height, width: width * 2 + gap });
  sheet.data.fill(128);
  [django, rust].forEach((image, index) => {
    const copyWidth = Math.min(width, image.width - x);
    const copyHeight = Math.min(height, image.height - y);
    if (copyWidth > 0 && copyHeight > 0) {
      PNG.bitblt(image, sheet, x, y, copyWidth, copyHeight, index * (width + gap), 0);
    }
  });
  writeFileSync(outFile, PNG.sync.write(sheet));
};

/**
 * The whole pair at half size, Django left and Rust right, cut into files of at most
 * `rows` source pixels so a tall page stays readable. Returns the files written.
 */
export const sheetPair = ({ djangoFile, outPrefix, rows = 1800, rustFile }) => {
  const images = [djangoFile, rustFile].map((file) => PNG.sync.read(readFileSync(file)));
  const height = Math.max(...images.map((image) => image.height));
  const width = Math.max(...images.map((image) => image.width));
  const half = Math.ceil(width / 2);
  const gap = 8;
  const files = [];
  for (let top = 0; top < height; top += rows) {
    const sheetHeight = Math.ceil(Math.min(rows, height - top) / 2);
    const sheet = new PNG({ height: sheetHeight, width: half * 2 + gap });
    sheet.data.fill(128);
    images.forEach((image, index) => {
      for (let y = 0; y < sheetHeight; y += 1) {
        for (let x = 0; x < half; x += 1) {
          const sourceX = x * 2;
          const sourceY = top + y * 2;
          if (sourceX >= image.width || sourceY >= image.height) {
            continue;
          }
          const from = (sourceY * image.width + sourceX) * 4;
          const to = (y * sheet.width + index * (half + gap) + x) * 4;
          for (let channel = 0; channel < 4; channel += 1) {
            const right =
              sourceX + 1 < image.width
                ? image.data[from + 4 + channel]
                : image.data[from + channel];
            const below =
              sourceY + 1 < image.height
                ? image.data[from + image.width * 4 + channel]
                : image.data[from + channel];
            sheet.data[to + channel] = (image.data[from + channel] * 2 + right + below) >> 2;
          }
        }
      }
    });
    const file = `${outPrefix}.${files.length}.png`;
    writeFileSync(file, PNG.sync.write(sheet));
    files.push(file);
  }
  return files;
};
