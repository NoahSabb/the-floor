import type { FloorData } from "../data";

/**
 * The rules of the floor grid, shared by the two screens.
 *
 * The projector shows the floor to the room and the presenter shows it to the
 * host, who picks who challenges who. Both have to agree on the layout and on
 * which tiles can be challenged, so that logic lives here rather than in
 * either page.
 */

/** The floor is four tiles wide until it would need more than nine rows. */
const MIN_COLS = 4;
const MAX_ROWS = 9;

export const columnsFor = (tileCount: number): number =>
  Math.max(MIN_COLS, Math.ceil(tileCount / MAX_ROWS));

export const isSamePiece = (
  a: FloorData | undefined,
  b: FloorData | undefined
): boolean =>
  a != null && b != null && a.person === b.person && a.category === b.category;

/** `saved` if it names a tile that is on this floor, otherwise nothing. */
export const pieceOnFloor = (
  pieces: ReadonlyArray<FloorData>,
  saved: FloorData | undefined
): FloorData | undefined =>
  pieces.some((piece) => isSamePiece(piece, saved)) ? saved : undefined;

/**
 * The categories the selected player can challenge: those of every other
 * player with a tile directly above, below, left or right of any tile in the
 * selected player's territory.
 */
export const challengeableCategories = (
  pieces: ReadonlyArray<FloorData>,
  selected: FloorData | undefined,
  cols: number
): string[] => {
  if (!selected) return [];

  const categories = new Set<string>();

  pieces.forEach((piece, index) => {
    if (!isSamePiece(piece, selected)) return;

    const adjacent: number[] = [];
    if (index >= cols) adjacent.push(index - cols);
    if (index < pieces.length - cols) adjacent.push(index + cols);
    if (index % cols !== 0) adjacent.push(index - 1);
    if (index % cols !== cols - 1) adjacent.push(index + 1);

    for (const neighbour of adjacent) {
      const other = pieces[neighbour];
      if (!other || other.person === selected.person) continue;
      if (other.category === selected.category) continue;
      categories.add(other.category);
    }
  });

  return [...categories];
};
