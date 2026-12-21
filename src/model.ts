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
    /** Which map this is: a premade id, or "custom" for a loaded map file. */
    map: string;
    /** Human name shown on screen. */
    mapName: string;
    /** The layout it was dealt from, so "new board" can deal the same map again. */
    layout: MapDef;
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
    /** Show the dice stats chart on the board (D). Saved with the game so the projector window shows it too. */
    showStats?: boolean;
    /** Start-of-game roll for who places first (absent when not in use). */
    placement?: Placement;
    /**
     * Fog of war: hexes still hidden, hex id -> the letter written on the fog.
     * Absent means no fog; an empty object means everything has been revealed.
     */
    fog?: Record<number, string>;
}

export interface PlacementRoll {
    /** Unique id from TableState.nextId (shared with the log), so the dice animation can tell rolls apart. */
    id: number;
    player: number;
    /** Null for a hand-entered total. */
    dice: [number, number] | null;
    total: number;
}

/** The start-of-game roll for placement order. Everything else is derived by placementStatus. */
export interface Placement {
    /** The player who rolls first (turn order goes on from there). */
    start: number;
    rolls: PlacementRoll[];
}

export interface PlacementStatus {
    /** 0 for the first round; 1, 2... for tie-break re-rolls. */
    round: number;
    /** Who rolls in the current round, in order. */
    contenders: number[];
    /** The player to roll next, or null once the order is decided. */
    next: number | null;
    /** Each round's rolls so far: player -> total. */
    rounds: Record<number, number>[];
    /** When the last full round tied at the top: the tied players and their total. */
    tie: { players: number[]; total: number } | null;
    /** Placement order for the first settlements (clockwise from the winner), once decided. The second round is this reversed. */
    order: number[] | null;
}

/** Replays the placement rolls: each round every contender rolls once; ties at the top re-roll among themselves. */
export function placementStatus(playerCount: number, p: Placement): PlacementStatus {
    const clockwise = (from: number) => Array.from({ length: playerCount }, (_, i) => (from + i) % playerCount);
    let contenders = clockwise(p.start);
    const rounds: Record<number, number>[] = [{}];
    let tie: PlacementStatus["tie"] = null;
    let at = 0;
    for (const r of p.rolls) {
        rounds[rounds.length - 1][r.player] = r.total;
        at++;
        if (at < contenders.length) continue;
        // Round complete.
        const round = rounds[rounds.length - 1];
        const best = Math.max(...contenders.map((c) => round[c]));
        const top = contenders.filter((c) => round[c] === best);
        if (top.length === 1) {
            return { round: rounds.length - 1, contenders, next: null, rounds, tie, order: clockwise(top[0]) };
        }
        tie = { players: top, total: best };
        contenders = top;
        rounds.push({});
        at = 0;
    }
    return { round: rounds.length - 1, contenders, next: contenders[at], rounds, tie, order: null };
}

/** Starts the placement roll. Only before the game's first roll; begins with the player whose roll is next. */
export function startPlacement(state: TableState): TableState {
    if (gameStarted(state)) return state;
    return { ...state, placement: { start: state.nextRoller, rolls: [] } };
}

export function cancelPlacement(state: TableState): TableState {
    const { placement: _drop, ...rest } = state;
    return rest;
}

/** Records the next placement roll. Once the order is decided, the winner becomes the first to roll in the game. */
export function placementRoll(state: TableState, total: number, dice: [number, number] | null): TableState {
    const p = state.placement;
    if (!p || total < 2 || total > 12) return state;
    const before = placementStatus(state.players.length, p);
    if (before.next === null) return state;
    const placement: Placement = { ...p, rolls: [...p.rolls, { id: state.nextId, player: before.next, dice, total }] };
    const after = placementStatus(state.players.length, placement);
    return {
        ...state,
        placement,
        nextId: state.nextId + 1,
        nextRoller: after.order ? after.order[0] : state.nextRoller,
    };
}

/** Removes the newest placement roll (the roll order pointer goes back to where it was). */
export function undoPlacementRoll(state: TableState): TableState {
    const p = state.placement;
    if (!p || p.rolls.length === 0) return state;
    return { ...state, placement: { ...p, rolls: p.rolls.slice(0, -1) }, nextRoller: p.start };
}

