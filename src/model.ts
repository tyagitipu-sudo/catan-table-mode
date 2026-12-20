// Table mode: a projector board for in-person games.
//
// Everything in this file is pure (no DOM, no React) so it can be tested with
// `npm test`. src/TableApp.tsx renders this state and stores it in
// localStorage so a second "projector" window can mirror it.

export type Resource = "wood" | "brick" | "wool" | "wheat" | "ore";
export type Terrain = Resource | "desert";
export type BoardSize = "standard" | "large";

export const RESOURCES: Resource[] = ["wood", "brick", "wool", "wheat", "ore"];

export const RESOURCE_LABEL: Record<Resource, string> = {
    wood: "Lumber",
    brick: "Brick",
    wool: "Wool",
    wheat: "Grain",
    ore: "Ore",
};

/** Physical piece colours: the base game's four plus the 5-6 extension's two. */
export const PIECE_COLORS: { name: string; hex: string }[] = [
    { name: "Red", hex: "#d7263d" },
    { name: "Blue", hex: "#1e6fd9" },
    { name: "White", hex: "#f2f2f2" },
    { name: "Orange", hex: "#f28c28" },
    { name: "Green", hex: "#2e9e44" },
    { name: "Brown", hex: "#8b5a2b" },
];

/** Circumradius of one hex in board units. */
export const HEX_SIZE = 100;
const SQRT3 = Math.sqrt(3);
export const HEX_WIDTH = SQRT3 * HEX_SIZE;

export interface Point {
    x: number;
    y: number;
}

export interface Hex extends Point {
    id: number;
    terrain: Terrain;
    number: number | null;
    /** Keys into Board.vertices, clockwise from the top corner. */
    vertices: string[];
}

export interface Port extends Point {
    type: Resource | "any";
    a: Point;
    b: Point;
}

export interface Board {
    size: BoardSize;
    hexes: Hex[];
    /** Sea hexes around the island, for drawing only. */
    sea: Point[];
    vertices: Record<string, Point>;
    ports: Port[];
}

export interface TablePlayer {
    name: string;
    color: string;
}

export interface Building {
    owner: number;
    city: boolean;
}

export type Gains = Record<number, Partial<Record<Resource, number>>>;

export interface RollEntry {
    kind: "roll";
    id: number;
    roller: number;
    dice: [number, number] | null;
    total: number;
    gains: Gains;
    /** Hexes whose number came up. */
    hexes: number[];
    /** Hex blocked by the robber on this roll, if it matched. */
    blocked: number | null;
}

export type SpendKind = "road" | "settlement" | "city" | "devcard";

export interface SpendEntry {
    kind: "spend";
    id: number;
    player: number;
    what: SpendKind;
}

export type LogEntry = RollEntry | SpendEntry;

export interface TableState {
    version: 1;
    board: Board;
    players: TablePlayer[];
    buildings: Record<string, Building>;
    robber: number;
    log: LogEntry[];
    /** Index of the player whose roll is next. */
    nextRoller: number;
    /** True after a 7 until the robber is moved. */
    robberPending: boolean;
    nextId: number;
}

export const COSTS: Record<SpendKind, Partial<Record<Resource, number>>> = {
    road: { wood: 1, brick: 1 },
    settlement: { wood: 1, brick: 1, wool: 1, wheat: 1 },
    city: { wheat: 2, ore: 3 },
    devcard: { wool: 1, wheat: 1, ore: 1 },
};

export const SPEND_LABEL: Record<SpendKind, string> = {
    road: "Road",
    settlement: "Settlement",
    city: "City",
    devcard: "Development card",
};

export const PIPS: Record<number, number> = {
    2: 1,
    3: 2,
    4: 3,
    5: 4,
    6: 5,
    8: 5,
    9: 4,
    10: 3,
    11: 2,
    12: 1,
};

interface BoardSpec {
    rows: number[];
    terrain: Record<Terrain, number>;
    numbers: number[];
    ports: (Resource | "any")[];
}

