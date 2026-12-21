import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { DIE_SIDE, DiceSim, pxPerUnit, type DiePose } from "./diceSim";
import { DieCube, type Spin } from "./DieCube";

import tileDesert from "../assets/tiles/tile-desert.png";
import tileWood from "../assets/tiles/tile-wood.png";
import tileBrick from "../assets/tiles/tile-brick.png";
import tileWool from "../assets/tiles/tile-wool.png";
import tileWheat from "../assets/tiles/tile-wheat.png";
import tileOre from "../assets/tiles/tile-ore.png";

import {
    HEX_SIZE,
    HEX_WIDTH,
    PIECE_COLORS,
    PIPS,
    RESOURCES,
    RESOURCE_LABEL,
    SPEND_LABEL,
    COSTS,
    applyRoll,
    cancelPlacement,
    lastPlacementRoll,
    placementRoll,
    placementStatus,
    startPlacement,
    boardSizeForPlayers,
    cycleBuilding,
    defaultPlayers,
    gameStarted,
    generateBoard,
    revealAll,
    revealHex,
    hexCorners,
    hexLabel,
    matchRobberCode,
    pickFog,
    TERRAIN_KEY,
    terrainForKey,
    withPlayerCount,
    isTableState,
    lastRoll,
    logSpend,
    moveRobber,
    newGame,
    premadeMap,
    PREMADE_MAP_IDS,
    rollDice,
    validateMap,
    type MapDef,
    totals,
    type Gains,
    type Point,
    type Resource,
    type RollEntry,
    type SpendKind,
    type TablePlayer,
    type TableState,
    type Terrain,
} from "./model";

const STATE_KEY = "catan-table.state.v1";
const VIEW_KEY = "catan-table.view.v2";
/** How long the producing hexes pulse and the rest stay dimmed after a roll. */
const HIGHLIGHT_MS = 8000;
/** How many changes U can take back (rolls, robber moves, pieces, log entries, a new board...). */
const UNDO_STEPS = 2;
/** Loudness of every sound effect: 0.35 = 30% lower than before (was 0.5). */
const SFX_GAIN = 0.35;
/** Extra loudness for the dice roll on top of SFX_GAIN (1 = no extra change). */
const DICE_GAIN = 1;

/** The dice are a physics sim (src/diceSim.ts), played back frame by frame in one rAF loop. Times in ms: */
/** After both dice come to rest, they slide from where they landed to the middle settle spots in this long (ease-out),
 *  growing from corner size to ROLL_ZOOM times corner size on the way. */
const ROLL_TWEEN_MS = 600;
/** ...then they sit there this long, showing the result. */
const ROLL_SETTLE_MS = 800;
/** ...then shrink back into the top-left corner in this long (scale and move; the corner shows the dice again after this). */
const ROLL_RETURN_MS = 700;
/** A die in the corner (the static last-roll display) is this many px square. */
const CORNER_DIE_PX = 84;
/** Gap between the two corner dice (matches the gap-3 flex gap in the corner display). */
const CORNER_GAP_PX = 12;
/** The settled dice are shown this many times the corner size, in the middle of the screen. */
const ROLL_ZOOM = 2;
/** When settled, the two dice sit this many px left and right of the middle (centres); sized so the enlarged dice do not overlap. */
const ROLL_SETTLE_GAP_PX = (ROLL_ZOOM * CORNER_DIE_PX) / 2 + 12;
/** The robber figure slides from one hex's number token to the next in this long. */
const ROBBER_SLIDE_MS = 600;
/** Placeholder for the roll's first frame (replaced before anything is drawn). */
const MID_PLACE = { x: 0, y: 0, deg: 0, s: 1 };

const SEVEN_BANNER_MS = 5000;
const NOTICE_MS = 3500;
const CONFIRM_MS = 4000;
const IDLE_HIDE_MS = 3000;

/** One software roll on screen: the decided faces, whether the dice have come to rest, and the die size in px. */
type BigDice = {
    /** Unique id for this roll (a new roll starts a new set of dice). */
    key: string;
    faces: [number, number];
    settled: boolean;
    sidePx: number;
};