/** The newest placement roll, while placement is shown (before the game's first roll). */
export function lastPlacementRoll(state: TableState): PlacementRoll | null {
    const p = state.placement;
    if (!p || gameStarted(state) || p.rolls.length === 0) return null;
    return p.rolls[p.rolls.length - 1];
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

/* ------------------------------------------------------------------ */
/* Maps: a map is a set of hex cells in axial coordinates (q, r).       */
/* Any shape works, including holes. Premade maps and loaded JSON maps  */
/* use the same format.                                                 */
/* ------------------------------------------------------------------ */

/** One hex. Terrain and number are optional: unset ones are dealt at random. */
export interface MapCell {
    q: number;
    r: number;
    terrain?: Terrain;
    number?: number | null;
}

export interface MapDef {
    id: string;
    name: string;
    size: BoardSize;
    cells: MapCell[];
    /** How many of each terrain to deal into cells without a fixed terrain. */
    terrain: Partial<Record<Terrain, number>>;
    /** Number tokens to deal into cells without a fixed number. */
    numbers: number[];
    /** Harbors, placed around the coast in a shuffled order. */
    ports: (Resource | "any")[];
}

const MAX_CELLS = 60;

/** Axial cells for a centred row layout (rows of hexes, top to bottom). */
function cellsFromRows(rows: number[]): MapCell[] {
    const cells: MapCell[] = [];
    const n = rows.length;
    rows.forEach((len, row) => {
        const r = row - Math.floor((n - 1) / 2);
        for (let i = 0; i < len; i++) {
            // Column offset of this hex, in whole hexes, so that rows stay centred.
            const x = i - (len - 1) / 2;
            const q = Math.round(x - r / 2);
            cells.push({ q, r });
        }
    });
    return cells;
}

/** A hexagonal patch of cells with the given radius around (cq, cr). */
function hexDisc(cq: number, cr: number, radius: number, skipCentre = false): MapCell[] {
    const cells: MapCell[] = [];
    for (let q = -radius; q <= radius; q++) {
        for (let r = -radius; r <= radius; r++) {
            if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) > radius) continue;
            if (skipCentre && q === 0 && r === 0) continue;
            cells.push({ q: cq + q, r: cr + r });
        }
    }
    return cells;
}

function shifted(cells: MapCell[], dq: number, dr: number): MapCell[] {
    return cells.map((c) => ({ q: c.q + dq, r: c.r + dr }));
}

/** The 18 tokens of a standard board, then the common numbers again, for maps with more land. */
function tokens(count: number): number[] {
    const base = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];
    const extra = [6, 8, 5, 9, 4, 10, 3, 11];
    const out = base.slice(0, count);
    for (let i = 0; out.length < count; i++) out.push(extra[i % extra.length]);
    return out.sort((a, b) => a - b);
}

const SIX_WAYS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const NINE_PORTS: (Resource | "any")[] = ["any", "any", "any", "any", "wood", "brick", "wool", "wheat", "ore"];