const SPECS: Record<BoardSize, BoardSpec> = {
    standard: {
        rows: [3, 4, 5, 4, 3],
        terrain: { wood: 4, brick: 3, wool: 4, wheat: 4, ore: 3, desert: 1 },
        numbers: [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12],
        ports: ["any", "any", "any", "any", "wood", "brick", "wool", "wheat", "ore"],
    },
    large: {
        rows: [3, 4, 5, 6, 5, 4, 3],
        terrain: { wood: 6, brick: 5, wool: 6, wheat: 6, ore: 5, desert: 2 },
        numbers: [
            2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6, 8, 8, 8, 9, 9, 9, 10, 10,
            10, 11, 11, 11, 12, 12,
        ],
        ports: [
            "any", "any", "any", "any", "any",
            "wood", "brick", "wool", "wool", "wheat", "ore",
        ],
    },
};

export function boardSizeForPlayers(count: number): BoardSize {
    return count > 4 ? "large" : "standard";
}

export type Rng = () => number;

function shuffle<T>(items: T[], rng: Rng): T[] {
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

export function pointKey(p: Point): string {
    return `${Math.round(p.x)},${Math.round(p.y)}`;
}

/** Corners of a pointy-top hex, clockwise from the top. */
export function hexCorners(c: Point, size = HEX_SIZE): Point[] {
    const out: Point[] = [];
    for (let k = 0; k < 6; k++) {
        const a = ((-90 + 60 * k) * Math.PI) / 180;
        out.push({ x: c.x + size * Math.cos(a), y: c.y + size * Math.sin(a) });
    }
    return out;
}

function areNeighbours(a: Point, b: Point): boolean {
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    return Math.abs(d - HEX_WIDTH) < 1;
}

export function neighbours(board: Board, hexId: number): number[] {
    const h = board.hexes[hexId];
    return board.hexes.filter((o) => o.id !== hexId && areNeighbours(h, o)).map((o) => o.id);
}

function redNumbersTouch(hexes: Hex[]): boolean {
    const red = hexes.filter((h) => h.number === 6 || h.number === 8);
    for (let i = 0; i < red.length; i++) {
        for (let j = i + 1; j < red.length; j++) {
            if (areNeighbours(red[i], red[j])) {
                return true;
            }
        }
    }
    return false;
}

/**
 * Builds a random board. Number tokens are re-dealt until no 6 or 8 sit next
 * to each other, a common table rule that keeps the board fair.
 */
export function generateBoard(size: BoardSize, rng: Rng = Math.random): Board {
    const spec = SPECS[size];
    const centres: Point[] = [];
    const n = spec.rows.length;
    spec.rows.forEach((len, r) => {
        for (let i = 0; i < len; i++) {
            centres.push({
                x: (i - (len - 1) / 2) * HEX_WIDTH,
                y: (r - (n - 1) / 2) * 1.5 * HEX_SIZE,
            });
        }
    });

    const terrainBag: Terrain[] = [];
    (Object.keys(spec.terrain) as Terrain[]).forEach((t) => {
        for (let i = 0; i < spec.terrain[t]; i++) terrainBag.push(t);
    });

    const vertices: Record<string, Point> = {};
    let hexes: Hex[] = [];
    for (let attempt = 0; attempt < 500; attempt++) {
        const terrain = shuffle(terrainBag, rng);
        const numbers = shuffle(spec.numbers, rng);
        let ni = 0;
        hexes = centres.map((c, id) => {
            const corners = hexCorners(c);
            const keys = corners.map((p) => {
                const k = pointKey(p);
                vertices[k] = { x: Math.round(p.x), y: Math.round(p.y) };
                return k;
            });
            return {
                id,
                x: c.x,
                y: c.y,
                terrain: terrain[id],
                number: terrain[id] === "desert" ? null : numbers[ni++],
                vertices: keys,
            };
        });
        if (!redNumbersTouch(hexes)) break;
    }

    // Sea ring: every neighbour position of a land hex that is not land.
    const sea: Point[] = [];
    const seen = new Set(hexes.map((h) => pointKey(h)));
    for (const h of hexes) {
        for (let k = 0; k < 6; k++) {
            const a = ((60 * k) * Math.PI) / 180;
            const p = { x: h.x + HEX_WIDTH * Math.cos(a), y: h.y + HEX_WIDTH * Math.sin(a) };
            const key = pointKey(p);
            if (!seen.has(key)) {
                seen.add(key);
                sea.push(p);
            }
        }
    }

    // Coastal edges: edges that belong to exactly one land hex.
    const edgeCount = new Map<string, { a: string; b: string; hex: Hex; n: number }>();
    for (const h of hexes) {
        for (let k = 0; k < 6; k++) {
            const a = h.vertices[k];
            const b = h.vertices[(k + 1) % 6];
            const key = [a, b].sort().join("|");
            const prev = edgeCount.get(key);
            edgeCount.set(key, { a, b, hex: h, n: (prev?.n || 0) + 1 });
        }
    }
    const coast = Array.from(edgeCount.values())
        .filter((e) => e.n === 1)
        .map((e) => {
            const A = vertices[e.a];
            const B = vertices[e.b];
            const mid = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
            return { A, B, mid, hex: e.hex, angle: Math.atan2(mid.y, mid.x) };
        })
        .sort((p, q) => p.angle - q.angle);

    const portTypes = shuffle(spec.ports, rng);
    const step = coast.length / portTypes.length;
    const offset = Math.floor(rng() * coast.length);
    const ports: Port[] = portTypes.map((type, i) => {
        const e = coast[(offset + Math.round(i * step)) % coast.length];
        const dx = e.mid.x - e.hex.x;
        const dy = e.mid.y - e.hex.y;
        const len = Math.hypot(dx, dy);
        const push = HEX_SIZE * 0.55;
        return {
            type,
            x: e.mid.x + (dx / len) * push,
            y: e.mid.y + (dy / len) * push,
            a: e.A,
            b: e.B,
        };
    });

    return { size, hexes, sea, vertices, ports };
}

export function newGame(
    players: TablePlayer[],
    size: BoardSize = boardSizeForPlayers(players.length),
    rng: Rng = Math.random,
): TableState {
    const board = generateBoard(size, rng);
    const desert = board.hexes.find((h) => h.terrain === "desert");
    return {
        version: 1,
        board,
        players,
        buildings: {},
        robber: desert ? desert.id : 0,
        log: [],
        nextRoller: 0,
        robberPending: false,
        nextId: 1,
    };
}

/** What a roll produces for each player, honouring the robber. */
export function production(
    board: Board,
    buildings: Record<string, Building>,
    robber: number,
    total: number,
): { gains: Gains; hexes: number[]; blocked: number | null } {
    const gains: Gains = {};
    const hexes: number[] = [];
    let blocked: number | null = null;
    for (const h of board.hexes) {
        if (h.number !== total) continue;
        hexes.push(h.id);
        if (h.id === robber) {
            blocked = h.id;
            continue;
        }
        if (h.terrain === "desert") continue;
        const res = h.terrain;
        for (const v of h.vertices) {
            const b = buildings[v];
            if (!b) continue;
            const g = (gains[b.owner] = gains[b.owner] || {});
            g[res] = (g[res] || 0) + (b.city ? 2 : 1);
        }
    }
    return { gains, hexes, blocked };
}

export function rollDice(rng: Rng = Math.random): [number, number] {
    return [1 + Math.floor(rng() * 6), 1 + Math.floor(rng() * 6)];
}

/** Records a roll for the next roller. `dice` is null for a hand-entered total. */
export function applyRoll(
    state: TableState,
    total: number,
    dice: [number, number] | null,
): TableState {
    if (total < 2 || total > 12) return state;
    const { gains, hexes, blocked } =
        total === 7
            ? { gains: {}, hexes: [], blocked: null }
            : production(state.board, state.buildings, state.robber, total);
    const entry: RollEntry = {
        kind: "roll",
        id: state.nextId,
        roller: state.nextRoller,
        dice,
        total,
        gains,
        hexes,
        blocked,
    };
    return {
        ...state,
        log: [...state.log, entry],
        nextRoller: (state.nextRoller + 1) % state.players.length,
        robberPending: total === 7,
        nextId: state.nextId + 1,
    };
}

/** Removes the newest roll (and anything logged after it). */
export function undoLastRoll(state: TableState): TableState {
    let idx = -1;
    for (let i = state.log.length - 1; i >= 0; i--) {
        if (state.log[i].kind === "roll") {
            idx = i;
            break;
        }
    }
    if (idx < 0) return state;
    const roll = state.log[idx] as RollEntry;
    return {
        ...state,
        log: state.log.slice(0, idx),
        nextRoller: roll.roller,
        robberPending: false,
    };
}

export function lastRoll(state: TableState): RollEntry | null {
    for (let i = state.log.length - 1; i >= 0; i--) {
        const e = state.log[i];
        if (e.kind === "roll") return e;
    }
    return null;
}

export function gameStarted(state: TableState): boolean {
    return state.log.some((e) => e.kind === "roll");
}

export function moveRobber(state: TableState, hexId: number): TableState {
    if (!state.board.hexes[hexId]) return state;
    return { ...state, robber: hexId, robberPending: false };
}

export function logSpend(state: TableState, player: number, what: SpendKind): TableState {
    const entry: SpendEntry = { kind: "spend", id: state.nextId, player, what };
    return { ...state, log: [...state.log, entry], nextId: state.nextId + 1 };
}

/**
 * Clicking a corner while placing pieces cycles it:
 * empty -> settlement -> city -> empty. A corner owned by someone else
 * becomes the selected player's settlement. Once the first roll is made,
 * new settlements and cities are logged as spending; placements before
 * that are the free starting setup.
 */
export function cycleBuilding(state: TableState, vertex: string, player: number): TableState {
    if (!state.board.vertices[vertex]) return state;
    const buildings = { ...state.buildings };
    const cur = buildings[vertex];
    let spent: SpendKind | null = null;
    if (!cur || cur.owner !== player) {
        buildings[vertex] = { owner: player, city: false };
        spent = "settlement";
    } else if (!cur.city) {
        buildings[vertex] = { owner: player, city: true };
        spent = "city";
    } else {
        delete buildings[vertex];
    }
    let next: TableState = { ...state, buildings };
    if (spent && gameStarted(state)) {
        next = logSpend(next, player, spent);
    }
    return next;
}

export interface PlayerTotals {
    gained: Record<Resource, number>;
    spent: Record<Resource, number>;
    builds: Record<SpendKind, number>;
}

function emptyRes(): Record<Resource, number> {
    return { wood: 0, brick: 0, wool: 0, wheat: 0, ore: 0 };
}

export function totals(state: TableState): PlayerTotals[] {
    const out: PlayerTotals[] = state.players.map(() => ({
        gained: emptyRes(),
        spent: emptyRes(),
        builds: { road: 0, settlement: 0, city: 0, devcard: 0 },
    }));
    for (const e of state.log) {
        if (e.kind === "roll") {
            for (const [p, g] of Object.entries(e.gains)) {
                const t = out[Number(p)];
                if (!t) continue;
                for (const r of RESOURCES) t.gained[r] += g[r] || 0;
            }
        } else {
            const t = out[e.player];
            if (!t) continue;
            t.builds[e.what]++;
            const cost = COSTS[e.what];
            for (const r of RESOURCES) t.spent[r] += cost[r] || 0;
        }
    }
    return out;
}

/* ------------------------------------------------------------------ */
/* Keyboard setup                                                      */
/* ------------------------------------------------------------------ */

export function defaultPlayers(count: number): TablePlayer[] {
    return PIECE_COLORS.slice(0, Math.max(3, Math.min(6, count))).map((c) => ({ name: c.name, color: c.hex }));
}

/**
 * Changes the number of players, keeping the existing players (names and
 * colours) and adding unused piece colours. The board follows the count:
 * standard for 3-4, the 30-hex board for 5-6. A new board is dealt only when
 * the size changes.
 */
export function withPlayerCount(state: TableState, count: number, rng: Rng = Math.random): TableState {
    count = Math.max(3, Math.min(6, count));
    const players = state.players.slice(0, count);
    for (const c of PIECE_COLORS) {
        if (players.length >= count) break;
        if (!players.some((p) => p.color === c.hex)) players.push({ name: c.name, color: c.hex });
    }
    const size = boardSizeForPlayers(count);
    if (size !== state.board.size) {
        return { ...newGame(players, size, rng), nextRoller: 0 };
    }
    return { ...state, players, nextRoller: state.nextRoller % count };
}

/* ------------------------------------------------------------------ */
/* Robber codes: resource letter + number, e.g. W6 = wheat six          */
/* ------------------------------------------------------------------ */

/** Letter typed for each terrain. W is wheat, so wool is S (sheep) and wood is L (lumber). */
export const TERRAIN_KEY: Record<Terrain, string> = {
    wheat: "W",
    wood: "L",
    brick: "B",
    wool: "S",
    ore: "O",
    desert: "D",
};

/** Extra letters accepted: G for grain, T for timber. */
const KEY_ALIASES: Record<string, Terrain> = { G: "wheat", T: "wood" };

export function terrainForKey(key: string): Terrain | null {
    const k = key.toUpperCase();
    if (KEY_ALIASES[k]) return KEY_ALIASES[k];
    const hit = (Object.keys(TERRAIN_KEY) as Terrain[]).find((t) => TERRAIN_KEY[t] === k);
    return hit || null;
}

export type RobberCodeResult =
    | { status: "empty" }
    /** More keys needed, e.g. "W" or "W1". */
    | { status: "partial"; terrain: Terrain }
    /** No such hex (wrong letter, or that resource has no such number). */
    | { status: "none"; terrain: Terrain | null; number: number | null }
    /** One or more hexes match; more than one means a second key picks. */
    | { status: "match"; hexes: number[] };

/**
 * Reads a robber code such as "W6", "o10" or "D". The hex the robber is on
 * now is left out, since the robber has to move. Numbers 10-12 need both
 * digits; "1" alone waits for the second.
 */
export function matchRobberCode(board: Board, code: string, robber: number): RobberCodeResult {
    const c = code.trim().toUpperCase();
    if (!c) return { status: "empty" };
    const terrain = terrainForKey(c[0]);
    if (!terrain) return { status: "none", terrain: null, number: null };
    const rest = c.slice(1);
    const pick = (fn: (h: Hex) => boolean) =>
        board.hexes.filter((h) => h.terrain === terrain && h.id !== robber && fn(h)).map((h) => h.id);
    if (terrain === "desert") {
        const hexes = pick(() => true);
        return hexes.length ? { status: "match", hexes } : { status: "none", terrain, number: null };
    }
    if (!rest || rest === "1") return { status: "partial", terrain };
    if (!/^\d{1,2}$/.test(rest)) return { status: "none", terrain, number: null };
    const n = Number(rest);
    const hexes = pick((h) => h.number === n);
    return hexes.length ? { status: "match", hexes } : { status: "none", terrain, number: n };
}

/** Short name of a hex for the screen, e.g. "Grain 6". */
export function hexLabel(h: Hex): string {
    const name = h.terrain === "desert" ? "Desert" : RESOURCE_LABEL[h.terrain];
    return h.number === null ? name : `${name} ${h.number}`;
}

export function isTableState(v: unknown): v is TableState {
    const s = v as TableState;
    return (
        !!s &&
        s.version === 1 &&
        !!s.board &&
        Array.isArray(s.board.hexes) &&
        Array.isArray(s.players) &&
        Array.isArray(s.log)
    );
}
