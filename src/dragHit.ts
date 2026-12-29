// Ryder's trousers use the same dark colors. Pomo has a dense dark
// interior *and* a cream contour, even in the precomposed duo frames.
export function isPomoPixel(data: Uint8ClampedArray, x: number, y: number, width = 128) {
  const color = (x: number, y: number) => {
    const n = 4 * (width * y + x);
    if (x < 0 || x >= width || n >= data.length || !data[n + 3]) return 0;
    return data[n] * 65536 + data[n + 1] * 256 + data[n + 2];
  };

  for (let j = y - 6; j <= y + 6; j++)
    for (let i = x - 6; i <= x + 6; i++) {
      if ((i - x) ** 2 + (j - y) ** 2 > 25 || color(i, j) !== 0x1c1b29) continue;
      let dark = 0,
        rim = 0;
      for (let v = j - 9; v <= j + 9; v++)
        for (let u = i - 10; u <= i + 10; u++) {
          const c = color(u, v);
          if (c === 0x1c1b29) dark++;
          if (c === 0xffeacc) rim++;
        }
      if (dark >= 68 && rim >= 20) return true;
    }
  return false;
}
