// Shared with the grid's CSS variables so a page contains only complete rows.
export const GRID_CARD_WIDTH = 240;
export const GRID_CARD_HEIGHT = 104;
export const GRID_GAP = 8;

export function gridPageSize(width: number, height: number): number {
  const columns = Math.max(1, Math.floor((width + GRID_GAP) / (GRID_CARD_WIDTH + GRID_GAP)));
  const rows = Math.max(1, Math.floor((height + GRID_GAP) / (GRID_CARD_HEIGHT + GRID_GAP)));
  return columns * rows;
}

export function accountPage(total: number, anchor: number, size: number) {
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.floor(Math.max(0, anchor) / size), pages - 1);
  return { page, pages, offset: page * size, end: Math.min((page + 1) * size, total) };
}
