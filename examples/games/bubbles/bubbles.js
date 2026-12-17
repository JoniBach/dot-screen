/**
 * A bubble shooter, as rules alone: no drawing and no clock, so it can be
 * tested.
 *
 * The bubbles sit in rows like a honeycomb: every other row is set half a
 * bubble to the right. A bubble shot into the pack sticks where it lands;
 * three or more of one colour touching are popped, and any left hanging
 * with no way up to the top row fall. New rows come in at the top and push
 * the pack down.
 *
 *   const board = createBoard({ across: 14, colours: 5 });
 *   board.addRow();                       // a new row at the top
 *   board.place(row, col, colour);        // -> { popped: [...], fell: [...] }
 *   board.rows                            // [[colour or null, ...], ...] top row first
 */
export const SIZE = 7; // dots across a bubble
export const DROP = 6; // dots from one row down to the next
export const LEAN = 3; // dots a leaning row is set to the right

export function createBoard({ across, colours = 5, random = Math.random }) {
  const board = {
    across,
    colours,
    rows: [],
    lean: 0, // 1 when the top row is one that leans
    leans,
    centre,
    neighbours,
    addRow,
    place,
    nearestGap,
    lowest,
    colourInPlay,
    get count() {
      return board.rows.reduce((sum, row) => sum + row.filter((cell) => cell !== null).length, 0);
    },
  };
  return board;

  /** Whether a row is one of those set half a bubble to the right. */
  function leans(row) {
    return (row + board.lean) % 2 === 1;
  }

  /** The middle of a cell, in dots from the board's top left corner. */
  function centre(row, col) {
    return { x: (leans(row) ? LEAN : 0) + col * SIZE + SIZE / 2, y: row * DROP + SIZE / 2 };
  }

  /** The cells that touch a cell: two beside it, two above and two below. */
  function neighbours(row, col) {
    const side = leans(row) ? 0 : -1;
    return [
      [row, col - 1], [row, col + 1],
      [row - 1, col + side], [row - 1, col + side + 1],
      [row + 1, col + side], [row + 1, col + side + 1],
    ].filter(([r, c]) => r >= 0 && c >= 0 && c < across);
  }

  /** What is in a cell: a colour, or null. */
  function at(row, col) {
    return board.rows[row]?.[col] ?? null;
  }

  /** Push the pack down a row and fill the new top row. */
  function addRow(row = Array.from({ length: across }, () => Math.floor(random() * colours))) {
    board.rows.unshift(row.slice(0, across));
    board.lean ^= 1; // the rows already there keep their lean; the new one has the other
    return board.rows[0];
  }

  /** The empty cell nearest a place (in dots) that touches a bubble or is in the top row. */
  function nearestGap(x, y) {
    const about = Math.round((y - SIZE / 2) / DROP);
    let best = null;
    for (let row = Math.max(0, about - 2); row <= about + 2; row++) {
      for (let col = 0; col < across; col++) {
        if (at(row, col) !== null) continue;
        if (row > 0 && !neighbours(row, col).some(([r, c]) => at(r, c) !== null)) continue;
        const middle = centre(row, col);
        const far = (middle.x - x) ** 2 + (middle.y - y) ** 2;
        if (!best || far < best.far) best = { row, col, far };
      }
    }
    return best && { row: best.row, col: best.col };
  }

  /** Every cell joined to a start cell through cells that pass a test. */
  function joined(starts, test) {
    const seen = new Set();
    const found = [];
    const queue = [...starts];
    while (queue.length) {
      const [row, col] = queue.pop();
      const key = row * across + col;
      if (seen.has(key) || at(row, col) === null || !test(at(row, col))) continue;
      seen.add(key);
      found.push([row, col]);
      queue.push(...neighbours(row, col));
    }
    return found;
  }

  /**
   * Put a bubble in a cell. Three or more of its colour touching are popped,
   * and then whatever no longer hangs from the top row falls.
   */
  function place(row, col, colour) {
    while (board.rows.length <= row) board.rows.push(Array(across).fill(null));
    board.rows[row][col] = colour;
    const group = joined([[row, col]], (cell) => cell === colour);
    const popped = group.length >= 3 ? group.map(([r, c]) => ({ row: r, col: c, colour })) : [];
    for (const { row: r, col: c } of popped) board.rows[r][c] = null;

    const fell = [];
    if (popped.length) {
      const top = Array.from({ length: across }, (_, c) => [0, c]);
      const held = new Set(joined(top, () => true).map(([r, c]) => r * across + c));
      board.rows.forEach((cells, r) => {
        cells.forEach((cell, c) => {
          if (cell === null || held.has(r * across + c)) return;
          fell.push({ row: r, col: c, colour: cell });
          cells[c] = null;
        });
      });
    }
    while (board.rows.length && board.rows[board.rows.length - 1].every((cell) => cell === null)) board.rows.pop();
    return { popped, fell };
  }

  /** The lowest row with a bubble in it, or -1. */
  function lowest() {
    return board.rows.length - 1;
  }

  /** A colour that is on the board, so that every shot can be of use. */
  function colourInPlay() {
    const present = [...new Set(board.rows.flat().filter((cell) => cell !== null))];
    return present.length ? present[Math.floor(random() * present.length)] : Math.floor(random() * colours);
  }
}
