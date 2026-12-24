import assert from "node:assert/strict";
import test from "node:test";
import { besideX, EDGE_MARGIN, keepInside, SUBMENU_GAP } from "../src/submenuPlacement.ts";

// The desktop window is 320 wide; the menu is 150 wide.
const whole = { left: 0, width: 320 };

test("the list goes right of the menu when it fits there", () => {
  assert.equal(besideX({ left: 8, right: 158 }, 140, whole), 158 + SUBMENU_GAP);
  // Exactly up to the margin still fits.
  const width = 320 - EDGE_MARGIN - 158 - SUBMENU_GAP;
  assert.equal(besideX({ left: 8, right: 158 }, width, whole), 158 + SUBMENU_GAP);
});

test("the list goes left when only the left has room", () => {
  assert.equal(besideX({ left: 162, right: 312 }, 140, whole), 162 - SUBMENU_GAP - 140);
  const width = 162 - SUBMENU_GAP - EDGE_MARGIN;
  assert.equal(besideX({ left: 162, right: 312 }, width, whole), EDGE_MARGIN);
});

test("no room on either side: no place beside the menu", () => {
  // The window half off the screen's left edge: only 200 px are visible.
  const visible = { left: 120, width: 200 };
  assert.equal(besideX({ left: 150, right: 300 }, 140, visible), null);
  // One pixel too wide on the right, and the left is short too.
  const width = 320 - EDGE_MARGIN - 158 - SUBMENU_GAP + 1;
  assert.equal(besideX({ left: 8, right: 158 }, width, whole), null);
});

test("the visible area's own left edge counts, not the window's", () => {
  // Room left of the menu inside the window, but that part is off screen.
  assert.equal(besideX({ left: 160, right: 310 }, 100, { left: 100, width: 220 }), null);
  assert.equal(besideX({ left: 160, right: 310 }, 100, { left: 40, width: 280 }), 160 - SUBMENU_GAP - 100);
});

test("keepInside keeps the list inside, the near edge winning", () => {
  assert.equal(keepInside(50, 100, 0, 280), 50);
  assert.equal(keepInside(250, 100, 0, 280), 280 - 100 - EDGE_MARGIN);
  assert.equal(keepInside(-20, 100, 0, 280), EDGE_MARGIN);
  // Taller than the area: the top stays visible.
  assert.equal(keepInside(30, 400, 0, 280), EDGE_MARGIN);
});