function easeOutCubic(t: number): number {
    return 1 - Math.pow(1 - t, 3);
}
function easeInOutCubic(t: number): number {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

const TILE_IMG: Record<Terrain, string> = {
    desert: tileDesert,
    wood: tileWood,
    brick: tileBrick,
    wool: tileWool,
    wheat: tileWheat,
    ore: tileOre,
};

const RES_EMOJI: Record<Resource, string> = {
    wood: "🌲",
    brick: "🧱",
    wool: "🐑",
    wheat: "🌾",
    ore: "🪨",
};

type Mode = "play" | "pieces" | "robber";

interface ViewPrefs {
    zoom: number;
    rotation: number;
    hud: boolean;
    /** Pan the board, as a fraction of its half-size (0 = centred). */
    panX: number;
    panY: number;
    /** Projection mapping: how far each screen corner (top-left, top-right, bottom-right, bottom-left) is
     *  pulled, as a fraction of the window width / height: [dx, dy] for each. All zeros = no warp. */
    pins: number[];
}

const NO_PINS = [0, 0, 0, 0, 0, 0, 0, 0];
const DEFAULT_VIEW: ViewPrefs = { zoom: 0.9, rotation: 0, hud: true, pins: NO_PINS, panX: 0, panY: 0 };

/** CSS matrix3d that maps the w x h window onto the quad `dst` (4 x,y points, same corner order). */
function quadMatrix(w: number, h: number, dst: number[]): string {
    const src = [0, 0, w, 0, w, h, 0, h];
    // Solve for the 8 homography parameters (a..h) by Gaussian elimination.
    const m: number[][] = [];
    for (let i = 0; i < 4; i++) {
        const x = src[i * 2], y = src[i * 2 + 1], u = dst[i * 2], v = dst[i * 2 + 1];
        m.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
        m.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
    }
    for (let c = 0; c < 8; c++) {
        let piv = c;
        for (let r = c + 1; r < 8; r++) if (Math.abs(m[r][c]) > Math.abs(m[piv][c])) piv = r;
        [m[c], m[piv]] = [m[piv], m[c]];
        const d = m[c][c] || 1e-9;
        for (let k = c; k < 9; k++) m[c][k] /= d;
        for (let r = 0; r < 8; r++) {
            if (r === c) continue;
            const f = m[r][c];
            for (let k = c; k < 9; k++) m[r][k] -= f * m[c][k];
        }
    }
    const [a, b, c, d, e, f, g, hh] = m.map((row) => row[8]);
    return `matrix3d(${a},${d},0,${g},${b},${e},0,${hh},0,0,1,0,${c},${f},0,1)`;
}

function loadState(): TableState | null {
    try {
        const raw = localStorage.getItem(STATE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!isTableState(parsed)) return null;
        // Games saved before maps existed: record the standard or large layout they used.
        const board = parsed.board as TableState["board"] & Partial<TableState["board"]>;
        if (!board.layout) {
            const layout = premadeMap(board.size);
            if (!layout) return null;
            parsed.board = { ...board, map: layout.id, mapName: layout.name, layout };
        }
        return parsed;
    } catch {
        return null;
    }
}

function loadView(key: string): ViewPrefs {
    try {
        const raw = localStorage.getItem(key);
        const v = raw ? { ...DEFAULT_VIEW, ...JSON.parse(raw) } : DEFAULT_VIEW;
        if (!Array.isArray(v.pins) || v.pins.length !== 8) v.pins = NO_PINS;
        return v;
    } catch {
        return DEFAULT_VIEW;
    }
}

/** Plays a sound effect; `gain` is relative to the shared SFX_GAIN. */
function playSound(url: string, gain = 1) {
    try {
        const a = new Audio(url);
        const finalGain = gain * SFX_GAIN;
        // Volume is set through Web Audio whenever it differs from 1, so it applies to every sound.
        if (finalGain !== 1 && typeof AudioContext !== "undefined") {
            const ctx = new AudioContext();
            const g = ctx.createGain();
            g.gain.value = finalGain;
            ctx.createMediaElementSource(a).connect(g).connect(ctx.destination);
            void ctx.resume();
        }
        a.play().catch(() => undefined);
    } catch {
        // sound is optional
    }
}

function textColorOn(hex: string) {
    const c = hex.replace("#", "");
    const full = c.length === 3 ? c.split("").map((x) => x + x).join("") : c;
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#111" : "#fff";
}

const polyPoints = (pts: Point[]) => pts.map((p) => `${p.x},${p.y}`).join(" ");

/* ------------------------------------------------------------------ */
/* Small pieces                                                        */
/* ------------------------------------------------------------------ */

function DieFace({ value, size = CORNER_DIE_PX }: { value: number; size?: number }) {
    const spots: Record<number, [number, number][]> = {
        1: [[2, 2]],
        2: [[1, 1], [3, 3]],
        3: [[1, 1], [2, 2], [3, 3]],
        4: [[1, 1], [3, 1], [1, 3], [3, 3]],
        5: [[1, 1], [3, 1], [2, 2], [1, 3], [3, 3]],
        6: [[1, 1], [3, 1], [1, 2], [3, 2], [1, 3], [3, 3]],
    };
    return (
        <svg width={size} height={size} viewBox="0 0 40 40">
            <rect x="1" y="1" width="38" height="38" rx="7" fill="#fbf7ee" stroke="#333" strokeWidth="1.5" />
            {(spots[value] || []).map(([cx, cy], i) => (
                <circle key={i} cx={cx * 10} cy={cy * 10} r="3.6" fill="#1b1b1b" />
            ))}
        </svg>
    );
}

/** Build costs, always shown in the bottom-right corner: each item with one icon per resource card it takes. */
const BUILD_COST_ORDER: SpendKind[] = ["road", "settlement", "city", "devcard"];

/** A short name for what changed from `before` to `after`, for the undo message. */
function describeChange(before: TableState, after: TableState): string {
    if (before.board !== after.board) return "the new board";
    const rolls = (t: TableState) => t.log.filter((e) => e.kind === "roll");
    const r = rolls(after);
    if (r.length !== rolls(before).length) {
        const e = r[r.length - 1];
        return e && e.kind === "roll" ? `the roll of ${e.total}` : "a roll";
    }
    if (before.robber !== after.robber || before.robberPending !== after.robberPending) return "the robber move";
    if (before.buildings !== after.buildings) return "the piece change";
    if (before.log.length !== after.log.length) return "the log entry";
    if ((before.placement?.rolls.length ?? -1) !== (after.placement?.rolls.length ?? -1) || !before.placement !== !after.placement)
        return "the placement roll";
    if (before.nextRoller !== after.nextRoller) return "the change of whose roll is next";
    if (before.fog !== after.fog) return "the fog reveal";
    return "the last change";
}

/** True while the placement order is still being rolled (before the game's first roll). */
function placementOpen(s: TableState): boolean {
    return !!s.placement && !gameStarted(s) && placementStatus(s.players.length, s.placement).next !== null;
}

/** The start-of-game roll for who places first: everyone's rolls, then the settlement placement order.
 *  `hideId` hides a roll whose dice are still tumbling (its id), so the panel never gives the result away early. */
function PlacementPanel({ state, hideId }: { state: TableState; hideId: number | null }) {
    const p = state.placement;
    if (!p) return null;
    const rolls = p.rolls.filter((r) => r.id !== hideId);
    const st = placementStatus(state.players.length, { ...p, rolls });
    const chip = (i: number) => {
        const pl = state.players[i];
        return (
            <span key={i} className="inline-block rounded-lg px-2 font-semibold" style={{ background: pl.color, color: textColorOn(pl.color) }}>
                {pl.name}
            </span>
        );
    };
    const names = (ids: number[]) => ids.map((i) => state.players[i].name).join(" and ");
    return (
        <div className="rounded-2xl bg-black/80 px-5 py-3 text-2xl max-w-[46vw] flex flex-col gap-2">
            <div className="text-lg uppercase tracking-widest opacity-70">Who places first</div>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
                {state.players.map((_, i) => (
                    <span key={i} className="whitespace-nowrap">
                        {chip(i)}{" "}
                        {st.rounds.map((r) => r[i]).filter((t) => t !== undefined).join(" · ") || "–"}
                    </span>
                ))}
            </div>
            {st.order ? (
                <>
                    <div className="font-bold">{state.players[st.order[0]].name} places first and rolls first.</div>
                    <div className="flex flex-wrap items-center gap-1">
                        <span className="opacity-70 mr-1">Round 1:</span>
                        {st.order.map((i, n) => (
                            <span key={n}>{n > 0 && "→ "}{chip(i)}</span>
                        ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                        <span className="opacity-70 mr-1">Round 2:</span>
                        {[...st.order].reverse().map((i, n) => (
                            <span key={n}>{n > 0 && "→ "}{chip(i)}</span>
                        ))}
                    </div>
                </>
            ) : (
                <>
                    {st.tie && (
                        <div className="text-yellow-300">Tie at {st.tie.total}: {names(st.tie.players)} roll again.</div>
                    )}
                    {st.next !== null && <div>{chip(st.next)} rolls next (Space, or type a real roll + Enter)</div>}
                </>
            )}
        </div>
    );
}

const BuildCosts = memo(function BuildCosts() {
    return (
        // Stacked (name above its icons) so the card grows upward, not sideways into the map.
        <div className="rounded-2xl bg-black/70 px-4 py-2 text-[30px] leading-tight flex flex-col gap-2">
            {BUILD_COST_ORDER.map((k) => (
                <div key={k}>
                    <div className="font-semibold whitespace-nowrap">{SPEND_LABEL[k]}</div>
                    <div className="whitespace-nowrap tracking-wider">
                        {RESOURCES.flatMap((r) =>
                            Array.from({ length: COSTS[k][r] || 0 }, (_, i) => (
                                <span key={r + i} title={RESOURCE_LABEL[r]}>
                                    {RES_EMOJI[r]}
                                </span>
                            )),
                        )}
                    </div>
                </div>
            ))}
        </div>
    );
});

function GainChips({ gains, players }: { gains: Gains; players: TablePlayer[] }) {
    const rows = Object.entries(gains).filter(([, g]) =>
        Object.values(g).some((n) => (n || 0) > 0),
    );
    if (rows.length === 0) {
        return <span className="opacity-70">Nobody produces</span>;
    }
    return (
        <>
            {rows.map(([p, g]) => {
                const player = players[Number(p)];
                if (!player) return null;
                return (
                    <span
                        key={p}
                        className="inline-flex items-center gap-2 rounded-full px-4 py-1 mx-1 my-1 font-semibold"
                        style={{ background: player.color, color: textColorOn(player.color) }}
                    >
                        {player.name}
                        {RESOURCES.filter((r) => (g[r] || 0) > 0).map((r) => (
                            <span key={r} title={RESOURCE_LABEL[r]}>
                                {RES_EMOJI[r]}
                                {(g[r] || 0) > 1 ? `×${g[r]}` : ""}
                            </span>
                        ))}
                    </span>
                );
            })}
        </>
    );
}

/* ------------------------------------------------------------------ */
/* Board                                                               */
/* ------------------------------------------------------------------ */

interface BoardProps {
    state: TableState;
    view: ViewPrefs;
    highlight: RollEntry | null;
    dimOthers: boolean;
    mode: Mode;
    showCorners: boolean;
    /** Hexes flashing because a robber code matched more than one. */
    candidates: number[];
    onHex: (id: number) => void;
    onVertex: (key: string) => void;
}

const BoardSvg = memo(function BoardSvg({ state, view, highlight, dimOthers, mode, showCorners, candidates, onHex, onVertex }: BoardProps) {
    const { board } = state;

    const box = useMemo(() => {
        const pts = [...board.hexes, ...board.sea];
        let r = 0;
        for (const p of pts) r = Math.max(r, Math.abs(p.x) + HEX_WIDTH / 2, Math.abs(p.y) + HEX_SIZE);
        // Harbors and their dock lines sit outside the hexes: keep them inside the box too.
        for (const p of board.ports) {
            for (const q of [p, p.a, p.b]) r = Math.max(r, Math.abs(q.x) + HEX_SIZE * 0.5, Math.abs(q.y) + HEX_SIZE * 0.5);
        }
        // Square box so rotation never shifts or rescales the board.
        const half = r + 10;
        return { half, w: half * 2, h: half * 2 };
    }, [board]);

    // The hex under the robber never lights up: it produces nothing until the robber moves.
    const lit = new Set((highlight?.hexes || []).filter((id) => id !== state.robber));
    const robberHex = board.hexes.find((h) => h.id === state.robber) ?? null;
    const blocked = highlight && highlight.blocked === state.robber ? state.robber : null;
    const hexClickable = mode === "robber" || state.robberPending;

    return (
        <svg
            viewBox={`${-box.half} ${-box.half} ${box.w} ${box.h}`}
            preserveAspectRatio="xMidYMid meet"
            className="w-full h-full block"
            style={{ touchAction: "none" }}
        >
            <g transform={`translate(${(view.panX || 0) * box.half} ${(view.panY || 0) * box.half}) rotate(${view.rotation}) scale(${view.zoom})`}>
                {board.sea.map((p, i) => (
                    <polygon key={`s${i}`} points={polyPoints(hexCorners(p, HEX_SIZE * 1.01))} fill="#174a73" />
                ))}

                {board.ports.map((p, i) => (
                    <g key={`p${i}`}>
                        <line x1={p.x} y1={p.y} x2={p.a.x} y2={p.a.y} stroke="#d9c49a" strokeWidth="9" strokeLinecap="round" />
                        <line x1={p.x} y1={p.y} x2={p.b.x} y2={p.b.y} stroke="#d9c49a" strokeWidth="9" strokeLinecap="round" />
                        <circle cx={p.x} cy={p.y} r={HEX_SIZE * 0.33} fill="#f6eedb" stroke="#7a5a2e" strokeWidth="4" />
                        {p.type === "any" ? (
                            <text x={p.x} y={p.y + 12} textAnchor="middle" fontSize="34" fontWeight="800" fill="#3a2a12">
                                3:1
                            </text>
                        ) : (
                            <>
                                <text x={p.x} y={p.y - 2} textAnchor="middle" fontSize="30">
                                    {RES_EMOJI[p.type]}
                                </text>
                                <text x={p.x} y={p.y + 25} textAnchor="middle" fontSize="20" fontWeight="800" fill="#3a2a12">
                                    2:1
                                </text>
                            </>
                        )}
                    </g>
                ))}

                {board.hexes.map((h) => {
                    const fogLetter = state.fog?.[h.id];
                    if (fogLetter) {
                        // Still hidden: dark fog with the letter used to reveal it.
                        return (
                            <g key={h.id} pointerEvents="none">
                                <polygon points={polyPoints(hexCorners(h))} fill="#1c2a38" stroke="#0b1118" strokeWidth="3" />
                                <polygon points={polyPoints(hexCorners(h, HEX_SIZE * 0.8))} fill="#26394b" opacity="0.7" />
                                <circle cx={h.x - 30} cy={h.y - 22} r="26" fill="#32485d" opacity="0.5" />
                                <circle cx={h.x + 28} cy={h.y + 26} r="34" fill="#32485d" opacity="0.45" />
                                <text x={h.x} y={h.y + 20} textAnchor="middle" fontSize="64" fontWeight="800" fill="#8fa6bb" opacity="0.85">
                                    {fogLetter}
                                </text>
                            </g>
                        );
                    }
                    const isLit = lit.has(h.id);
                    return (
                        <g
                            key={h.id}
                            onClick={hexClickable ? () => onHex(h.id) : undefined}
                            style={{ cursor: hexClickable ? "pointer" : undefined }}
                        >
                            <image
                                href={TILE_IMG[h.terrain]}
                                x={h.x - HEX_WIDTH / 2}
                                y={h.y - HEX_SIZE}
                                width={HEX_WIDTH}
                                height={HEX_SIZE * 2}
                                preserveAspectRatio="none"
                            />
                            <polygon points={polyPoints(hexCorners(h))} fill="none" stroke="#2b2216" strokeWidth="3" />
                            {state.robber === h.id && (
                                // Robber hex: shaded so it reads as "not producing".
                                <polygon points={polyPoints(hexCorners(h))} fill="#000" opacity="0.5" />
                            )}
                            {isLit && (
                                // The tile itself glows: a brightened copy of the art, pulsing over the original.
                                <g className={dimOthers ? "tm-pulse" : ""} pointerEvents="none">
                                    <image
                                        href={TILE_IMG[h.terrain]}
                                        x={h.x - HEX_WIDTH / 2}
                                        y={h.y - HEX_SIZE}
                                        width={HEX_WIDTH}
                                        height={HEX_SIZE * 2}
                                        preserveAspectRatio="none"
                                        style={{ filter: "brightness(1.75) saturate(1.25)" }}
                                    />
                                    <polygon
                                        points={polyPoints(hexCorners(h))}
                                        fill="#fff3c4"
                                        opacity="0.28"
                                        style={{ mixBlendMode: "screen" }}
                                    />
                                </g>
                            )}
                            {isLit && (
                                // Steady red outline on the hexes this roll lit, until the next roll. Drawn just
                                // inside the edge so the neighbouring tiles (drawn later) do not cover it.
                                <polygon
                                    points={polyPoints(hexCorners(h, HEX_SIZE * 0.94))}
                                    fill="none"
                                    stroke="#ff2a2a"
                                    strokeWidth="9"
                                    strokeLinejoin="round"
                                    pointerEvents="none"
                                />
                            )}
                            {candidates.includes(h.id) && (
                                <g className="tm-flash" pointerEvents="none">
                                    <polygon
                                        points={polyPoints(hexCorners(h, HEX_SIZE * 0.9))}
                                        fill="rgba(80,220,255,0.18)"
                                        stroke="#50dcff"
                                        strokeWidth="12"
                                    />
                                </g>
                            )}
                            {h.number !== null && (
                                <g transform={`translate(${h.x},${h.y + 18})`}>
                                    <circle r={HEX_SIZE * 0.3} fill={isLit ? "#fff7c2" : "#f6eedb"} stroke="#5c4523" strokeWidth="3" />
                                    <text
                                        y="10"
                                        textAnchor="middle"
                                        fontSize="38"
                                        fontWeight="800"
                                        fill={h.number === 6 || h.number === 8 ? "#c0161f" : "#1b1b1b"}
                                    >
                                        {h.number}
                                    </text>
                                    {Array.from({ length: PIPS[h.number] || 0 }).map((_, i, arr) => (
                                        <circle
                                            key={i}
                                            cx={(i - (arr.length - 1) / 2) * 7}
                                            cy="20"
                                            r="2.6"
                                            fill={h.number === 6 || h.number === 8 ? "#c0161f" : "#1b1b1b"}
                                        />
                                    ))}
                                </g>
                            )}
                            {h.id === blocked && (
                                <text x={h.x} y={h.y - 40} textAnchor="middle" fontSize="26" fontWeight="800" fill="#ff5252" stroke="#000" strokeWidth="1">
                                    BLOCKED
                                </text>
                            )}
                            {candidates.includes(h.id) && (
                                <g transform={`translate(${h.x + 44},${h.y - 44})`} pointerEvents="none">
                                    <circle r="30" fill="#50dcff" stroke="#00303d" strokeWidth="4" />
                                    <text y="13" textAnchor="middle" fontSize="38" fontWeight="900" fill="#00222c">
                                        {candidates.indexOf(h.id) + 1}
                                    </text>
                                </g>
                            )}
                        </g>
                    );
                })}

                {robberHex && (
                    // Robber marker: one element for the whole game, so when the robber moves the CSS transform
                    // on it transitions from the old hex's token to the new one (instead of unmounting and remounting).
                    // Origin = the centre of the hex's number token, which is where the ring and figure sit.
                    <g
                        pointerEvents="none"
                        style={{
                            transform: `translate(${robberHex.x}px, ${robberHex.y + 18}px)`,
                            transition: `transform ${ROBBER_SLIDE_MS}ms ease-in-out`,
                        }}
                    >
                        <circle cx="0" cy="0" r={HEX_SIZE * 0.4} fill="none" stroke="#ff4040" strokeWidth="7" />
                        <g transform="translate(0,-14) scale(1.25)">
                            <ellipse cx="0" cy="36" rx="17" ry="6" fill="#000" opacity="0.45" />
                            <path d="M-13 34 Q-15 6 -7 -2 Q0 -6 7 -2 Q15 6 13 34 Z" fill="#2d2d33" stroke="#e8e8e8" strokeWidth="2.5" />
                            <circle cx="0" cy="-10" r="10" fill="#2d2d33" stroke="#e8e8e8" strokeWidth="2.5" />
                        </g>
                    </g>
                )}

                {Object.entries(state.buildings).map(([k, b]) => {
                    const v = board.vertices[k];
                    const player = state.players[b.owner];
                    if (!v || !player) return null;
                    const s = b.city ? 1.9 : 1.5;
                    const path = b.city
                        ? "M-16 12 L-16 -4 L-6 -12 L4 -4 L4 -2 L16 -2 L16 12 Z"
                        : "M-11 10 L-11 -3 L0 -12 L11 -3 L11 10 Z";
                    return (
                        <g key={k} transform={`translate(${v.x},${v.y}) scale(${s})`} pointerEvents="none">
                            <path d={path} fill={player.color} stroke="#111" strokeWidth="2.5" strokeLinejoin="round" />
                        </g>
                    );
                })}

                {showCorners &&
                    Object.entries(board.vertices).map(([k, v]) => (
                        <circle
                            key={`v${k}`}
                            cx={v.x}
                            cy={v.y}
                            r={20}
                            fill="rgba(255,255,255,0.12)"
                            stroke="rgba(255,255,255,0.7)"
                            strokeWidth="2"
                            strokeDasharray="4 4"
                            style={{ cursor: "pointer" }}
                            onClick={() => onVertex(k)}
                        />
                    ))}

            </g>
        </svg>
    );
});

/* ------------------------------------------------------------------ */
/* Setup                                                               */
/* ------------------------------------------------------------------ */

type NavItem = { id: string; key?: string; run: () => void };

/**
 * Keyboard for a menu screen (no Tab needed). Up/Down move a highlight through the items,
 * Enter or Space activates the highlighted one, Escape goes back, and a letter or digit runs the
 * item that shows it in brackets. Typing into a text box is left alone.
 */
function useMenuNav(items: NavItem[], onBack: (() => void) | undefined, letters: Record<string, () => void> = {}) {
    const [sel, setSel] = useState(0);
    const cur = Math.min(sel, Math.max(0, items.length - 1));
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            // Typing in a text box (name boxes in setup): Enter and Space type normally, Escape leaves the box only.
            if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
                if (e.key === "Escape") (e.target as HTMLElement).blur();
                return;
            }
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            const n = items.length;
            if (!n) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setSel((i) => (Math.min(i, n - 1) + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
                return;
            }
            if (e.key === "Escape") {
                onBack?.();
                return;
            }
            if (e.key === "Enter" || (e.key === " " && !(e.target instanceof HTMLInputElement))) {
                e.preventDefault();
                items[cur]?.run();
                return;
            }
            if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
            if (e.key.length !== 1) return;
            const k = e.key.toLowerCase();
            if (letters[k]) {
                e.preventDefault();
                letters[k]();
                return;
            }
            const at = items.findIndex((it) => it.key?.toLowerCase() === k);
            if (at >= 0) {
                e.preventDefault();
                setSel(at);
                items[at].run();
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    });
    return [cur, setSel] as const;
}

/** Colour keys in the setup screen, in PIECE_COLORS order (Red, Blue, White, Orange, Green, Brown). */
const COLOUR_KEYS = ["R", "B", "W", "O", "G", "N"];

/** Shortcut shown in round brackets after a button's text, e.g. "New game (E)". */
function Key({ k }: { k?: string }) {
    return k ? <span className="opacity-70 font-normal"> ({k})</span> : null;
}

/** Title screen: the first thing the table window shows. Up/Down + Enter, or a letter key. */
function MainMenu({
    summary,
    onContinue,
    onNew,
    onFit,
    onEnd,
    onKeys,
    onFullscreen,
}: {
    summary: string | null;
    onContinue: () => void;
    onNew: () => void;
    onFit: () => void;
    onEnd: () => void;
    onKeys: () => void;
    onFullscreen: () => void;
}) {
    // Ending a game asks twice: the first press arms it, the second ends it.
    const [ending, setEnding] = useState(false);
    // Set when the browser refused window.close(), so the player is told how to close it.
    const [exitBlocked, setExitBlocked] = useState(false);
    const items: { key: string; label: string; hint: string; run: () => void; primary?: boolean }[] = [
        ...(summary ? [{ key: "K", label: "Continue game", hint: summary, run: onContinue, primary: true }] : []),
        { key: "E", label: "New game", hint: "Pick players, colours and a map", run: onNew, primary: !summary },
        { key: "A", label: "Fit to table", hint: "Line the map up with the table (projection mapping)", run: onFit },
        ...(summary
            ? [
                  {
                      key: "X",
                      label: ending ? "Really end the game?" : "End game",
                      hint: ending ? "Press again to clear this game: rolls, log and board" : "Finish and clear the current game",
                      run: () => (ending ? onEnd() : setEnding(true)),
                  },
              ]
            : []),
        { key: "Q", label: "Keys", hint: "Every keyboard shortcut", run: onKeys },
        { key: "F", label: "Full screen", hint: "Toggle with F any time", run: onFullscreen },
        {
            key: "I",
            label: "Exit",
            hint: "Close this window",
            run: () => {
                // A page the browser did not open ignores window.close(); if it is still here, say how to close it.
                window.setTimeout(() => setExitBlocked(true), 300);
                window.close();
            },
        },
    ];
    const [sel, setSel] = useMenuNav(
        items.map((it) => ({ id: it.key, key: it.key, run: it.run })),
        summary ? onContinue : undefined,
    );
    // Arming "End game" is undone by moving the highlight anywhere else.
    const endIdx = items.findIndex((it) => it.key === "X");
    useEffect(() => {
        if (sel !== endIdx) setEnding(false);
    }, [sel, endIdx]);

    // A flower of seven tiles as the emblem.
    const S = 62;
    const W = Math.sqrt(3) * S;
    const flower: [Terrain, number, number][] = [
        ["desert", 0, 0],
        ...(["wood", "brick", "wool", "wheat", "ore", "wood"] as Terrain[]).map(
            (t, i) => [t, Math.cos((i * Math.PI) / 3) * W, Math.sin((i * Math.PI) / 3) * W] as [Terrain, number, number],
        ),
    ];

    return (
        <div className="fixed inset-0 z-50 bg-[radial-gradient(ellipse_at_center,#16344d,#08121b)] text-white flex items-center justify-center p-6 select-none">
            <div className="flex items-center gap-16 max-w-5xl w-full justify-center flex-wrap">
                <svg viewBox="-190 -190 380 380" className="w-72 h-72 shrink-0">
                    {flower.map(([t, x, y], i) => (
                        <image key={i} href={TILE_IMG[t]} x={x - W / 2} y={y - S} width={W} height={S * 2} preserveAspectRatio="none" />
                    ))}
                </svg>
                <div className="w-full max-w-md">
                    <div className="text-sm tracking-[0.4em] text-white/50 uppercase">Projector table</div>
                    <h1 className="text-6xl font-black mb-8 tracking-tight">Catan</h1>
                    <div className="flex flex-col gap-2">
                        {items.map((it, i) => (
                            <button
                                key={it.label}
                                tabIndex={-1}
                                onClick={it.run}
                                onMouseEnter={() => {
                                    if (i !== sel) setEnding(false);
                                    setSel(i);
                                }}
                                className={`text-left rounded-xl px-5 py-3 transition ${
                                    sel === i ? "bg-[#ffe14d] text-black scale-[1.02]" : it.primary ? "bg-white/15" : "bg-white/5"
                                }`}
                            >
                                <div className="text-xl font-bold">
                                    {it.label}
                                    <Key k={it.key} />
                                </div>
                                <div className={`text-sm ${sel === i ? "text-black/70" : "text-white/55"}`}>{it.hint}</div>
                            </button>
                        ))}
                    </div>
                    {exitBlocked && <div className="mt-4 text-lg font-bold text-[#ffe14d]">Close this window with Alt+F4</div>}
                    <div className="mt-6 text-sm text-white/40">
                        Up/Down + Enter, or press the key in brackets{summary ? " · Esc: continue game" : ""} · Tab opens this menu during a game
                    </div>
                </div>
            </div>
        </div>
    );
}

function SetupScreen({
    onStart,
    onCancel,
    onMenu,
    customMap,
    onLoadMap,
}: {
    onStart: (p: TablePlayer[], map: MapDef, fog: boolean) => void;
    onCancel?: () => void;
    onMenu: () => void;
    customMap: MapDef | null;
    onLoadMap: () => void;
}) {
    const [count, setCount] = useState(4);
    const [names, setNames] = useState<string[]>(PIECE_COLORS.map((c) => c.name));
    const [colors, setColors] = useState<number[]>([0, 1, 2, 3, 4, 5]);
    const [choice, setChoice] = useState<string>("auto");
    const [fog, setFog] = useState(false);

    const autoMap = premadeMap(boardSizeForPlayers(count))!;
    const chosenMap = (): MapDef => {
        if (choice === "auto") return autoMap;
        if (choice === "custom" && customMap) return customMap;
        return premadeMap(choice) ?? autoMap;
    };

    // Sample deal of the chosen map, drawn small on the right. The real board is dealt on Start.
    const [reshuffle, setReshuffle] = useState(0);
    const preview = useMemo(
        () => generateBoard(chosenMap()),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [choice, autoMap.id, customMap, reshuffle],
    );
    // With fog of war ticked, the sample shows which hexes would start hidden.
    const previewFog = useMemo(() => (fog ? pickFog(preview) : {}), [fog, preview]);
    const previewBox = useMemo(() => {
        let r = 0;
        for (const p of [...preview.hexes, ...preview.sea]) r = Math.max(r, Math.abs(p.x) + HEX_WIDTH / 2, Math.abs(p.y) + HEX_SIZE);
        return r + 10;
    }, [preview]);

    const start = () => {
        const players = Array.from({ length: count }).map((_, i) => ({
            name: names[i].trim() || PIECE_COLORS[colors[i]].name,
            color: PIECE_COLORS[colors[i]].hex,
        }));
        onStart(players, chosenMap(), fog);
    };

    // Colour of a player row. Clicking a colour a taken one swaps with it.
    const pickColour = (i: number, ci: number) => {
        const next = colors.slice();
        const takenBy = colors.slice(0, count).indexOf(ci);
        if (takenBy >= 0 && takenBy !== i) next[takenBy] = colors[i];
        next[i] = ci;
        setColors(next);
        const n = names.slice();
        if (n[i] === PIECE_COLORS[colors[i]].name) n[i] = PIECE_COLORS[ci].name;
        setNames(n);
    };
    // Keyboard: the colour letters set the colour of the row the highlight is in (or was last in).
    const [activeRow, setActiveRow] = useState(0);
    const mapOptions = ["auto", ...PREMADE_MAP_IDS.filter((id) => id !== "standard" && id !== "large"), ...(customMap ? ["custom"] : [])];
    const cycleMap = () => setChoice(mapOptions[(mapOptions.indexOf(choice) + 1) % mapOptions.length]);

    const items: NavItem[] = [
        ...[3, 4, 5, 6].map((n) => ({ id: `n${n}`, key: String(n), run: () => setCount(n) })),
        ...Array.from({ length: count }).flatMap((_, i) =>
            PIECE_COLORS.map((_c, ci) => ({
                id: `c${i}-${ci}`,
                run: () => {
                    setActiveRow(i);
                    pickColour(i, ci);
                },
            })),
        ),
        { id: "map", key: "M", run: cycleMap },
        { id: "fog", key: "Y", run: () => setFog((f) => !f) },
        { id: "shuffle", key: "Z", run: () => setReshuffle((n) => n + 1) },
        { id: "start", key: "S", run: start },
        ...(onCancel ? [{ id: "back", key: "D", run: onCancel }] : []),
        { id: "menu", key: "Q", run: onMenu },
    ];
    const letters: Record<string, () => void> = Object.fromEntries(
        COLOUR_KEYS.map((k, ci) => [k.toLowerCase(), () => pickColour(activeRow, ci)]),
    );
    const [sel, setSel] = useMenuNav(items, onCancel ?? onMenu, letters);
    const cur = items[sel]?.id;
    useEffect(() => {
        const m = /^c(\d+)-/.exec(cur ?? "");
        if (m) setActiveRow(Number(m[1]));
    }, [cur]);
    const hi = (id: string) => (cur === id ? "ring-4 ring-sky-300" : "");
    const colourHi = (i: number, ci: number) => (cur === `c${i}-${ci}` ? "0 0 0 3px #7dd3fc" : undefined);

    return (
        <div className="fixed inset-0 z-50 overflow-auto bg-[#0d1b26] text-white flex items-start justify-center p-6">
            <div className="w-full max-w-5xl flex gap-6 items-start">
            <div className="w-full max-w-xl shrink-0 rounded-2xl bg-[#13283a] p-6 shadow-2xl">
                <h1 className="text-3xl font-bold mb-1">Table mode</h1>
                <p className="opacity-80 mb-5">
                    Project the board on the table and play with real cards and pieces. Roll here, and the
                    hexes that produce light up.
                </p>

                <label className="block font-semibold mb-1">Players</label>
                <div className="flex gap-2 mb-4">
                    {[3, 4, 5, 6].map((n) => (
                        <button
                            key={n}
                            onClick={() => setCount(n)}
                            className={`px-4 py-2 rounded-lg font-bold ${count === n ? "bg-yellow-400 text-black" : "bg-white/10"} ${hi(`n${n}`)}`}
                        >
                            {n}
                            <Key k={String(n)} />
                        </button>
                    ))}
                </div>

                <div className="space-y-2 mb-4">
                    {Array.from({ length: count }).map((_, i) => (
                        <div key={i} className="flex items-center gap-2">
                            <span className="w-6 text-right opacity-70">{i + 1}.</span>
                            <input
                                className="flex-1 rounded-lg bg-white/10 border-0 text-white"
                                value={names[i]}
                                maxLength={16}
                                onChange={(e) => {
                                    const n = names.slice();
                                    n[i] = e.target.value;
                                    setNames(n);
                                }}
                            />
                            <div className="flex gap-1">
                                {PIECE_COLORS.map((c, ci) => {
                                    const takenBy = colors.slice(0, count).indexOf(ci);
                                    return (
                                        <button
                                            key={c.hex}
                                            title={c.name}
                                            onClick={() => {
                                                setActiveRow(i);
                                                pickColour(i, ci);
                                            }}
                                            className="w-7 h-7 rounded-full text-[11px] font-bold text-black/70 flex items-center justify-center"
                                            style={{
                                                background: c.hex,
                                                outline: colors[i] === ci ? "3px solid #ffe14d" : "none",
                                                outlineOffset: 2,
                                                boxShadow: colourHi(i, ci),
                                                opacity: takenBy >= 0 && takenBy !== i ? 0.35 : 1,
                                            }}
                                        >
                                            {COLOUR_KEYS[ci]}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </div>
                <p className="text-sm opacity-70 mb-4">List players in turn order, starting with whoever rolls first.</p>

                <label className="block font-semibold mb-1">
                    Map <span className="opacity-70 font-normal">(M)</span>
                </label>
                <div className="flex gap-3 items-center mb-6">
                    <select
                        className={`rounded-lg bg-white/10 border-0 text-white ${hi("map")}`}
                        value={choice}
                        tabIndex={-1}
                        onChange={(e) => {
                            setChoice(e.target.value);
                            e.target.blur(); // so Space does not reopen the list during play
                        }}
                    >
                        <option value="auto" className="text-black">Automatic ({autoMap.name})</option>
                        {PREMADE_MAP_IDS.filter((id) => id !== "standard" && id !== "large").map((id) => (
                            <option key={id} value={id} className="text-black">{premadeMap(id)?.name}</option>
                        ))}
                        {customMap && (
                            <option value="custom" className="text-black">Custom: {customMap.name}</option>
                        )}
                    </select>
                </div>

                <label className="flex items-start gap-3 mb-6 cursor-pointer">
                    <input
                        type="checkbox"
                        checked={fog}
                        onChange={(e) => setFog(e.target.checked)}
                        className={`mt-1 w-5 h-5 rounded ${hi("fog")}`}
                    />
                    <span>
                        <span className="font-semibold">
                            Fog of war <span className="opacity-70 font-normal">(Y)</span>
                        </span>
                        <span className="block text-sm opacity-70">
                            About a third of the hexes start hidden. Press V and a letter to reveal one when someone
                            builds next to it. Hidden hexes do not produce.
                        </span>
                    </span>
                </label>

                <div className="flex gap-3">
                    <button onClick={start} className={`px-5 py-3 rounded-xl bg-yellow-400 text-black font-bold ${hi("start")}`}>
                        Start<Key k="S" />
                    </button>
                    {onCancel && (
                        <button onClick={onCancel} className={`px-5 py-3 rounded-xl bg-white/10 font-semibold ${hi("back")}`}>
                            Back to current game<Key k="D" />
                        </button>
                    )}
                    <button onClick={onMenu} className={`px-5 py-3 rounded-xl bg-white/10 font-semibold ${hi("menu")}`}>
                        Main menu<Key k="Q" />
                    </button>
                </div>
                <p className="text-xs opacity-50 mt-6">
                    Terrain tiles: Kenney Hexagon Pack (CC0). Resource icons: Twemoji by Twitter, Inc. and
                    contributors (CC BY 4.0). Sounds: earshot by Leon Lin (MIT).
                </p>
            </div>
            <div className="hidden md:flex flex-1 sticky top-6 flex-col items-center rounded-2xl bg-[#13283a] p-4 shadow-2xl">
                <div className="font-semibold mb-2">{chosenMap().name}</div>
                <svg viewBox={`${-previewBox} ${-previewBox} ${previewBox * 2} ${previewBox * 2}`} className="w-full max-h-[70vh]">
                    {preview.sea.map((p, i) => (
                        <polygon key={`s${i}`} points={polyPoints(hexCorners(p, HEX_SIZE * 1.01))} fill="#174a73" />
                    ))}
                    {preview.hexes.map((h) =>
                        previewFog[h.id] ? (
                            <g key={h.id}>
                                <polygon points={polyPoints(hexCorners(h))} fill="#1c2a38" stroke="#0b1118" strokeWidth="3" />
                                <polygon points={polyPoints(hexCorners(h, HEX_SIZE * 0.8))} fill="#26394b" opacity="0.7" />
                                <text x={h.x} y={h.y + 20} textAnchor="middle" fontSize="64" fontWeight="800" fill="#8fa6bb" opacity="0.85">
                                    {previewFog[h.id]}
                                </text>
                            </g>
                        ) : (
                        <g key={h.id}>
                            <image href={TILE_IMG[h.terrain]} x={h.x - HEX_WIDTH / 2} y={h.y - HEX_SIZE} width={HEX_WIDTH} height={HEX_SIZE * 2} preserveAspectRatio="none" />
                            <polygon points={polyPoints(hexCorners(h))} fill="none" stroke="#2b2216" strokeWidth="3" />
                            {h.number !== null && (
                                <g transform={`translate(${h.x},${h.y})`}>
                                    <circle r={HEX_SIZE * 0.28} fill="#f6eedb" stroke="#5c4523" strokeWidth="3" />
                                    <text y="12" textAnchor="middle" fontSize="36" fontWeight="800" fill={h.number === 6 || h.number === 8 ? "#c0161f" : "#1b1b1b"}>
                                        {h.number}
                                    </text>
                                </g>
                            )}
                        </g>
                        ),
                    )}
                </svg>
                <div className="flex items-center gap-3 mt-2 text-sm opacity-70">
                    <span>Sample deal: the real board is dealt on Start.</span>
                    <button onClick={() => setReshuffle((n) => n + 1)} className={`px-3 py-1 rounded-lg bg-white/10 ${hi("shuffle")}`}>
                        Shuffle<Key k="Z" />
                    </button>
                </div>
            </div>
            </div>
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Log panel                                                           */
/* ------------------------------------------------------------------ */

/** Ways to roll each total with two dice (out of 36). */
const DICE_WAYS: Record<number, number> = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 };
const TOTALS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

/** How often each total has come up this game (bars) against what fair dice would give over as many rolls (white tick). */
function DiceStats({ state, compact = false }: { state: TableState; compact?: boolean }) {
    const rolls = state.log.filter((e) => e.kind === "roll");
    const n = rolls.length;
    const count: Record<number, number> = {};
    for (const e of rolls) if (e.kind === "roll") count[e.total] = (count[e.total] || 0) + 1;
    const expected = (t: number) => (n * DICE_WAYS[t]) / 36;
    const top = Math.max(1, ...TOTALS.map((t) => Math.max(count[t] || 0, expected(t))));
    const H = compact ? 70 : 90;
    return (
        <div className={compact ? "w-[340px] rounded-2xl bg-black/75 px-3 py-2" : "p-4 border-b border-white/10"}>
            <div className="flex items-baseline justify-between mb-2">
                <h3 className="font-semibold whitespace-nowrap">Dice stats</h3>
                <span className="text-xs opacity-70">
                    {n} roll{n === 1 ? "" : "s"}
                    {compact ? " · line = fair average" : " · bars = rolled · lines = fair-dice average"}
                </span>
            </div>
            <div className="flex items-end gap-1" style={{ height: H }}>
                {TOTALS.map((t) => {
                    const c = count[t] || 0;
                    const e = expected(t);
                    return (
                        <div key={t} className="relative flex-1 h-full" title={`${t}: rolled ${c}, fair dice average ${e.toFixed(1)}`}>
                            <div
                                className="absolute bottom-0 left-0 right-0 rounded-t"
                                style={{ height: (c / top) * H, background: t === 7 ? "#ff6b6b" : "#50dcff" }}
                            />
                            {n > 0 && <div className="absolute left-0 right-0 h-0.5 bg-white" style={{ bottom: (e / top) * H }} />}
                        </div>
                    );
                })}
            </div>
            <div className="flex gap-1 mt-1 text-center">
                {TOTALS.map((t) => (
                    <div key={t} className="flex-1">
                        <div className={`text-sm font-bold ${t === 6 || t === 8 ? "text-red-300" : ""}`}>{t}</div>
                        <div className="text-xs opacity-80">{count[t] || 0}</div>
                        {!compact && <div className="text-[10px] opacity-50">{n ? expected(t).toFixed(1) : "–"}</div>}
                    </div>
                ))}
            </div>
        </div>
    );
}

function LogPanel({
    state,
    onSpend,
    onClose,
}: {
    state: TableState;
    onSpend: (player: number, what: SpendKind) => void;
    onClose: () => void;
}) {
    const t = totals(state);
    const entries = state.log.slice().reverse();
    return (
        <div className="absolute top-0 right-0 bottom-0 w-[420px] max-w-full bg-[#0f2231] text-white z-30 flex flex-col shadow-2xl">
            <div className="flex items-center justify-between p-4 border-b border-white/10">
                <h2 className="text-xl font-bold">Game log</h2>
                <button onClick={onClose} className="px-3 py-1 rounded bg-white/10">Close (L)</button>
            </div>
            <div className="p-4 border-b border-white/10 space-y-3">
                {state.players.map((p, i) => (
                    <div key={i}>
                        <div className="flex items-center gap-2 font-semibold">
                            <span className="w-3 h-3 rounded-full" style={{ background: p.color }} />
                            {p.name}
                            <span className="ml-auto flex gap-1">
                                {(["road", "devcard"] as SpendKind[]).map((k) => (
                                    <button
                                        key={k}
                                        onClick={() => onSpend(i, k)}
                                        className="text-xs px-2 py-0.5 rounded bg-white/10 hover:bg-white/20"
                                        title={`Log that ${p.name} bought a ${SPEND_LABEL[k].toLowerCase()}`}
                                    >
                                        + {SPEND_LABEL[k]}
                                    </button>
                                ))}
                            </span>
                        </div>
                        <div className="text-sm opacity-90 pl-5">
                            Got: {RESOURCES.map((r) => `${RES_EMOJI[r]}${t[i].gained[r]}`).join("  ")}
                        </div>
                        <div className="text-sm opacity-70 pl-5">
                            Spent: {RESOURCES.map((r) => `${RES_EMOJI[r]}${t[i].spent[r]}`).join("  ")}
                        </div>
                    </div>
                ))}
            </div>
            <DiceStats state={state} />
            <div className="flex-1 overflow-auto p-4 space-y-2 text-sm">
                {entries.length === 0 && <p className="opacity-60">No rolls yet.</p>}
                {entries.map((e) => {
                    if (e.kind === "spend") {
                        const p = state.players[e.player];
                        return (
                            <div key={e.id} className="opacity-80">
                                <b style={{ color: p?.color }}>{p?.name}</b> built {SPEND_LABEL[e.what].toLowerCase()}
                            </div>
                        );
                    }
                    const p = state.players[e.roller];
                    return (
                        <div key={e.id}>
                            <b style={{ color: p?.color }}>{p?.name}</b> rolled <b>{e.total}</b>
                            {e.dice ? ` (${e.dice[0]}+${e.dice[1]})` : " (entered)"}
                            {e.total === 7 && " · robber"}
                            {e.blocked !== null && " · one hex blocked"}
                            <div className="pl-2">
                                {e.total !== 7 && <GainChips gains={e.gains} players={state.players} />}
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Keyboard help and robber prompt                                     */
/* ------------------------------------------------------------------ */

const KEY_HELP: [string, string][] = [
    ["Space", "Roll the dice"],
    ["2-12 then Enter", "Record a real dice roll instead"],
    ["S", "Before the first roll: everyone rolls for who places first (ties re-roll); shows the placement order"],
    ["U or Ctrl+Z", "Undo the last change (roll, robber, piece, log entry, new board); up to 2 steps back"],
    ["← →", "Change whose roll is next"],
    ["R", "Move the robber (Knight card); a 7 does this on its own"],
    ["N", "Shuffle: deal a new board"],
    ["M", "Change map: cycles the premade maps, then your custom map"],
    ["C", "Load a custom map file (JSON); it is played straight away"],
    ["P", "Players: 3 → 4 → 5 → 6 (5-6 switches to the big board)"],
    ["G", "Game setup: players, colours, map; keys shown on the screen"],
    ["T", "Track pieces with a mouse (optional)"],
    ["L", "Game log (with dice stats)"],
    ["D", "Show or hide the dice stats on the board: how often each number came up vs fair dice"],
    ["F", "Full screen"],
    ["V then a letter", "Fog of war: reveal the hidden hex with that letter (Shift+V twice reveals all)"],
    ["O", "Rotate the board"],
    ["H", "Hide dice and messages"],
    ["?", "Show or hide this help"],
    ["Menus", "Up/Down + Enter, or press the key in brackets on a button (e.g. E = New game). Esc: continue game"],
    ["I (main menu)", "Exit: closes the window (Alt+F4 if the browser keeps it open)"],
    ["Setup", "3-6 players, R B W O G N pick a colour for the highlighted row, M map, Y fog, Z shuffle, S start"],
];

const ROBBER_LETTERS: [string, string][] = [
    [TERRAIN_KEY.wheat, "Grain (wheat)"],
    [TERRAIN_KEY.wood, "Lumber (wood)"],
    [TERRAIN_KEY.brick, "Brick"],
    [TERRAIN_KEY.wool, "Wool (sheep)"],
    [TERRAIN_KEY.ore, "Ore"],
    [TERRAIN_KEY.desert, "Desert"],
];

function KeyHelp() {
    return (
        <div className="absolute inset-0 z-40 bg-black/80 flex items-center justify-center pointer-events-none">
            <div className="rounded-2xl bg-[#13283a] p-6 max-w-3xl w-full text-lg">
                <h2 className="text-2xl font-bold mb-3">Keyboard</h2>
                <div className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
                    {KEY_HELP.map(([k, what]) => (
                        <div key={k} className="contents">
                            <span className="font-mono font-bold text-yellow-300 whitespace-nowrap">{k}</span>
                            <span>{what}</span>
                        </div>
                    ))}
                </div>
                <h3 className="text-xl font-bold mt-4 mb-1">Robber codes</h3>
                <p className="opacity-90">
                    After a 7 (or R), move the robber on the table, then type its hex as number + letter, for
                    example <b>6W</b> for grain 6 or <b>10O</b> for ore 10. <b>D</b> is the desert. If two hexes
                    match, both flash with a number: press it to pick.
                </p>
                <p className="mt-1 opacity-80">
                    {ROBBER_LETTERS.map(([k, n]) => `${k} ${n}`).join(" · ")}
                </p>
                <p className="mt-3 opacity-60 text-base">Any key closes this.</p>
            </div>
        </div>
    );
}

function RobberPanel({
    code,
    candidates,
    pending,
    labels,
}: {
    code: string;
    candidates: number[];
    pending: boolean;
    labels: string[];
}) {
    return (
        <div className="absolute top-28 right-4 w-[380px] rounded-2xl bg-black/85 border-2 border-red-500 px-5 py-4 text-right pointer-events-none">
            <div className="text-2xl font-black text-red-300">{pending ? "Robber: where did it go?" : "Move the robber"}</div>
            <div className="text-lg opacity-90">Move it on the table, then type its hex.</div>
            <div className="my-2 text-6xl font-black tracking-widest font-mono min-h-[1.2em]">
                {code ? code.toUpperCase() : <span className="opacity-30">6W</span>}
            </div>
            {candidates.length > 1 ? (
                <div className="text-xl font-bold text-cyan-300">
                    {candidates.length} hexes match: press {candidates.map((_, i) => i + 1).join(" or ")}
                    <div className="text-base font-normal opacity-80">{labels.join(" · ")}</div>
                </div>
            ) : (
                <div className="text-base opacity-80 leading-snug">
                    {ROBBER_LETTERS.map(([k, n]) => (
                        <div key={k}>
                            <b className="font-mono text-yellow-300">{k}</b> {n}
                        </div>
                    ))}
                    <div className="mt-1 opacity-70">{pending ? "U undoes the 7." : "Esc cancels."}</div>
                </div>
            )}
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export interface TableAppProps {
    /** True for the map-only mirror window. */
    projector: boolean;
    /** False until the caller knows whether this is the projector window. */
    ready: boolean;
    /** URL that opens the projector window. */
    projectorUrl: string;
    sounds: { dice: string; robber: string };
}

/** A custom map loaded from a JSON file is kept here, so it survives reloads. */
const CUSTOM_MAP_KEY = "catan-custom-map";

function loadCustomMap(): MapDef | null {
    try {
        const raw = localStorage.getItem(CUSTOM_MAP_KEY);
        if (!raw) return null;
        const m = validateMap(JSON.parse(raw));
        return typeof m === "string" ? null : m;
    } catch {
        return null;
    }
}

export default function TableApp({ projector, ready, projectorUrl, sounds }: TableAppProps) {
    const viewKey = `${VIEW_KEY}.${projector ? "projector" : "main"}`;

    const [realState, setStateRaw] = useState<TableState | null>(null);
    const [loaded, setLoaded] = useState(false);
    const [view, setViewRaw] = useState<ViewPrefs>(DEFAULT_VIEW);
    const [mode, setMode] = useState<Mode>("play");
    // Projection mapping: J turns it on; 1-4 pick a corner, 0 moves everything.
    const [mapping, setMapping] = useState(false);
    // The main menu is the first thing the table window shows.
    const [menu, setMenu] = useState(true);
    // Fog of war: V waits for the letter shown on a hidden hex.
    const [revealing, setRevealing] = useState(false);
    const revealAllAt = useRef(0);
    const [mapSel, setMapSel] = useState(0);
    const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight });
    const dragPin = useRef<number | null>(null);
    // Mouse drag on the map (mapping mode) moves the board inside the fixed projection area.
    const panDrag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
    // "Fit to table" works with no game running: it shows a sample board to line up.
    const previewGame = useMemo(() => newGame(defaultPlayers(4)), []);
    const previewOnly = mapping && !realState;
    const state = realState ?? (mapping ? previewGame : null);
    useEffect(() => {
        const onResize = () => setVp({ w: window.innerWidth, h: window.innerHeight });
        window.addEventListener("resize", onResize);
        return () => window.removeEventListener("resize", onResize);
    }, []);
    const [selPlayer, setSelPlayer] = useState(0);
    const [showLog, setShowLog] = useState(false);
    const [showHelp, setShowHelp] = useState(false);
    const [setup, setSetup] = useState(false);
    const [customMap, setCustomMap] = useState<MapDef | null>(() => loadCustomMap());
    const mapFileRef = useRef<HTMLInputElement>(null);
    const openMapFile = useCallback(() => mapFileRef.current?.click(), []);
    const mapFileInput = (
        <input
            ref={mapFileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                file
                    .text()
                    .then((text) => {
                        let raw: unknown;
                        try {
                            raw = JSON.parse(text);
                        } catch {
                            setHint(true);
                            return say("That file is not valid JSON.");
                        }
                        const map = validateMap(raw);
                        if (typeof map === "string") return say(map);
                        try {
                            localStorage.setItem(CUSTOM_MAP_KEY, JSON.stringify(map));
                        } catch {
                            // Storage full or blocked: the map still works for this session.
                        }
                        setCustomMap(map);
                        const s = stateRef.current;
                        if (s && !setup) {
                            setState(newGame(s.players, map, Math.random, !!s.fog));
                            setMode("play");
                            setShownRollId(null);
                        }
                        say(`Custom map loaded: ${map.name}. It is in the M cycle and the setup screen.`);
                    })
                    .catch(() => say("Could not read that file."));
            }}
        />
    );
    const [confirmNew, setConfirmNew] = useState(false);
    const [typed, setTyped] = useState("");
    const [active, setActive] = useState(true);
    // Big rolling dice: a physics roll across the map, settle in the middle, then fly to the corner.
    // Set on the start of a roll (faces decided), settled when the dice rest, cleared at the end.
    const [bigDice, setBigDice] = useState<BigDice | null>(null);
    // The total of the roll that has settled, shown in a fixed side panel (it does not travel with the dice).
    // Set when the dice settle (or at once for typed-in rolls), cleared when the next roll starts.
    const [sideTotal, setSideTotal] = useState<number | null>(null);
    const [shownRollId, setShownRollId] = useState<number | null>(null);
    const [dimOthers, setDimOthers] = useState(false);
    const [sevenBanner, setSevenBanner] = useState(false);
    // Robber code being typed (e.g. "6W") and, if it matched several hexes, the ones to pick from.
    const [code, setCode] = useState("");
    const [candidates, setCandidates] = useState<number[]>([]);
    const [notice, setNotice] = useState<string | null>(null);
    // A key that must be pressed twice to wipe a game in progress (N, M or P).
    const [armed, setArmed] = useState<string | null>(null);
    const [hint, setHint] = useState(true);
    const idleTimer = useRef<number | null>(null);
    const typedTimer = useRef<number | null>(null);
    const noticeTimer = useRef<number | null>(null);
    const armedTimer = useRef<number | null>(null);
    const stateRef = useRef<TableState | null>(null);
    stateRef.current = state;

    // Undo: the game as it was before each of the last UNDO_STEPS changes made in this window.
    const history = useRef<TableState[]>([]);
    const [undoLeft, setUndoLeft] = useState(0);
    const setState = useCallback((next: TableState | null, record = true) => {
        const prev = stateRef.current;
        if (record) {
            history.current = prev && next && next !== prev ? [...history.current, prev].slice(-UNDO_STEPS) : next ? history.current : [];
            setUndoLeft(history.current.length);
        }
        stateRef.current = next;
        setStateRaw(next);
        try {
            if (next) localStorage.setItem(STATE_KEY, JSON.stringify(next));
            else localStorage.removeItem(STATE_KEY);
        } catch {
            // storage full or disabled: keep playing in memory
        }
    }, []);

    const setView = useCallback(
        (fn: (v: ViewPrefs) => ViewPrefs) => {
            setViewRaw((v) => {
                const next = fn(v);
                try {
                    localStorage.setItem(viewKey, JSON.stringify(next));
                } catch {
                    // ignore
                }
                return next;
            });
        },
        [viewKey],
    );

    const say = useCallback((msg: string) => {
        setNotice(msg);
        if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
        noticeTimer.current = window.setTimeout(() => setNotice(null), NOTICE_MS);
    }, []);

    // Load saved state and keep in sync with other windows. With no saved game
    // the main window starts a 4-player game straight away, so a keyboard is all
    // that's needed.
    useEffect(() => {
        if (!ready) return;
        let s = loadState();
        if (!s && !projector) {
            s = newGame(defaultPlayers(4));
            try {
                localStorage.setItem(STATE_KEY, JSON.stringify(s));
            } catch {
                // ignore
            }
        }
        setStateRaw(s);
        setView(() => loadView(viewKey));
        const lr = s ? lastRoll(s) : null;
        setShownRollId(lr ? lr.id : null);
        setSideTotal(lr ? lr.total : null);
        setLoaded(true);
        const onStorage = (e: StorageEvent) => {
            if (e.key === STATE_KEY) setStateRaw(loadState());
        };
        window.addEventListener("storage", onStorage);
        return () => window.removeEventListener("storage", onStorage);
    }, [ready, viewKey, setView, projector]);

    useEffect(() => {
        if (!hint) return;
        const t = window.setTimeout(() => setHint(false), 10000);
        return () => window.clearTimeout(t);
    }, [hint]);

    // Dice animation + highlight whenever a new roll shows up (here or from the other window).
    // The result is already decided and saved; this is only the show. The dice are a physics sim (src/diceSim.ts)
    // played back in one rAF loop that writes each die's CSS transform directly (no React state per frame).
    // Production rolls, or before the first of them, the start-of-game placement rolls (same dice show, no production).
    const latestRoll = state ? lastRoll(state) : null;
    const latestPlace = state && !latestRoll ? lastPlacementRoll(state) : null;
    const latest = latestRoll ?? latestPlace;
    const latestIsPlacement = !latestRoll && !!latestPlace;
    const dieEls = useRef<(HTMLDivElement | null)[]>([null, null]);
    // Each die's tumble spin (deg/s per cube axis), written by the roll loop from the sim's angular velocity.
    // The objects stay the same; DieCube reads them every frame.
    const dieSpins = useRef<[Spin, Spin]>([
        { x: 0, y: 0 },
        { x: 0, y: 0 },
    ]);
    useEffect(() => {
        if (!loaded) return;
        if (!latest) {
            setShownRollId(null);
            setBigDice(null);
            setSideTotal(null);
            return;
        }
        if (latest.id === shownRollId) {
            // Back to the roll already on screen (e.g. the newer one was undone mid-tumble): no dice in the air.
            setBigDice(null);
            return;
        }
        // An older roll coming back (a newer one was undone) is shown as it was, without a new tumble or sound.
        if (shownRollId !== null && latest.id < shownRollId) {
            setBigDice(null);
            setShownRollId(latest.id);
            setSideTotal(latest.total);
            return;
        }
        const final = latest.dice;
        const reveal = () => {
            setShownRollId(latest.id);
            setSideTotal(latest.total);
            if (latestIsPlacement) return; // placement order roll: nothing lights up, a 7 is just a number
            setDimOthers(true);
            if (latest.total === 7) {
                playSound(sounds.robber);
                setSevenBanner(true);
            }
        };
        if (!final) {
            // Real dice typed in: no animation, show the result now.
            setBigDice(null);
            reveal();
            return;
        }
        setSideTotal(null); // the next roll starts: the previous total leaves the side panel
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const unit = pxPerUnit(vw, vh); // screen px per physics unit: the board's visible square
        const sidePx = Math.round(DIE_SIDE * unit);
        const sim = new DiceSim();
        // Fixed per die: the axis it tumbles about (set by the throw). The spin rate comes from the physics each frame.
        const axes = [sim.tumbleAxis(0), sim.tumbleAxis(1)] as const;
        for (const s of dieSpins.current) (s.x = 0), (s.y = 0);
        setBigDice({ key: "tmRoll" + Math.random().toString(36).slice(2, 9), faces: final, settled: false, sidePx });
        playSound(sounds.dice, DICE_GAIN);

        // A place: centre in px from the middle of the screen, rotation in degrees, and scale (1 = the physics size, sidePx).
        type Place = { x: number; y: number; deg: number; s: number };
        // Settle spots (enlarged, in the middle) and corner spots (the static corner display), as px from the middle.
        const settleAt = (i: number, deg: number): Place => ({
            x: i === 0 ? -ROLL_SETTLE_GAP_PX : ROLL_SETTLE_GAP_PX,
            y: 0,
            deg: Math.round(deg / 90) * 90, // come to rest square on
            s: (ROLL_ZOOM * CORNER_DIE_PX) / sidePx,
        });
        const cornerAt = (i: number): Place => {
            const left = 16 + i * (CORNER_DIE_PX + CORNER_GAP_PX); // the corner display: left-4, then gap-3
            return {
                x: left + CORNER_DIE_PX / 2 - vw / 2,
                y: 16 + CORNER_DIE_PX / 2 - vh / 2,
                deg: 0,
                s: CORNER_DIE_PX / sidePx,
            };
        };
        const place = (i: number, p: Place) => {
            const el = dieEls.current[i];
            if (el)
                el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) rotate(${p.deg.toFixed(1)}deg) scale(${p.s.toFixed(4)})`;
        };
        const simPlace = (i: 0 | 1): Place => {
            const p: DiePose = sim.pose(i);
            return { x: p.x * unit, y: p.y * unit, deg: (p.angle * 180) / Math.PI, s: 1 };
        };
        const lerpPlace = (a: Place, b: Place, t: number): Place => ({
            x: a.x + (b.x - a.x) * t,
            y: a.y + (b.y - a.y) * t,
            deg: a.deg + (b.deg - a.deg) * t,
            s: a.s + (b.s - a.s) * t,
        });

        // fly (physics) -> tween (ease-out to the middle, growing to ROLL_ZOOM x corner size) -> hold -> return
        // (scale and move back into the top-left corner) -> done.
        let phase: "fly" | "tween" | "hold" | "return" = "fly";
        let phaseStart = 0;
        let from: [Place, Place] = [MID_PLACE, MID_PLACE];
        let last = 0;
        let raf = 0;
        const tick = (now: number): boolean => {
            const dt = last ? (now - last) / 1000 : 0;
            last = now;
            if (phase === "fly") {
                sim.advance(dt);
                // The physics spin drives the cube: each die's angular velocity (rad/s) in deg/s, along its fixed axis.
                for (const i of [0, 1] as const) {
                    const deg = (sim.angularVelocity(i) * 180) / Math.PI;
                    dieSpins.current[i].x = deg * axes[i].x;
                    dieSpins.current[i].y = deg * axes[i].y;
                }
                if (!sim.isFinished()) {
                    place(0, simPlace(0));
                    place(1, simPlace(1));
                    return true;
                }
                // Both dice have come to rest (or the max flight time ran out): show the decided faces.
                from = [simPlace(0), simPlace(1)];
                phase = "tween";
                phaseStart = now;
                setBigDice((d) => (d ? { ...d, settled: true } : d));
                reveal();
            }
            const elapsed = now - phaseStart;
            if (phase === "tween") {
                const t = Math.min(1, elapsed / ROLL_TWEEN_MS);
                const e = easeOutCubic(t);
                for (const i of [0, 1] as const) place(i, lerpPlace(from[i], settleAt(i, from[i].deg), e));
                if (t >= 1) {
                    phase = "hold";
                    phaseStart = now;
                    from = [settleAt(0, from[0].deg), settleAt(1, from[1].deg)];
                }
                return true;
            }
            if (phase === "hold") {
                place(0, from[0]);
                place(1, from[1]);
                if (elapsed >= ROLL_SETTLE_MS) {
                    phase = "return";
                    phaseStart = now;
                }
                return true;
            }
            // return: fly back to the top-left corner, then the corner panel shows the dice again.
            const t = Math.min(1, (now - phaseStart) / ROLL_RETURN_MS);
            const e = easeInOutCubic(t);
            for (const i of [0, 1] as const) place(i, lerpPlace(from[i], cornerAt(i), e));
            if (t >= 1) {
                setBigDice(null);
                return false;
            }
            return true;
        };
        let cancelled = false;
        const loop = (now: number) => {
            raf = 0;
            if (cancelled) return;
            if (tick(now)) raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
        return () => {
            cancelled = true;
            if (raf) cancelAnimationFrame(raf);
            // Stopped mid-roll (undo, new board): clear the dice, or rolling would stay blocked.
            setBigDice(null);
        };
    }, [latest?.id, loaded]);

    useEffect(() => {
        if (!dimOthers) return;
        const t = window.setTimeout(() => setDimOthers(false), HIGHLIGHT_MS);
        return () => window.clearTimeout(t);
    }, [dimOthers, shownRollId]);

    useEffect(() => {
        if (!sevenBanner) return;
        const t = window.setTimeout(() => setSevenBanner(false), SEVEN_BANNER_MS);
        return () => window.clearTimeout(t);
    }, [sevenBanner, shownRollId]);

    // Leaving robber mode (robber placed, roll undone, other window) clears the code.
    const robberActive = !!state && (mode === "robber" || state.robberPending);
    useEffect(() => {
        if (!robberActive) {
            setCode("");
            setCandidates([]);
        }
    }, [robberActive]);

    const shown = latestRoll && latestRoll.id === shownRollId ? latestRoll : null;

    // Auto-hide controls so the projector shows only the map.
    const poke = useCallback(() => {
        setActive(true);
        if (idleTimer.current) window.clearTimeout(idleTimer.current);
        idleTimer.current = window.setTimeout(() => setActive(false), IDLE_HIDE_MS);
    }, []);
    useEffect(() => {
        poke();
        window.addEventListener("mousemove", poke);
        window.addEventListener("touchstart", poke);
        return () => {
            window.removeEventListener("mousemove", poke);
            window.removeEventListener("touchstart", poke);
        };
    }, [poke]);

    const doRoll = useCallback(() => {
        const s = stateRef.current;
        if (!s || bigDice) return;
        if (s.robberPending) {
            say("Place the robber first: type its hex, like 6W.");
            return;
        }
        const d = rollDice();
        if (placementOpen(s)) return setState(placementRoll(s, d[0] + d[1], d));
        setState(applyRoll(s, d[0] + d[1], d));
    }, [bigDice, setState, say]);

    const enterRoll = useCallback(
        (total: number) => {
            const s = stateRef.current;
            if (!s) return;
            if (s.robberPending) {
                say("Place the robber first: type its hex, like 6W.");
                return;
            }
            if (placementOpen(s)) return setState(placementRoll(s, total, null));
            setState(applyRoll(s, total, null));
        },
        [setState, say],
    );

    const undo = useCallback(() => {
        const s = stateRef.current;
        const prev = history.current[history.current.length - 1];
        if (!s || !prev) return say("Nothing more to undo (U takes back the last 2 changes).");
        history.current = history.current.slice(0, -1);
        setUndoLeft(history.current.length);
        setState({ ...prev, showStats: s.showStats }, false); // the stats display is not part of what undo takes back
        setMode("play");
        setCode("");
        setCandidates([]);
        setTyped("");
        const left = history.current.length;
        say(`Undone: ${describeChange(prev, s)}.${left ? ` U once more undoes one more.` : ""}`);
    }, [setState, say]);

    const toggleFullscreen = useCallback(() => {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
        else document.documentElement.requestFullscreen().catch(() => undefined);
    }, []);

    const openProjector = useCallback(() => {
        window.open(projectorUrl, "catan-table-projector", "popup,width=1280,height=720");
    }, [projectorUrl]);

    const placeRobber = useCallback(
        (id: number) => {
            const s = stateRef.current;
            if (!s || s.fog?.[id]) return; // hexes in the fog cannot take the robber
            setState(moveRobber(s, id));
            setMode("play");
            setCode("");
            setCandidates([]);
            say(`Robber on ${hexLabel(s.board.hexes[id])}. It produces nothing until the robber moves.`);
        },
        [setState, say],
    );

    const onHex = useCallback(
        (id: number) => {
            const s = stateRef.current;
            if (!s || id === s.robber) return;
            placeRobber(id);
        },
        [placeRobber],
    );

    const onVertex = useCallback(
        (key: string) => {
            const s = stateRef.current;
            if (!s) return;
            const next = cycleBuilding(s, key, selPlayer);
            setState(next);
            if (s.fog && next.fog) {
                const lifted = Object.keys(s.fog).length - Object.keys(next.fog).length;
                if (lifted > 0) say(`Fog lifted: ${lifted} hex${lifted === 1 ? "" : "es"} revealed.`);
            }
        },
        [selPlayer, setState, say],
    );

    /** Reads the robber code typed so far and acts on it. */
    const robberCode = useCallback(
        (next: string) => {
            const s = stateRef.current;
            if (!s) return;
            const r = matchRobberCode(s.board, next, s.robber, s.fog);
            if (r.status === "empty" || r.status === "partial") {
                setCode(next);
                setCandidates([]);
                if (r.status === "partial" && !r.terrain && /^\d+$/.test(next)) say("Now the resource letter, e.g. 6W");
            } else if (r.status === "none") {
                setCode("");
                setCandidates([]);
                if (!r.terrain && r.number !== null) return say("Numbers run 2 to 12");
                const name = r.terrain ? (r.terrain === "desert" ? "Desert" : RESOURCE_LABEL[r.terrain]) : null;
                say(
                    !name
                        ? `Use ${ROBBER_LETTERS.map(([k]) => k).join(" ")} for the resource, then the number.`
                        : r.terrain === "desert"
                          ? "The robber is already on the only desert."
                          : `No ${name} ${r.number ?? ""} to move to. Try again.`,
                );
            } else if (r.hexes.length === 1) {
                placeRobber(r.hexes[0]);
            } else {
                setCode(next);
                setCandidates(r.hexes);
            }
        },
        [placeRobber, say],
    );

    /** N, M and P wipe the board: once the game has started they need a second press. */
    const confirmed = useCallback(
        (key: string, what: string) => {
            const s = stateRef.current;
            if (!s || !gameStarted(s) || armed === key) {
                setArmed(null);
                return true;
            }
            setArmed(key);
            if (armedTimer.current) window.clearTimeout(armedTimer.current);
            armedTimer.current = window.setTimeout(() => setArmed(null), CONFIRM_MS);
            say(`Press ${key} again to ${what}. This clears the rolls and log of this game.`);
            return false;
        },
        [armed, say],
    );

    const freshBoard = useCallback(
        (next: TableState, msg: string) => {
            setState(next);
            setMode("play");
            setShownRollId(null);
            setHint(true);
            say(msg);
        },
        [setState, say],
    );

    // Leave the "reveal which hex?" prompt if the fog goes away or another screen opens.
    useEffect(() => {
        if (!state?.fog || menu || setup || mapping) setRevealing(false);
    }, [state?.fog, menu, setup, mapping]);

    // Keyboard shortcuts.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const s = stateRef.current;
            if (!s || setup || menu) return;
            const k = e.key;
            // Space only rolls. If a native control has focus (a select, or a button left focused by a mouse click or Tab),
            // Space would open or press that control instead, so take focus away first and let the roll run.
            let spaceUnfocused = false;
            if (k === " " || k === "Spacebar") {
                const focused = document.activeElement;
                if (focused instanceof HTMLSelectElement || focused instanceof HTMLButtonElement || focused instanceof HTMLInputElement) {
                    e.preventDefault();
                    focused.blur();
                    spaceUnfocused = true;
                }
            }
            if (!spaceUnfocused && (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) return;
            if (e.altKey) return; // leave Alt+F4 and friends to the system
            if (k === "j" || k === "J") {
                setMapping((on) => !on);
                if (mapping && previewOnly) setMenu(true);
                return;
            }
            if (mapping) {
                const step = e.shiftKey ? 0.01 : 0.002;
                const arrows: Record<string, [number, number]> = {
                    ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
                };
                if (!e.ctrlKey && arrows[k]) { // plain arrows: move the map inside the fixed projection area
                    e.preventDefault();
                    const [dx, dy] = arrows[k];
                    setView((v) => ({ ...v, panX: +((v.panX || 0) + dx * 0.02 / step).toFixed(3), panY: +((v.panY || 0) + dy * 0.02 / step).toFixed(3) }));
                    return;
                }
                if (e.ctrlKey && arrows[k]) { // Ctrl+arrows: move the picked projection corner
                    e.preventDefault();
                    const [dx, dy] = arrows[k];
                    setView((v) => ({
                        ...v,
                        pins: v.pins.map((p, i) => (mapSel === 0 || Math.floor(i / 2) === mapSel - 1 ? p + (i % 2 ? dy : dx) : p)),
                    }));
                    return;
                }
                if (/^[0-4]$/.test(k)) return setMapSel(Number(k));
                if (k === "+" || k === "=") return setView((v) => ({ ...v, zoom: Math.min(2, +(v.zoom + 0.02).toFixed(2)) }));
                if (k === "-" || k === "_") return setView((v) => ({ ...v, zoom: Math.max(0.3, +(v.zoom - 0.02).toFixed(2)) }));
                if (k === "r" || k === "R") return setView((v) => ({ ...v, pins: NO_PINS }));
                if (k === "c" || k === "C") return setView((v) => ({ ...v, panX: 0, panY: 0 }));
                if (k === "Escape" || k === "Enter") {
                    setMapping(false);
                    if (previewOnly) setMenu(true);
                    return;
                }
                if (previewOnly) return; // the sample board is not a game: no rolls or edits
            }
            if (showHelp && !projector) {
                setShowHelp(false);
                return;
            }

            // Fog of war: V then the letter on a hidden hex reveals it; Shift+V (twice) reveals everything.
            if (k.toLowerCase() !== "v" && k !== "Shift") revealAllAt.current = 0;
            if (!projector && s.fog && !mapping && !e.ctrlKey && !e.metaKey) {
                if (revealing) {
                    if (k === "Escape") return setRevealing(false);
                    if (/^[a-zA-Z]$/.test(k)) {
                        const r = revealHex(s, k);
                        setRevealing(false);
                        if (r.hex === null) return say(`No hidden hex "${k.toUpperCase()}". Press V to try again.`);
                        setState(r.state);
                        return say(`Revealed ${hexLabel(s.board.hexes[r.hex])}.`);
                    }
                    return;
                }
                if (k.toLowerCase() === "v") {
                    if (Object.keys(s.fog).length === 0) return say("Nothing left in the fog.");
                    if (e.shiftKey) {
                        const now = Date.now();
                        if (now - revealAllAt.current < 4000) {
                            revealAllAt.current = 0;
                            setState(revealAll(s));
                            return say("The whole board is revealed.");
                        }
                        revealAllAt.current = now;
                        return say("Press Shift+V again to reveal the whole board.");
                    }
                    return setRevealing(true);
                }
            }

            // Robber mode first: letters are resource codes there (O is ore, L lumber...).
            if (!projector && robberActive && !e.ctrlKey && !e.metaKey) {
                if (/^[a-zA-Z]$/.test(k) && terrainForKey(k)) {
                    // Number first: a letter completes a typed number (6 then W = 6W); otherwise it starts a code.
                    return robberCode(/^\d+$/.test(code) ? code + k : k);
                }
                if (/^[a-zA-Z]$/.test(k) && !"URFH".includes(k.toUpperCase())) {
                    // Unbound letter: swallow it rather than let it fire a global shortcut.
                    return say("Use W L B S O D");
                }
                if (/^[0-9]$/.test(k)) {
                    if (candidates.length > 1) {
                        const i = Number(k) - 1;
                        if (i >= 0 && i < candidates.length) placeRobber(candidates[i]);
                        else say(`Press ${candidates.map((_, j) => j + 1).join(" or ")}.`);
                        return;
                    }
                    // A letter typed first (W then 6): the number has to come first, so clear it and say so.
                    if (/^[a-zA-Z]$/.test(code)) {
                        setCode("");
                        return say("Number first: type 6W");
                    }
                    return robberCode(code + k);
                }
                if (k === "Backspace") {
                    setCandidates([]);
                    return setCode((c) => c.slice(0, -1));
                }
                if (k === "Escape") {
                    if (code || candidates.length) {
                        setCode("");
                        setCandidates([]);
                    } else if (mode === "robber" && !s.robberPending) {
                        setMode("play");
                    } else {
                        say("After a 7 the robber has to move. Type its hex, or U to undo the 7.");
                    }
                    return;
                }
                if (k === " " || k === "Enter") {
                    e.preventDefault();
                    return say("Type the robber's hex first, like 6W.");
                }
            }

            if (k === "Tab") {
                e.preventDefault();
                return setMenu(true);
            }
            if (k === "f" || k === "F") return toggleFullscreen();
            if (k === "o" || k === "O") return setView((v) => ({ ...v, rotation: (v.rotation + 90) % 360 }));
            if (k === "h" || k === "H") return setView((v) => ({ ...v, hud: !v.hud }));
            if (projector) return;
            if (k === "?" || k === "/") return setShowHelp(true);
            if (k === "Escape" && placementOpen(s)) {
                setTyped("");
                setState(cancelPlacement(s));
                return say("Placement roll cancelled.");
            }
            if (k === "Escape") {
                setTyped("");
                setMode("play");
                setShowLog(false);
                setArmed(null);
                return;
            }
            if (mode === "pieces" && /^[1-6]$/.test(k)) {
                const i = Number(k) - 1;
                if (i < s.players.length) setSelPlayer(i);
                return;
            }
            if (/^[0-9]$/.test(k)) {
                const next = (typed + k).slice(-2);
                setTyped(next);
                if (typedTimer.current) window.clearTimeout(typedTimer.current);
                typedTimer.current = window.setTimeout(() => setTyped(""), 4000);
                return;
            }
            if (k === "Backspace") return setTyped((t) => t.slice(0, -1));
            if (k === " " || k === "Enter") {
                e.preventDefault();
                if (k === "Enter" && typed) {
                    const n = Number(typed);
                    setTyped("");
                    if (n >= 2 && n <= 12) enterRoll(n);
                    else say("A roll is 2 to 12.");
                    return;
                }
                return doRoll();
            }
            if ((k === "z" || k === "Z") && (e.ctrlKey || e.metaKey)) return undo();
            if (e.ctrlKey || e.metaKey) return;
            const K = k.toUpperCase();
            if (K === "U") return undo();
            if (K === "R") {
                // After a 7 the robber prompt is already up and cannot be closed: R only says what to do.
                if (s.robberPending) return say("Move the robber, then type its hex, like 6W. U undoes the 7.");
                setMode((m) => (m === "robber" ? "play" : "robber"));
                return;
            }
            if (K === "N") {
                if (confirmed("N", "deal a new board")) {
                    freshBoard(newGame(s.players, s.board.layout, Math.random, !!s.fog), `New board dealt: ${s.board.mapName}.`);
                }
                return;
            }
            if (K === "M") {
                // Cycle through the premade maps, then the custom map if one is loaded.
                const ids = customMap ? [...PREMADE_MAP_IDS, "custom"] : PREMADE_MAP_IDS;
                const at = ids.indexOf(s.board.map);
                const nextId = ids[(at + 1) % ids.length];
                const next = nextId === "custom" ? customMap : premadeMap(nextId);
                if (next && confirmed("M", `switch to ${next.name}`)) {
                    freshBoard(newGame(s.players, next, Math.random, !!s.fog), `Map: ${next.name}.`);
                }
                return;
            }
            if (K === "C") {
                openMapFile();
                return;
            }
            if (K === "P") {
                const count = s.players.length >= 6 ? 3 : s.players.length + 1;
                if (confirmed("P", `change to ${count} players`)) {
                    const next = cancelPlacement(withPlayerCount(s, count));
                    const resized = next.board !== s.board;
                    if (resized) {
                        freshBoard(next, `${count} players: ${next.board.mapName}.`);
                    } else {
                        setState(next);
                        say(`${count} players: ${next.players.map((p) => p.name).join(", ")}.`);
                    }
                }
                return;
            }
            if (K === "S") {
                if (gameStarted(s)) return say("Who places first is rolled before the game's first roll.");
                if (s.placement) {
                    setState(cancelPlacement(s));
                    return say("Placement roll cancelled.");
                }
                setState(startPlacement(s));
                return say("Roll for who places first: each player rolls in turn with Space. Highest goes first.");
            }
            if (K === "G") return setSetup(true);
            if (K === "T") return setMode((m) => (m === "pieces" ? "play" : "pieces"));
            if (K === "L") return setShowLog((x) => !x);
            if (K === "D") {
                // A display setting, not a game change: not an undo step.
                setState({ ...s, showStats: !s.showStats }, false);
                return say(s.showStats ? "Dice stats hidden." : "Dice stats on the board. D hides them.");
            }
            if ((k === "ArrowRight" || k === "ArrowLeft") && placementOpen(s))
                return say("The placement roll goes in turn order. U undoes a roll, Esc cancels.");
            if (k === "ArrowRight") return setState({ ...s, nextRoller: (s.nextRoller + 1) % s.players.length });
            if (k === "ArrowLeft")
                return setState({ ...s, nextRoller: (s.nextRoller + s.players.length - 1) % s.players.length });
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [
        setup,
        menu,
        projector,
        mapping,
        revealing,
        previewOnly,
        mapSel,
        mode,
        typed,
        code,
        candidates,
        robberActive,
        showHelp,
        doRoll,
        enterRoll,
        undo,
        say,
        setView,
        setState,
        toggleFullscreen,
        robberCode,
        placeRobber,
        confirmed,
        freshBoard,
        customMap,
        openMapFile,
    ]);

    useEffect(() => {
        document.title = projector ? "Projector · Table mode" : "Table mode";
    }, [projector]);

    if (!loaded) {
        return <div className="fixed inset-0 bg-black" />;
    }

    if (!projector && menu) {
        return (
            <>
                {mapFileInput}
                <MainMenu
                    summary={state ? `${state.players.length} players · ${state.board.mapName}` : null}
                    onContinue={() => setMenu(false)}
                    onNew={() => {
                        setMenu(false);
                        setSetup(true);
                    }}
                    onFit={() => {
                        setMenu(false);
                        setMapping(true);
                    }}
                    onEnd={() => {
                        setState(null);
                        setMode("play");
                        setSelPlayer(0);
                        setShownRollId(null);
                        setShowLog(false);
                        setCode("");
                        setCandidates([]);
                    }}
                    onKeys={() => {
                        setMenu(false);
                        setShowHelp(true);
                    }}
                    onFullscreen={toggleFullscreen}
                />
            </>
        );
    }

    if (!projector && (setup || !state)) {
        return (
            <>
                {mapFileInput}
                <SetupScreen
                    onCancel={state ? () => setSetup(false) : undefined}
                    onMenu={() => {
                        setSetup(false);
                        setMenu(true);
                    }}
                    customMap={customMap}
                    onLoadMap={openMapFile}
                    onStart={(players, map, fog) => {
                        setState(newGame(players, map, Math.random, fog));
                        setSetup(false);
                        setMode("play");
                        setSelPlayer(0);
                        setShownRollId(null);
                    }}
                />
            </>
        );
    }

    if (!state) {
        return (
            <div className="fixed inset-0 bg-black text-white/60 flex items-center justify-center text-2xl">
                Waiting for a game. Start one in the main table window.
            </div>
        );
    }

    const roller = state.players[state.nextRoller];
    const lastRoller = shown ? state.players[shown.roller] : null;
    const controlsVisible = !projector && (active || mode === "pieces" || showLog || confirmNew);
    const started = gameStarted(state);

    return (
        <>
            {mapFileInput}
        <div
            className="fixed inset-0 z-40 bg-black overflow-hidden select-none text-white"
            style={{ cursor: controlsVisible ? undefined : "none" }}
        >
            <style>{`
                @keyframes tmPulse { 0%,100% { opacity: 1 } 50% { opacity: .35 } }
                .tm-pulse { animation: tmPulse 0.9s ease-in-out infinite; will-change: opacity; }
                @keyframes tmFlash { 0%,100% { opacity: 1 } 50% { opacity: .2 } }
                .tm-flash { animation: tmFlash 0.6s ease-in-out infinite; will-change: opacity; }
                @keyframes tmSeven { 0%,100% { box-shadow: inset 0 0 0 14px rgba(255,40,40,.95) } 50% { box-shadow: inset 0 0 0 14px rgba(255,40,40,.15) } }
                .tm-seven { animation: tmSeven 0.7s ease-in-out infinite; }
            `}</style>

            <div
                className="absolute inset-0"
                onPointerDown={(e) => {
                    if (!mapping || dragPin.current !== null) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    panDrag.current = { x: e.clientX, y: e.clientY, px: view.panX || 0, py: view.panY || 0 };
                }}
                onPointerMove={(e) => {
                    const d = panDrag.current;
                    if (!d || dragPin.current !== null) return;
                    const r = e.currentTarget.getBoundingClientRect();
                    const k = 2 / Math.min(r.width, r.height); // board half-size per screen pixel
                    setView((v) => ({
                        ...v,
                        panX: +(d.px + (e.clientX - d.x) * k).toFixed(3),
                        panY: +(d.py + (e.clientY - d.y) * k).toFixed(3),
                    }));
                }}
                onPointerUp={() => (panDrag.current = null)}
                onPointerCancel={() => (panDrag.current = null)}
                style={
                    view.pins.some((p) => p !== 0)
                        ? {
                              transformOrigin: "0 0",
                              transform: quadMatrix(vp.w, vp.h, [
                                  view.pins[0] * vp.w, view.pins[1] * vp.h,
                                  vp.w + view.pins[2] * vp.w, view.pins[3] * vp.h,
                                  vp.w + view.pins[4] * vp.w, vp.h + view.pins[5] * vp.h,
                                  view.pins[6] * vp.w, vp.h + view.pins[7] * vp.h,
                              ]),
                          }
                        : undefined
                }
            >
                {mapping && (
                    // Alignment grid that warps with the board.
                    <div
                        className="absolute inset-0 pointer-events-none z-20"
                        style={{
                            border: "4px solid #50dcff",
                            backgroundImage:
                                "linear-gradient(to right, rgba(80,220,255,.45) 2px, transparent 2px), linear-gradient(to bottom, rgba(80,220,255,.45) 2px, transparent 2px)",
                            backgroundSize: "10% 10%",
                        }}
                    />
                )}
                <BoardSvg
                    state={state}
                    view={view}
                    highlight={shown}
                    dimOthers={dimOthers}
                    mode={mode}
                    showCorners={!projector && mode === "pieces"}
                    candidates={candidates}
                    onHex={onHex}
                    onVertex={onVertex}
                />
            </div>

            {mapping && (
                <>
                    {[0, 1, 2, 3].map((i) => {
                        const bx = i === 1 || i === 2 ? vp.w : 0;
                        const by = i >= 2 ? vp.h : 0;
                        const x = bx + view.pins[i * 2] * vp.w;
                        const y = by + view.pins[i * 2 + 1] * vp.h;
                        return (
                            <div
                                key={i}
                                onPointerDown={(e) => {
                                    e.currentTarget.setPointerCapture(e.pointerId);
                                    dragPin.current = i;
                                    setMapSel(i + 1);
                                }}
                                onPointerMove={(e) => {
                                    if (dragPin.current !== i) return;
                                    const nx = (e.clientX - bx) / vp.w, ny = (e.clientY - by) / vp.h;
                                    setView((v) => ({ ...v, pins: v.pins.map((p, k) => (k === i * 2 ? nx : k === i * 2 + 1 ? ny : p)) }));
                                }}
                                onPointerUp={() => (dragPin.current = null)}
                                className="absolute z-50 rounded-full flex items-center justify-center text-black font-black"
                                style={{
                                    left: x - 22, top: y - 22, width: 44, height: 44, touchAction: "none", cursor: "grab",
                                    background: mapSel === i + 1 || mapSel === 0 ? "#ffe14d" : "#50dcff",
                                    border: "3px solid #000",
                                }}
                            >
                                {i + 1}
                            </div>
                        );
                    })}
                    <div className="absolute z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-black/75 px-5 py-3 text-center text-lg pointer-events-none">
                        <div className="font-bold">Fit the map to the table</div>
                        <div>1-4 pick a corner (or drag it) &middot; 0 moves everything</div>
                        <div>Arrows move the map &middot; Ctrl+arrows move the picked corner (1-4) &middot; C centre &middot; + / &minus; scale the tiles &middot; O rotate &middot; R reset &middot; J or Enter done</div>
                    </div>
                    <div className="absolute z-50 left-1/2 bottom-8 -translate-x-1/2 flex items-center gap-3 rounded-2xl bg-black/75 px-4 py-2 text-lg">
                        <span className="opacity-70">Tile scale</span>
                        <button
                            onClick={() => setView((v) => ({ ...v, zoom: Math.max(0.3, +(v.zoom - 0.02).toFixed(2)) }))}
                            className="w-10 h-10 rounded-lg bg-white/15 text-2xl leading-none"
                        >
                            &minus;
                        </button>
                        <span className="w-16 text-center font-bold">{Math.round(view.zoom * 100)}%</span>
                        <button
                            onClick={() => setView((v) => ({ ...v, zoom: Math.min(2, +(v.zoom + 0.02).toFixed(2)) }))}
                            className="w-10 h-10 rounded-lg bg-white/15 text-2xl leading-none"
                        >
                            +
                        </button>
                        <button onClick={() => setView((v) => ({ ...v, zoom: DEFAULT_VIEW.zoom }))} className="px-3 h-10 rounded-lg bg-white/15">
                            Reset
                        </button>
                        <span className="opacity-70 ml-2">Move map</span>
                        {([["←", -1, 0], ["↑", 0, -1], ["↓", 0, 1], ["→", 1, 0]] as const).map(([label, dx, dy]) => (
                            <button
                                key={label}
                                onClick={() => setView((v) => ({ ...v, panX: +((v.panX || 0) + dx * 0.02).toFixed(3), panY: +((v.panY || 0) + dy * 0.02).toFixed(3) }))}
                                className="w-10 h-10 rounded-lg bg-white/15 text-xl leading-none"
                            >
                                {label}
                            </button>
                        ))}
                        <button onClick={() => setView((v) => ({ ...v, panX: 0, panY: 0 }))} className="px-3 h-10 rounded-lg bg-white/15">
                            Centre
                        </button>
                    </div>
                </>
            )}

            {/* Red flashing frame while the robber waits to be placed after a 7 */}
            {state.robberPending && shown?.total === 7 && <div className="absolute inset-0 tm-seven pointer-events-none" />}

            {view.hud && (
                <>
                    {/* Dice and roller, top left */}
                    <div className="absolute top-4 left-4 flex items-center gap-3 pointer-events-none">
                        {shown && !bigDice ? (
                            <>
                                {shown.dice ? (
                                    <>
                                        <DieFace value={shown.dice[0]} />
                                        <DieFace value={shown.dice[1]} />
                                    </>
                                ) : null}
                                <div
                                    className="text-6xl font-black px-4 py-1 rounded-2xl"
                                    style={{
                                        background: lastRoller?.color,
                                        color: lastRoller ? textColorOn(lastRoller.color) : undefined,
                                    }}
                                >
                                    {shown.total}
                                </div>
                            </>
                        ) : null}
                    </div>

                    {/* Placement order roll, top middle, until the game's first roll */}
                    {state.placement && !latestRoll && (
                        <div className="absolute top-4 left-1/2 -translate-x-1/2 pointer-events-none z-20">
                            <PlacementPanel state={state} hideId={latestPlace && latestPlace.id !== shownRollId ? latestPlace.id : null} />
                        </div>
                    )}

                    {/* Whose roll is next, top right */}
                    <div className="absolute top-4 right-4 text-right pointer-events-none">
                        {shown && lastRoller && (
                            <div className="text-lg opacity-80">
                                {lastRoller.name} rolled {shown.total}
                            </div>
                        )}
                        {/* Hidden while the placement order is rolled (its panel says who rolls), until the result shows */}
                        {!(state.placement && !latestRoll && (placementOpen(state) || (latestPlace && latestPlace.id !== shownRollId))) && (
                            <div className="text-2xl font-bold">
                                Next roll:{" "}
                                <span
                                    className="px-3 py-0.5 rounded-lg"
                                    style={{ background: roller?.color, color: roller ? textColorOn(roller.color) : undefined }}
                                >
                                    {roller?.name}
                                </span>
                            </div>
                        )}
                    </div>

                </>
            )}

            {/* Bottom right: what the roll produced (with the HUD), above the build costs (always shown) */}
            <div className="absolute right-4 bottom-4 flex flex-col items-end gap-3 pointer-events-none">
                {view.hud && shown && !bigDice && shown.total !== 7 && Object.keys(shown.gains).length > 0 && (
                    <div className="rounded-2xl bg-black/70 px-3 py-2 text-2xl max-w-[340px] flex flex-col items-end">
                        <GainChips gains={shown.gains} players={state.players} />
                    </div>
                )}
                <BuildCosts />
            </div>

            {/* Rolling dice: two physics dice (src/diceSim.ts) tumble across the map as bare faces (no box), settle
                side by side in the middle at ROLL_ZOOM x corner size, then shrink back into the top-left corner. The
                rAF loop sets each die's transform (translate, rotate, scale); H hides them.
                The total is not on the dice (see the side panel below). */}
            {bigDice && view.hud && (
                <div key={bigDice.key} className="contents">
                    {([0, 1] as const).map((i) => (
                        <div
                            key={i}
                            ref={(el) => {
                                dieEls.current[i] = el;
                            }}
                            className="absolute left-1/2 top-1/2 pointer-events-none z-30"
                            style={{
                                width: bigDice.sidePx,
                                height: bigDice.sidePx,
                                marginLeft: -bigDice.sidePx / 2,
                                marginTop: -bigDice.sidePx / 2,
                                willChange: "transform",
                            }}
                        >
                            <DieCube value={bigDice.faces[i]} settled={bigDice.settled} size={bigDice.sidePx} spin={dieSpins.current[i]} />
                        </div>
                    ))}
                </div>
            )}

            {/* The settled total: a fixed vertical pill on the right edge, centred. It does not move or fly; it
                appears when the dice settle and is cleared when the next roll starts. H hides it with the rest. */}
            {view.hud && sideTotal !== null && (
                <div className="absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none z-30">
                    <div
                        className={`rounded-full bg-black/70 px-5 py-6 text-6xl font-black flex items-center justify-center min-w-[7rem] ${sideTotal === 7 ? "text-red-400" : ""}`}
                    >
                        {sideTotal}
                    </div>
                </div>
            )}

            {/* Seven: big warning */}
            {view.hud && sevenBanner && shown?.total === 7 && !bigDice && !code && (
                <div className="absolute inset-x-0 top-1/3 flex justify-center pointer-events-none z-30">
                    <div className="rounded-3xl bg-red-700/95 border-4 border-white px-10 py-6 text-center shadow-2xl max-w-3xl">
                        <div className="text-7xl font-black">7: ROBBER!</div>
                        <div className="text-3xl font-bold mt-2">Anyone with more than 7 cards discards half.</div>
                        <div className="text-2xl mt-2">
                            {projector ? "Move the robber." : "Move the robber, then type its hex, like 6W."}
                        </div>
                    </div>
                </div>
            )}

            {/* Bottom left: dice stats (D), with the robber-blocks message under it */}
            <div className="absolute left-4 bottom-4 flex flex-col items-start gap-3 pointer-events-none">
                {state.showStats && <DiceStats state={state} compact />}
                {view.hud && shown && shown.blocked !== null && shown.blocked === state.robber && !bigDice && (
                    <div className="rounded-xl bg-black/75 px-4 py-2 text-xl text-red-300">
                        Robber blocks {hexLabel(state.board.hexes[shown.blocked])}
                    </div>
                )}
            </div>

            {typed && !projector && (
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-black/80 px-10 py-6 text-center pointer-events-none">
                    <div className="text-7xl font-black">{typed}</div>
                    <div className="opacity-70 mt-2">Enter to record this roll · Esc to cancel</div>
                </div>
            )}

            {robberActive && !projector && !(bigDice && !bigDice.settled) && (
                <RobberPanel
                    code={code}
                    candidates={candidates}
                    pending={state.robberPending}
                    labels={candidates.map((id, i) => `${i + 1}: ${hexLabel(state.board.hexes[id])}`)}
                />
            )}

            {mode === "pieces" && !projector && (
                <div className="absolute top-28 right-4 max-w-sm rounded-xl bg-black/75 px-4 py-2 text-lg text-right pointer-events-none">
                    Click a corner: settlement, click again: city, again: remove. Keys 1-6 pick the player. T or Esc
                    to finish.
                </div>
            )}

            {notice && !projector && (
                <div className="absolute bottom-6 left-1/2 -translate-x-1/2 rounded-xl bg-black/85 px-6 py-3 text-2xl text-center pointer-events-none z-30 max-w-[80vw]">
                    {notice}
                </div>
            )}

            {hint && !projector && !notice && !robberActive && (
                <div className="absolute bottom-6 left-1/2 -translate-x-1/2 rounded-xl bg-black/70 px-5 py-2 text-xl text-center whitespace-nowrap pointer-events-none">
                    {state.players.length} players · {state.board.mapName} · Space rolls
                    {!gameStarted(state) && !state.placement && " · S rolls for who places first"} · ? shows all keys
                    {state.fog && Object.keys(state.fog).length > 0 && ` · Fog: ${Object.keys(state.fog).length} hidden, V reveals`}
                </div>
            )}

            {revealing && (
                <div className="absolute bottom-6 left-1/2 -translate-x-1/2 rounded-xl bg-[#32485d]/95 px-6 py-3 text-2xl text-center pointer-events-none z-30">
                    Reveal which hex? Press the letter on it · Esc cancels
                </div>
            )}

            {showHelp && !projector && <KeyHelp />}

            {showLog && !projector && (
                <LogPanel
                    state={state}
                    onClose={() => setShowLog(false)}
                    onSpend={(p, what) => setState(logSpend(state, p, what))}
                />
            )}

            {confirmNew && (
                <div className="absolute inset-0 z-40 bg-black/70 flex items-center justify-center">
                    <div className="rounded-2xl bg-[#13283a] p-6 max-w-md">
                        <p className="text-lg mb-4">Start a new game? The current board, pieces and log are cleared.</p>
                        <div className="flex gap-3">
                            <button
                                className="px-4 py-2 rounded-lg bg-yellow-400 text-black font-bold"
                                onClick={() => {
                                    setConfirmNew(false);
                                    setSetup(true);
                                }}
                            >
                                New game
                            </button>
                            <button className="px-4 py-2 rounded-lg bg-white/10" onClick={() => setConfirmNew(false)}>
                                Cancel
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Mouse toolbar: optional, hides when the mouse is still */}
            <div
                className="absolute left-0 top-32 bottom-0 w-[290px] z-20 transition-opacity duration-300 overflow-auto"
                style={{ opacity: controlsVisible ? 1 : 0, pointerEvents: controlsVisible ? "auto" : "none" }}
            >
                <div className="m-3 rounded-2xl bg-[#0f2231]/90 p-3 flex flex-wrap items-center gap-2 text-sm">
                    <button onClick={doRoll} className="w-full px-4 py-2 rounded-xl bg-yellow-400 text-black font-bold text-base">
                        Roll (Space)
                    </button>
                    <span className="opacity-70 w-full">Real dice, or type the total and press Enter:</span>
                    {[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => (
                        <button
                            key={n}
                            onClick={() => enterRoll(n)}
                            className={`w-9 h-9 rounded-lg font-bold ${n === 6 || n === 8 ? "text-red-300" : ""} bg-white/10 hover:bg-white/20`}
                        >
                            {n}
                        </button>
                    ))}
                    <button onClick={undo} className="px-3 py-2 rounded-lg bg-white/10" title="U or Ctrl+Z">
                        Undo (U){undoLeft ? ` · ${undoLeft}` : ""}
                    </button>
                    <span className="w-full h-px bg-white/15 my-1" />
                    <button
                        onClick={() => setMode(mode === "pieces" ? "play" : "pieces")}
                        className={`px-3 py-2 rounded-lg ${mode === "pieces" ? "bg-yellow-400 text-black" : "bg-white/10"}`}
                    >
                        Pieces (T)
                    </button>
                    {mode === "pieces" &&
                        state.players.map((p, i) => (
                            <button
                                key={i}
                                onClick={() => setSelPlayer(i)}
                                className="px-3 py-2 rounded-lg font-semibold"
                                style={{
                                    background: p.color,
                                    color: textColorOn(p.color),
                                    outline: selPlayer === i ? "3px solid #ffe14d" : "none",
                                }}
                            >
                                {i + 1}. {p.name}
                            </button>
                        ))}
                    <button
                        onClick={() => setMode(mode === "robber" ? "play" : "robber")}
                        className={`px-3 py-2 rounded-lg ${mode === "robber" ? "bg-yellow-400 text-black" : "bg-white/10"}`}
                    >
                        Robber (R)
                    </button>
                    <button onClick={() => setShowLog(!showLog)} className="px-3 py-2 rounded-lg bg-white/10">
                        Log (L)
                    </button>
                    <button
                        onClick={() => setState({ ...state, showStats: !state.showStats }, false)}
                        className={`px-3 py-2 rounded-lg ${state.showStats ? "bg-yellow-400 text-black" : "bg-white/10"}`}
                    >
                        Dice stats (D)
                    </button>
                    <button onClick={() => setShowHelp(true)} className="px-3 py-2 rounded-lg bg-white/10">
                        Keys (?)
                    </button>
                    <button onClick={() => setMenu(true)} className="px-3 py-2 rounded-lg bg-white/10" title="Tab">
                        Menu
                    </button>
                    <button onClick={() => setMapping(true)} className="px-3 py-2 rounded-lg bg-white/10" title="J">
                        Fit to table
                    </button>
                    <span className="w-full h-px bg-white/15 my-1" />
                    <button onClick={() => setView((v) => ({ ...v, rotation: (v.rotation + 90) % 360 }))} className="px-3 py-2 rounded-lg bg-white/10" title="O">
                        Rotate
                    </button>
                    <button onClick={toggleFullscreen} className="px-3 py-2 rounded-lg bg-white/10">
                        Full screen (F)
                    </button>
                    <button onClick={openProjector} className="px-3 py-2 rounded-lg bg-white/10" title="Open a map-only window for a second screen">
                        Projector window
                    </button>
                    {!started && (
                        <button
                            onClick={() => setState({ ...newGame(state.players, state.board.layout, Math.random, !!state.fog), nextRoller: state.nextRoller })}
                            className="px-3 py-2 rounded-lg bg-white/10"
                            title="Deal a new random board (N)"
                        >
                            Reshuffle board (N)
                        </button>
                    )}
                    <button onClick={() => setConfirmNew(true)} className="px-3 py-2 rounded-lg bg-white/10">
                        New game (G)
                    </button>
                </div>
            </div>
        </div>
        </>
    );
}