const PREMADE: Record<string, MapDef> = {
    standard: {
        id: "standard",
        name: "Standard board (19 hexes)",
        size: "standard",
        cells: cellsFromRows([3, 4, 5, 4, 3]),
        terrain: { wood: 4, brick: 3, wool: 4, wheat: 4, ore: 3, desert: 1 },
        numbers: [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12],
        ports: ["any", "any", "any", "any", "wood", "brick", "wool", "wheat", "ore"],
    },
    large: {
        id: "large",
        name: "5-6 player board (30 hexes)",
        size: "large",
        cells: cellsFromRows([3, 4, 5, 6, 5, 4, 3]),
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
    "small-island": {
        id: "small-island",
        name: "Small island (7 hexes, 3-4 players)",
        size: "standard",
        cells: [
            { q: 0, r: 0 },
            { q: 1, r: 0 },
            { q: 1, r: -1 },
            { q: 0, r: -1 },
            { q: -1, r: 0 },
            { q: -1, r: 1 },
            { q: 0, r: 1 },
        ],
        terrain: { wood: 2, brick: 1, wheat: 2, ore: 1, desert: 1 },
        numbers: [3, 4, 5, 9, 10, 11],
        ports: ["any", "any", "wheat"],
    },
    ring: {
        id: "ring",
        name: "Ring of islands (12 hexes around a lake)",
        size: "large",
        // Every hex 2 steps from the centre, so the middle is open water.
        cells: [
            { q: 2, r: 0 }, { q: 2, r: -1 }, { q: 2, r: -2 }, { q: 1, r: -2 }, { q: 0, r: -2 }, { q: -1, r: -1 },
            { q: -2, r: 0 }, { q: -2, r: 1 }, { q: -2, r: 2 }, { q: -1, r: 2 }, { q: 0, r: 2 }, { q: 1, r: 1 },
        ],
        terrain: { wood: 3, brick: 2, wool: 2, wheat: 3, ore: 1, desert: 1 },
        numbers: [2, 3, 4, 4, 5, 6, 8, 9, 10, 11, 12],
        ports: ["any", "any", "any", "wood", "brick", "wheat"],
    },
    snowflake: {
        id: "snowflake",
        name: "Snowflake (19 hexes, six arms)",
        size: "standard",
        cells: [
            ...hexDisc(0, 0, 1),
            ...SIX_WAYS.map(([q, r]) => ({ q: q * 2, r: r * 2 })),
            ...SIX_WAYS.map(([q, r]) => ({ q: q * 3, r: r * 3 })),
        ],
        terrain: { wood: 4, brick: 3, wool: 4, wheat: 4, ore: 3, desert: 1 },
        numbers: tokens(18),
        ports: NINE_PORTS,
    },
    "crater-lake": {
        id: "crater-lake",
        name: "Crater lake (18 hexes round a lake)",
        size: "standard",
        cells: hexDisc(0, 0, 2, true),
        terrain: { wood: 4, brick: 3, wool: 4, wheat: 4, ore: 3 },
        numbers: tokens(18),
        ports: NINE_PORTS,
    },
    hourglass: {
        id: "hourglass",
        name: "Hourglass (21 hexes)",
        size: "large",
        cells: cellsFromRows([5, 4, 3, 4, 5]),
        terrain: { wood: 5, brick: 4, wool: 4, wheat: 4, ore: 3, desert: 1 },
        numbers: tokens(20),
        ports: NINE_PORTS,
    },
    "twin-islands": {
        id: "twin-islands",
        name: "Twin islands (20 hexes, one-hex channel)",
        size: "large",
        cells: [...shifted(cellsFromRows([3, 4, 3]), -2, 0), ...shifted(cellsFromRows([3, 4, 3]), 2, 1)],
        terrain: { wood: 4, brick: 4, wool: 4, wheat: 4, ore: 3, desert: 1 },
        numbers: tokens(19),
        ports: [...NINE_PORTS, "any", "wool"],
    },
    "four-islands": {
        id: "four-islands",
        name: "Four islands (28 hexes, 5-6 players)",
        size: "large",
        cells: [[-3, 0], [-1, 2], [1, -2], [3, 0]].flatMap(([q, r]) => hexDisc(q, r, 1)),
        terrain: { wood: 6, brick: 5, wool: 6, wheat: 6, ore: 4, desert: 1 },
        numbers: tokens(27),
        ports: [...NINE_PORTS, "any", "wood", "wheat"],
    },
    archipelago: {
        id: "archipelago",
        name: "Archipelago (six islets of 3 hexes)",
        size: "standard",
        cells: [[0, 0], [-3, 0], [-3, 3], [0, -3], [0, 3], [3, -3]].flatMap(([q, r]) => [
            { q, r },
            { q: q + 1, r },
            { q, r: r + 1 },
        ]),
        terrain: { wood: 4, brick: 3, wool: 4, wheat: 4, ore: 3 },
        numbers: tokens(18),
        ports: [...NINE_PORTS, "any", "any"],
    },
};

/** Premade maps, in the order the M key cycles through them. */
export const PREMADE_MAP_IDS = [
    "standard",
    "large",
    "small-island",
    "ring",
    "snowflake",
    "crater-lake",
    "hourglass",
    "twin-islands",
    "four-islands",
    "archipelago",
];

export function premadeMap(id: string): MapDef | undefined {
    return PREMADE[id];
}

const TERRAINS: Terrain[] = ["wood", "brick", "wool", "wheat", "ore", "desert"];
const PORTS: (Resource | "any")[] = ["any", "wood", "brick", "wool", "wheat", "ore"];

/**
 * Checks a map loaded from a file. Returns the map, or a message saying what is wrong.
 * Format: {"name": "...", "cells": [{"q":0,"r":0,"terrain":"wood","number":6}, ...],
 *          "terrain": {"wood":3,...}, "numbers": [...], "ports": [...]}
 */
export function validateMap(raw: unknown): MapDef | string {
    if (!raw || typeof raw !== "object") return "The file is not a map object.";
    const m = raw as Record<string, unknown>;
    if (!Array.isArray(m.cells) || m.cells.length < 3) return "A map needs at least 3 cells.";
    if (m.cells.length > MAX_CELLS) return `A map can have at most ${MAX_CELLS} cells.`;
    const seen = new Set<string>();
    const cells: MapCell[] = [];
    for (const c of m.cells as Record<string, unknown>[]) {
        if (!Number.isInteger(c?.q) || !Number.isInteger(c?.r)) return "Every cell needs integer q and r.";
        const key = `${c.q},${c.r}`;
        if (seen.has(key)) return `Cell ${key} is listed twice.`;
        seen.add(key);
        const cell: MapCell = { q: c.q as number, r: c.r as number };
        if (c.terrain !== undefined) {
            if (!TERRAINS.includes(c.terrain as Terrain)) return `Unknown terrain "${String(c.terrain)}".`;
            cell.terrain = c.terrain as Terrain;
        }
        if (c.number !== undefined) {
            const n = c.number;
            if (n !== null && !(Number.isInteger(n) && (n as number) >= 2 && (n as number) <= 12)) {
                return "Number tokens must be 2 to 12, or null for the desert.";
            }
            cell.number = n as number | null;
        }
        cells.push(cell);
    }
    const terrain: Partial<Record<Terrain, number>> = {};
    if (m.terrain !== undefined) {
        if (!m.terrain || typeof m.terrain !== "object") return '"terrain" must be an object of counts.';
        for (const [k, v] of Object.entries(m.terrain as Record<string, unknown>)) {
            if (!TERRAINS.includes(k as Terrain) || !Number.isInteger(v) || (v as number) < 0) {
                return `Bad terrain count for "${k}".`;
            }
            terrain[k as Terrain] = v as number;
        }
    }
    const numbers = m.numbers === undefined ? [] : (m.numbers as unknown[]);
    if (!Array.isArray(numbers) || !numbers.every((n) => Number.isInteger(n) && (n as number) >= 2 && (n as number) <= 12)) {
        return '"numbers" must be a list of numbers 2 to 12.';
    }
    const ports = m.ports === undefined ? [] : (m.ports as unknown[]);
    if (!Array.isArray(ports) || !ports.every((p) => PORTS.includes(p as Resource | "any"))) {
        return '"ports" must be a list of: any, wood, brick, wool, wheat, ore.';
    }
    const name = typeof m.name === "string" && m.name.trim() ? m.name.trim().slice(0, 60) : "Custom map";
    return {
        id: "custom",
        name,
        size: cells.length > 19 ? "large" : "standard",
        cells,
        terrain,
        numbers: numbers as number[],
        ports: ports as (Resource | "any")[],
    };
}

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
/** Deals a map: fixed cells keep their terrain and number, the rest are shuffled. */
export function generateBoard(input: BoardSize | MapDef, rng: Rng = Math.random): Board {
    const def = typeof input === "string" ? PREMADE[input] : input;
    const cells = def.cells;
    const centres: Point[] = cells.map((c) => ({
        x: HEX_WIDTH * (c.q + c.r / 2),
        y: 1.5 * HEX_SIZE * c.r,
    }));

    // Terrain still to deal: the map's counts minus the terrain already fixed on cells.
    const left: Partial<Record<Terrain, number>> = { ...def.terrain };
    let unfixedTerrain = 0;
    for (const c of cells) {
        if (c.terrain) left[c.terrain] = (left[c.terrain] ?? 0) - 1;
        else unfixedTerrain++;
    }
    const terrainBag: Terrain[] = [];
    (Object.keys(left) as Terrain[]).forEach((t) => {
        for (let i = 0; i < Math.max(0, left[t] ?? 0); i++) terrainBag.push(t);
    });
    while (terrainBag.length < unfixedTerrain) terrainBag.push(RESOURCES[Math.floor(rng() * RESOURCES.length)]);
    terrainBag.length = unfixedTerrain;

    // Numbers still to deal: the map's tokens minus the ones fixed on cells.
    const numberPool = [...def.numbers];
    for (const c of cells) {
        if (typeof c.number === "number") {
            const i = numberPool.indexOf(c.number);
            if (i >= 0) numberPool.splice(i, 1);
        }
    }
    const fallbackNumbers = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];

    const vertices: Record<string, Point> = {};
    let hexes: Hex[] = [];
    for (let attempt = 0; attempt < 500; attempt++) {
        const dealt = shuffle(terrainBag, rng);
        let ti = 0;
        const terrains: Terrain[] = cells.map((c) => c.terrain ?? dealt[ti++]);
        const needNumber = cells.filter((c, i) => c.number === undefined && terrains[i] !== "desert").length;
        const numbers = shuffle(numberPool, rng);
        while (numbers.length < needNumber) numbers.push(fallbackNumbers[numbers.length % fallbackNumbers.length]);
        let ni = 0;
        hexes = centres.map((c, id) => {
            const corners = hexCorners(c);
            const keys = corners.map((p) => {
                const k = pointKey(p);
                vertices[k] = { x: Math.round(p.x), y: Math.round(p.y) };
                return k;
            });
            const terrain = terrains[id];
            const fixed = cells[id].number;
            let number: number | null;
            if (terrain === "desert") number = null;
            else if (fixed !== undefined) number = fixed;
            else number = numbers[ni++];
            return { id, x: c.x, y: c.y, terrain, number, vertices: keys };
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

    const portTypes = shuffle(def.ports, rng);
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

    return { size: def.size, map: def.id, mapName: def.name, layout: def, hexes, sea, vertices, ports };
}

/** Letters written on the fog, in order; maps have well under 26 hexes hidden. */
const FOG_LETTERS = "ABCDEFGHIJKLMNPQRSTUVWXYZ";

/**
 * Picks about a third of the hexes to hide, preferring the outer ring so the
 * middle is open to start from. The desert (where the robber starts) stays visible.
 */
export function pickFog(board: Board, rng: Rng = Math.random): Record<number, string> {
    const at = new Set(board.hexes.map((h) => pointKey(h)));
    const isOuter = (h: Hex) => {
        for (let k = 0; k < 6; k++) {
            const a = (60 * k * Math.PI) / 180;
            if (!at.has(pointKey({ x: h.x + HEX_WIDTH * Math.cos(a), y: h.y + HEX_WIDTH * Math.sin(a) }))) return true;
        }
        return false;
    };
    const eligible = board.hexes.filter((h) => h.terrain !== "desert");
    const outer = shuffle(eligible.filter(isOuter), rng);
    const inner = shuffle(eligible.filter((h) => !isOuter(h)), rng);
    const count = Math.min(FOG_LETTERS.length, Math.round(board.hexes.length / 3));
    const chosen = [...outer, ...inner].slice(0, count).map((h) => h.id).sort((a, b) => a - b);
    const fog: Record<number, string> = {};
    chosen.forEach((id, i) => (fog[id] = FOG_LETTERS[i]));
    return fog;
}

/** Reveals the hex with this fog letter. Returns the state unchanged if there is none. */
export function revealHex(state: TableState, letter: string): { state: TableState; hex: number | null } {
    const want = letter.toUpperCase();
    const id = Object.keys(state.fog ?? {})
        .map(Number)
        .find((i) => state.fog![i] === want);
    if (id === undefined) return { state, hex: null };
    const fog = { ...state.fog };
    delete fog[id];
    return { state: { ...state, fog }, hex: id };
}

export function revealAll(state: TableState): TableState {
    return state.fog ? { ...state, fog: {} } : state;
}

export function newGame(
    players: TablePlayer[],
    size: BoardSize | MapDef = boardSizeForPlayers(players.length),
    rng: Rng = Math.random,
    fog = false,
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
        ...(fog ? { fog: pickFog(board, rng) } : {}),
    };
}

/** What a roll produces for each player, honouring the robber. */
export function production(
    board: Board,
    buildings: Record<string, Building>,
    robber: number,
    total: number,
    fog: Record<number, string> = {},
): { gains: Gains; hexes: number[]; blocked: number | null } {
    const gains: Gains = {};
    const hexes: number[] = [];
    let blocked: number | null = null;
    for (const h of board.hexes) {
        if (h.number !== total) continue;
        if (fog[h.id]) continue; // still in the fog: it neither lights up nor pays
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
            : production(state.board, state.buildings, state.robber, total, state.fog);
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
    if (!state.board.hexes[hexId] || state.fog?.[hexId]) return state;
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
    // Fog of war: a settlement lifts the fog from every hex it touches.
    if (spent === "settlement" && state.fog) {
        const fog = { ...state.fog };
        for (const h of state.board.hexes) if (h.vertices.includes(vertex)) delete fog[h.id];
        next = { ...next, fog };
    }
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
    // Only the automatic maps follow the player count; a chosen map stays as it is.
    const auto = state.board.map === "standard" || state.board.map === "large";
    const size = boardSizeForPlayers(count);
    if (auto && size !== state.board.size) {
        return { ...newGame(players, size, rng, !!state.fog), nextRoller: 0 };
    }
    return { ...state, players, nextRoller: state.nextRoller % count };
}

/* ------------------------------------------------------------------ */
/* Robber codes: number + resource letter, e.g. 6W = wheat six         */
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
    /** More keys needed, e.g. "6" (number first, letter to come) or "W" (letter first, number to come). */
    | { status: "partial"; terrain: Terrain | null }
    /** No such hex (wrong letter, or that resource has no such number). */
    | { status: "none"; terrain: Terrain | null; number: number | null }
    /** One or more hexes match; more than one means a second key picks. */
    | { status: "match"; hexes: number[] };

/**
 * Reads a robber code such as "6W", "10o" or "D". Number first, then the
 * resource letter; the desert is just "D". The hex the robber is on now is
 * left out, since the robber has to move. Numbers 10-12 need both digits;
 * "1" alone waits for the second.
 */
export function matchRobberCode(
    board: Board,
    code: string,
    robber: number,
    fog: Record<number, string> = {},
): RobberCodeResult {
    const c = code.trim().toUpperCase();
    if (!c) return { status: "empty" };
    const pick = (terrain: Terrain, fn: (h: Hex) => boolean) =>
        board.hexes.filter((h) => h.terrain === terrain && h.id !== robber && !fog[h.id] && fn(h)).map((h) => h.id);
    // A lone letter: the desert is complete, any other resource waits for its number.
    if (/^[A-Z]$/.test(c)) {
        const terrain = terrainForKey(c);
        if (!terrain) return { status: "none", terrain: null, number: null };
        if (terrain === "desert") {
            const hexes = pick(terrain, () => true);
            return hexes.length ? { status: "match", hexes } : { status: "none", terrain, number: null };
        }
        return { status: "partial", terrain };
    }
    // A lone number (or the first digit of 10-12) waits for the letter.
    if (/^\d{1,2}$/.test(c)) {
        const n = Number(c);
        if (n < 1 || n > 12) return { status: "none", terrain: null, number: n };
        return { status: "partial", terrain: null };
    }
    const m = /^(\d{1,2})([A-Z])$/.exec(c);
    if (!m) return { status: "none", terrain: null, number: null };
    const n = Number(m[1]);
    const terrain = terrainForKey(m[2]);
    // Out-of-range numbers (0, 13, 66) are reported by number alone so the screen can say "Numbers run 2 to 12".
    if (n < 2 || n > 12) return { status: "none", terrain: null, number: n };
    if (!terrain || terrain === "desert") return { status: "none", terrain, number: n };
    const hexes = pick(terrain, (h) => h.number === n);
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
