/**
 * Snake, as rules alone: no drawing and no clock, so it can be tested.
 *
 *   const game = createGame({ cols: 20, rows: 15 });
 *   game.turn('up');      // asked for now, taken at the next step
 *   game.step();          // move one cell; returns 'moved', 'ate' or 'dead'
 *   game.snake            // [{ x, y }, ...] head first
 *   game.food, game.score, game.over
 */
export const DIRECTIONS = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

export function createGame({ cols, rows, random = Math.random, length = 4 }) {
  const y = Math.floor(rows / 2);
  const head = Math.max(length, Math.floor(cols / 3));
  const game = {
    cols,
    rows,
    snake: Array.from({ length }, (_, i) => ({ x: head - i, y })),
    direction: 'right',
    queue: [], // turns asked for and not yet taken
    food: null,
    score: 0,
    over: false,
    turn,
    step,
  };
  game.food = place();
  return game;

  /** Somewhere the snake is not; null when the board is full. */
  function place() {
    const free = [];
    for (let fy = 0; fy < rows; fy++) {
      for (let fx = 0; fx < cols; fx++) {
        if (!game.snake.some((part) => part.x === fx && part.y === fy)) free.push({ x: fx, y: fy });
      }
    }
    return free.length ? free[Math.floor(random() * free.length)] : null;
  }

  /** Ask to turn. Two quick turns are both kept; a turn straight back is not. */
  function turn(name) {
    if (!DIRECTIONS[name] || game.queue.length >= 2) return false;
    const last = game.queue[game.queue.length - 1] ?? game.direction;
    const a = DIRECTIONS[last];
    const b = DIRECTIONS[name];
    if (last === name || (a.x + b.x === 0 && a.y + b.y === 0)) return false;
    game.queue.push(name);
    return true;
  }

  function step() {
    if (game.over) return 'dead';
    if (game.queue.length) game.direction = game.queue.shift();
    const way = DIRECTIONS[game.direction];
    const next = { x: game.snake[0].x + way.x, y: game.snake[0].y + way.y };
    const eats = game.food && next.x === game.food.x && next.y === game.food.y;
    // The tail moves out of the way unless the snake is growing.
    const body = eats ? game.snake : game.snake.slice(0, -1);
    const hits =
      next.x < 0 || next.y < 0 || next.x >= cols || next.y >= rows ||
      body.some((part) => part.x === next.x && part.y === next.y);
    if (hits) {
      game.over = true;
      return 'dead';
    }
    game.snake.unshift(next);
    if (!eats) {
      game.snake.pop();
      return 'moved';
    }
    game.score++;
    game.food = place();
    if (!game.food) game.over = true; // the board is full: there is nothing left to eat
    return 'ate';
  }
}
