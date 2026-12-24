// Where a right-click submenu goes. Beside the menu, on whichever side has
// room; if neither has, nowhere beside it (null): the list then takes the
// menu's place, with 「‹ 返回」 at its top, instead of covering the menu.

/** The gap between the menu and its list, and the margin to the visible edge. */
export const SUBMENU_GAP = 4;
export const EDGE_MARGIN = 8;

export type Span = { left: number; right: number };
export type Area = { left: number; width: number };

/** The list's left edge beside the menu (right side first), or null. */
export function besideX(menu: Span, width: number, area: Area): number | null {
  const minX = area.left + EDGE_MARGIN;
  const maxX = area.left + area.width - EDGE_MARGIN;
  if (menu.right + SUBMENU_GAP + width <= maxX) return menu.right + SUBMENU_GAP;
  if (menu.left - SUBMENU_GAP - width >= minX) return menu.left - SUBMENU_GAP - width;
  return null;
}

/** A start kept inside the visible area along one axis, the near edge winning. */
export function keepInside(start: number, size: number, areaStart: number, areaSize: number): number {
  return Math.max(areaStart + EDGE_MARGIN, Math.min(start, areaStart + areaSize - size - EDGE_MARGIN));
}
