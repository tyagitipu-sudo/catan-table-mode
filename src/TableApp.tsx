import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import tileDesert from "../assets/tiles/tile-desert.png";
import tileWood from "../assets/tiles/tile-wood.png";
import tileBrick from "../assets/tiles/tile-brick.png";
import tileWool from "../assets/tiles/tile-wool.png";
import tileWheat from "../assets/tiles/tile-wheat.png";
import tileOre from "../assets/tiles/tile-ore.png";

import {
    ANCHOR_COLORS,
    calibrationAnchors,
    HEX_SIZE,
    HEX_WIDTH,
    PIECE_COLORS,
    PIPS,
    RESOURCES,
    RESOURCE_LABEL,
    SPEND_LABEL,
    applyRoll,
    boardSizeForPlayers,
    cycleBuilding,
    gameStarted,
    hexCorners,
    isTableState,
    lastRoll,
    logSpend,
    moveRobber,
    newGame,
    rollDice,
    totals,
    undoLastRoll,
    type BoardSize,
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
const VIEW_KEY = "catan-table.view.v1";
const HIGHLIGHT_MS = 12000;
const ROLL_ANIM_MS = 700;
const IDLE_HIDE_MS = 3000;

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
}

const DEFAULT_VIEW: ViewPrefs = { zoom: 1, rotation: 0, hud: true };

function loadState(): TableState | null {
    try {
        const raw = localStorage.getItem(STATE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return isTableState(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

function loadView(key: string): ViewPrefs {
    try {
        const raw = localStorage.getItem(key);
        return raw ? { ...DEFAULT_VIEW, ...JSON.parse(raw) } : DEFAULT_VIEW;
    } catch {
        return DEFAULT_VIEW;
    }
}

function playSound(url: string) {
    try {
        const a = new Audio(url);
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

function DieFace({ value, size = 84 }: { value: number; size?: number }) {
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
    calibrate: boolean;
    onHex: (id: number) => void;
    onVertex: (key: string) => void;
}

const BoardSvg = memo(function BoardSvg({ state, view, highlight, dimOthers, mode, showCorners, calibrate, onHex, onVertex }: BoardProps) {
    const { board } = state;

    const box = useMemo(() => {
        const pts = [...board.hexes, ...board.sea];
        let r = 0;
        for (const p of pts) r = Math.max(r, Math.abs(p.x) + HEX_WIDTH / 2, Math.abs(p.y) + HEX_SIZE);
        // Square box so rotation never shifts or rescales the board.
        const half = r + 10;
        return { half, w: half * 2, h: half * 2 };
    }, [board]);

    const lit = new Set(highlight?.hexes || []);
    const blocked = highlight?.blocked ?? null;
    const hexClickable = mode === "robber" || state.robberPending;

    return (
        <svg
            viewBox={`${-box.half} ${-box.half} ${box.w} ${box.h}`}
            preserveAspectRatio="xMidYMid meet"
            className="w-full h-full block"
            style={{ touchAction: "none" }}
        >
            <g transform={`rotate(${view.rotation}) scale(${view.zoom})`}>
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
                    const isLit = lit.has(h.id);
                    const dim = dimOthers && highlight && highlight.total !== 7 && !isLit;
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
                            <polygon
                                points={polyPoints(hexCorners(h))}
                                fill="#000"
                                style={{ opacity: dim ? 0.6 : 0, transition: "opacity 400ms" }}
                            />
                            <polygon points={polyPoints(hexCorners(h))} fill="none" stroke="#2b2216" strokeWidth="3" />
                            {isLit && (
                                // Plain strokes instead of a blur filter: cheap enough for a Raspberry Pi.
                                <g className={h.id === blocked ? "" : "tm-pulse"}>
                                    <polygon
                                        points={polyPoints(hexCorners(h, HEX_SIZE * 0.92))}
                                        fill="none"
                                        stroke={h.id === blocked ? "#ff3b3b" : "#ffe14d"}
                                        strokeOpacity="0.35"
                                        strokeWidth="22"
                                    />
                                    <polygon
                                        points={polyPoints(hexCorners(h, HEX_SIZE * 0.92))}
                                        fill="none"
                                        stroke={h.id === blocked ? "#ff3b3b" : "#ffe14d"}
                                        strokeWidth="9"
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
                            {state.robber === h.id && (
                                <g transform={`translate(${h.x - 46},${h.y - 30})`} pointerEvents="none">
                                    <ellipse cx="0" cy="36" rx="17" ry="6" fill="#000" opacity="0.35" />
                                    <path d="M-13 34 Q-15 6 -7 -2 Q0 -6 7 -2 Q15 6 13 34 Z" fill="#2d2d33" stroke="#0d0d10" strokeWidth="2" />
                                    <circle cx="0" cy="-10" r="10" fill="#2d2d33" stroke="#0d0d10" strokeWidth="2" />
                                </g>
                            )}
                            {h.id === blocked && (
                                <text x={h.x} y={h.y - 38} textAnchor="middle" fontSize="26" fontWeight="800" fill="#ff5252">
                                    BLOCKED
                                </text>
                            )}
                        </g>
                    );
                })}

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

                {calibrate && (
                    <g pointerEvents="none">
                        <rect x={-5000} y={-5000} width={10000} height={10000} fill="#000" />
                        {Object.entries(board.vertices).map(([k, v]) => (
                            <circle key={`c${k}`} cx={v.x} cy={v.y} r={12} fill="#fff" />
                        ))}
                        {calibrationAnchors(board.vertices).map((k, i) => (
                            <circle
                                key={`a${k}`}
                                cx={board.vertices[k].x}
                                cy={board.vertices[k].y}
                                r={28}
                                fill={ANCHOR_COLORS[i]}
                            />
                        ))}
                    </g>
                )}
            </g>
        </svg>
    );
});

/* ------------------------------------------------------------------ */
/* Setup                                                               */
/* ------------------------------------------------------------------ */

function SetupScreen({ onStart, onCancel }: { onStart: (p: TablePlayer[], size: BoardSize) => void; onCancel?: () => void }) {
    const [count, setCount] = useState(4);
    const [names, setNames] = useState<string[]>(PIECE_COLORS.map((c) => c.name));
    const [colors, setColors] = useState<number[]>([0, 1, 2, 3, 4, 5]);
    const [size, setSize] = useState<BoardSize | "auto">("auto");

    const effectiveSize = size === "auto" ? boardSizeForPlayers(count) : size;

    const start = () => {
        const players = Array.from({ length: count }).map((_, i) => ({
            name: names[i].trim() || PIECE_COLORS[colors[i]].name,
            color: PIECE_COLORS[colors[i]].hex,
        }));
        onStart(players, effectiveSize);
    };

    return (
        <div className="fixed inset-0 z-50 overflow-auto bg-[#0d1b26] text-white flex items-start justify-center p-6">
            <div className="w-full max-w-xl rounded-2xl bg-[#13283a] p-6 shadow-2xl">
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
                            className={`px-4 py-2 rounded-lg font-bold ${count === n ? "bg-yellow-400 text-black" : "bg-white/10"}`}
                        >
                            {n}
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
                                                const next = colors.slice();
                                                if (takenBy >= 0 && takenBy !== i) next[takenBy] = colors[i];
                                                next[i] = ci;
                                                setColors(next);
                                                const n = names.slice();
                                                if (n[i] === PIECE_COLORS[colors[i]].name) n[i] = c.name;
                                                setNames(n);
                                            }}
                                            className="w-7 h-7 rounded-full"
                                            style={{
                                                background: c.hex,
                                                outline: colors[i] === ci ? "3px solid #ffe14d" : "none",
                                                outlineOffset: 2,
                                                opacity: takenBy >= 0 && takenBy !== i ? 0.35 : 1,
                                            }}
                                        />
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </div>
                <p className="text-sm opacity-70 mb-4">List players in turn order, starting with whoever rolls first.</p>

                <label className="block font-semibold mb-1">Board</label>
                <select
                    className="rounded-lg bg-white/10 border-0 text-white mb-6"
                    value={size}
                    onChange={(e) => setSize(e.target.value as BoardSize | "auto")}
                >
                    <option value="auto" className="text-black">
                        Automatic ({boardSizeForPlayers(count) === "large" ? "5-6 player board" : "standard board"})
                    </option>
                    <option value="standard" className="text-black">Standard board (19 hexes)</option>
                    <option value="large" className="text-black">5-6 player board (30 hexes)</option>
                </select>

                <div className="flex gap-3">
                    <button onClick={start} className="px-5 py-3 rounded-xl bg-yellow-400 text-black font-bold">
                        Start
                    </button>
                    {onCancel && (
                        <button onClick={onCancel} className="px-5 py-3 rounded-xl bg-white/10 font-semibold">
                            Back to current game
                        </button>
                    )}
                </div>
                <p className="text-xs opacity-50 mt-6">
                    Terrain tiles: Kenney Hexagon Pack (CC0). Resource icons: Twemoji by Twitter, Inc. and
                    contributors (CC BY 4.0). Sounds: earshot by Leon Lin (MIT).
                </p>
            </div>
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Log panel                                                           */
/* ------------------------------------------------------------------ */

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

export default function TableApp({ projector, ready, projectorUrl, sounds }: TableAppProps) {
    const viewKey = `${VIEW_KEY}.${projector ? "projector" : "main"}`;

    const [state, setStateRaw] = useState<TableState | null>(null);
    const [loaded, setLoaded] = useState(false);
    const [view, setViewRaw] = useState<ViewPrefs>(DEFAULT_VIEW);
    const [mode, setMode] = useState<Mode>("play");
    // Camera calibration pattern (C): vertex dots on black, for vision/catan_vision.py.
    // Also on at start with ?calibrate in the URL, for setups with no keyboard.
    const [calibrate, setCalibrate] = useState(() => new URLSearchParams(window.location.search).has("calibrate"));
    // Plain full-screen colour set by the camera script (vision/catan_vision.py),
    // only when the board is opened with ?remote. Used to learn piece colours.
    const [shade, setShade] = useState<string | null>(null);
    useEffect(() => {
        if (!new URLSearchParams(window.location.search).has("remote")) return;
        let alive = true;
        const tick = async () => {
            try {
                const r = await fetch("http://127.0.0.1:8765/shade", { cache: "no-store" });
                const j = await r.json();
                if (alive) setShade(typeof j.color === "string" ? j.color : null);
            } catch {
                if (alive) setShade(null);
            }
        };
        const id = window.setInterval(tick, 300);
        return () => {
            alive = false;
            window.clearInterval(id);
        };
    }, []);
    const [selPlayer, setSelPlayer] = useState(0);
    const [showLog, setShowLog] = useState(false);
    const [setup, setSetup] = useState(false);
    const [confirmNew, setConfirmNew] = useState(false);
    const [typed, setTyped] = useState("");
    const [active, setActive] = useState(true);
    const [rolling, setRolling] = useState<[number, number] | null>(null);
    const [shownRollId, setShownRollId] = useState<number | null>(null);
    const [dimOthers, setDimOthers] = useState(false);
    const idleTimer = useRef<number | null>(null);
    const typedTimer = useRef<number | null>(null);
    const stateRef = useRef<TableState | null>(null);
    stateRef.current = state;

    const setState = useCallback((next: TableState | null) => {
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

    // Load saved state and keep in sync with other windows.
    useEffect(() => {
        if (!ready) return;
        const s = loadState();
        setStateRaw(s);
        setView(() => loadView(viewKey));
        const lr = s ? lastRoll(s) : null;
        setShownRollId(lr ? lr.id : null);
        setLoaded(true);
        const onStorage = (e: StorageEvent) => {
            if (e.key === STATE_KEY) setStateRaw(loadState());
        };
        window.addEventListener("storage", onStorage);
        return () => window.removeEventListener("storage", onStorage);
    }, [ready, viewKey, setView]);

    // Roll animation + highlight whenever a new roll shows up (here or from the other window).
    const latest = state ? lastRoll(state) : null;
    useEffect(() => {
        if (!loaded) return;
        if (!latest) {
            setShownRollId(null);
            return;
        }
        if (latest.id === shownRollId) return;
        let frame = 0;
        const spin = window.setInterval(() => {
            frame++;
            setRolling([1 + ((frame * 7) % 6), 1 + ((frame * 5 + 3) % 6)]);
        }, 70);
        playSound(sounds.dice);
        const done = window.setTimeout(() => {
            window.clearInterval(spin);
            setRolling(null);
            setShownRollId(latest.id);
            setDimOthers(true);
            if (latest.total === 7) playSound(sounds.robber);
        }, ROLL_ANIM_MS);
        return () => {
            window.clearInterval(spin);
            window.clearTimeout(done);
        };
    }, [latest?.id, loaded]);

    useEffect(() => {
        if (!dimOthers) return;
        const t = window.setTimeout(() => setDimOthers(false), HIGHLIGHT_MS);
        return () => window.clearTimeout(t);
    }, [dimOthers, shownRollId]);

    const shown = latest && latest.id === shownRollId ? latest : null;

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
        if (!s || rolling) return;
        const d = rollDice();
        setState(applyRoll(s, d[0] + d[1], d));
    }, [rolling, setState]);

    const enterRoll = useCallback(
        (total: number) => {
            const s = stateRef.current;
            if (!s) return;
            setState(applyRoll(s, total, null));
        },
        [setState],
    );

    const undo = useCallback(() => {
        const s = stateRef.current;
        if (s) setState(undoLastRoll(s));
    }, [setState]);

    const toggleFullscreen = useCallback(() => {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
        else document.documentElement.requestFullscreen().catch(() => undefined);
    }, []);

    const openProjector = useCallback(() => {
        window.open(projectorUrl, "catan-table-projector", "popup,width=1280,height=720");
    }, [projectorUrl]);

    const onHex = useCallback(
        (id: number) => {
            const s = stateRef.current;
            if (!s) return;
            setState(moveRobber(s, id));
            setMode("play");
        },
        [setState],
    );

    const onVertex = useCallback(
        (key: string) => {
            const s = stateRef.current;
            if (!s) return;
            setState(cycleBuilding(s, key, selPlayer));
        },
        [selPlayer, setState],
    );

    // Keyboard shortcuts.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
            const s = stateRef.current;
            if (!s || setup) return;
            const k = e.key;
            if (k === "f" || k === "F") return toggleFullscreen();
            if (k === "[") return setView((v) => ({ ...v, zoom: Math.max(0.5, +(v.zoom - 0.05).toFixed(2)) }));
            if (k === "]") return setView((v) => ({ ...v, zoom: Math.min(1.6, +(v.zoom + 0.05).toFixed(2)) }));
            if (k === "o" || k === "O") return setView((v) => ({ ...v, rotation: (v.rotation + 90) % 360 }));
            if (k === "h" || k === "H") return setView((v) => ({ ...v, hud: !v.hud }));
            if (k === "c" || k === "C") return setCalibrate((x) => !x);
            if (projector) return;
            poke();
            if (k === " ") {
                e.preventDefault();
                return doRoll();
            }
            if (k === "Escape") {
                setTyped("");
                setMode("play");
                setShowLog(false);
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
            if (k === "Enter") {
                const n = Number(typed);
                setTyped("");
                if (n >= 2 && n <= 12) enterRoll(n);
                return;
            }
            if ((k === "z" || k === "Z") && (e.ctrlKey || e.metaKey)) return undo();
            if (k === "p" || k === "P") return setMode((m) => (m === "pieces" ? "play" : "pieces"));
            if (k === "r" || k === "R") return setMode((m) => (m === "robber" ? "play" : "robber"));
            if (k === "l" || k === "L") return setShowLog((x) => !x);
            if (k === "ArrowRight") return setState({ ...s, nextRoller: (s.nextRoller + 1) % s.players.length });
            if (k === "ArrowLeft")
                return setState({ ...s, nextRoller: (s.nextRoller + s.players.length - 1) % s.players.length });
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [setup, projector, mode, typed, doRoll, enterRoll, undo, poke, setView, setState, toggleFullscreen]);

    useEffect(() => {
        document.title = projector ? "Projector · Table mode" : "Table mode";
    }, [projector]);

    if (!loaded) {
        return <div className="fixed inset-0 bg-black" />;
    }

    if (!projector && (setup || !state)) {
        return (
            <>
                <SetupScreen
                    onCancel={state ? () => setSetup(false) : undefined}
                    onStart={(players, size) => {
                        setState(newGame(players, size));
                        setSetup(false);
                        setMode("pieces");
                        setSelPlayer(0);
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
    const controlsVisible = !projector && (active || mode !== "play" || showLog || confirmNew);
    const started = gameStarted(state);

    return (
        <div
            className="fixed inset-0 z-40 bg-black overflow-hidden select-none text-white"
            style={{ cursor: controlsVisible ? undefined : "none" }}
        >
            <style>{`
                @keyframes tmPulse { 0%,100% { opacity: 1 } 50% { opacity: .45 } }
                .tm-pulse { animation: tmPulse 1.1s ease-in-out 6; will-change: opacity; }
            `}</style>

            {shade && <div className="fixed inset-0" style={{ background: shade, zIndex: 1000 }} />}

            <div className="absolute inset-0">
                <BoardSvg
                    state={state}
                    view={view}
                    highlight={shown}
                    dimOthers={dimOthers}
                    mode={mode}
                    showCorners={!projector && mode === "pieces" && !calibrate}
                    calibrate={calibrate}
                    onHex={onHex}
                    onVertex={onVertex}
                />
            </div>

            {view.hud && !calibrate && (
                <>
                    {/* Dice and roller, top left */}
                    <div className="absolute top-4 left-4 flex items-center gap-3 pointer-events-none">
                        {rolling ? (
                            <>
                                <DieFace value={rolling[0]} />
                                <DieFace value={rolling[1]} />
                            </>
                        ) : shown ? (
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

                    {/* Whose roll is next, top right */}
                    <div className="absolute top-4 right-4 text-right pointer-events-none">
                        {shown && lastRoller && (
                            <div className="text-lg opacity-80">
                                {lastRoller.name} rolled {shown.total}
                            </div>
                        )}
                        <div className="text-2xl font-bold">
                            Next roll:{" "}
                            <span
                                className="px-3 py-0.5 rounded-lg"
                                style={{ background: roller?.color, color: roller ? textColorOn(roller.color) : undefined }}
                            >
                                {roller?.name}
                            </span>
                        </div>
                    </div>

                    {/* What the roll produced, bottom centre */}
                    {shown && !rolling && (
                        <div className="absolute right-4 bottom-4 flex justify-end pointer-events-none">
                            <div className="rounded-2xl bg-black/70 px-3 py-2 text-2xl max-w-[340px] flex flex-col items-end">
                                {shown.total === 7 ? (
                                    <span className="font-bold text-red-300">
                                        7: anyone with more than 7 cards discards half. {state.robberPending
                                            ? projector
                                                ? "Move the robber."
                                                : "Click a hex to move the robber."
                                            : ""}
                                    </span>
                                ) : (
                                    <GainChips gains={shown.gains} players={state.players} />
                                )}
                            </div>
                        </div>
                    )}
                </>
            )}

            {typed && !projector && (
                <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-black/80 px-10 py-6 text-center pointer-events-none">
                    <div className="text-7xl font-black">{typed}</div>
                    <div className="opacity-70 mt-2">Enter to record this roll · Esc to cancel</div>
                </div>
            )}

            {(mode !== "play" || state.robberPending) && !projector && (
                <div className="absolute top-28 right-4 max-w-sm rounded-xl bg-black/75 px-4 py-2 text-lg text-right pointer-events-none">
                    {mode === "pieces"
                        ? "Click a corner: settlement, click again: city, again: remove. Keys 1-6 pick the player."
                        : "Click a hex to move the robber there."}
                </div>
            )}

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

            {/* Toolbar */}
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
                    <button onClick={undo} className="px-3 py-2 rounded-lg bg-white/10" title="Ctrl+Z">
                        Undo roll
                    </button>
                    <span className="w-full h-px bg-white/15 my-1" />
                    <button
                        onClick={() => setMode(mode === "pieces" ? "play" : "pieces")}
                        className={`px-3 py-2 rounded-lg ${mode === "pieces" ? "bg-yellow-400 text-black" : "bg-white/10"}`}
                    >
                        Pieces (P)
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
                    <span className="w-full h-px bg-white/15 my-1" />
                    <button onClick={() => setView((v) => ({ ...v, zoom: Math.max(0.5, +(v.zoom - 0.05).toFixed(2)) }))} className="w-9 h-9 rounded-lg bg-white/10" title="Smaller ([)">
                        −
                    </button>
                    <button onClick={() => setView((v) => ({ ...v, zoom: Math.min(1.6, +(v.zoom + 0.05).toFixed(2)) }))} className="w-9 h-9 rounded-lg bg-white/10" title="Bigger (])">
                        +
                    </button>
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
                            onClick={() => setState({ ...newGame(state.players, state.board.size), nextRoller: state.nextRoller })}
                            className="px-3 py-2 rounded-lg bg-white/10"
                            title="Deal a new random board (only before the first roll)"
                        >
                            Reshuffle board
                        </button>
                    )}
                    <button onClick={() => setConfirmNew(true)} className="px-3 py-2 rounded-lg bg-white/10">
                        New game
                    </button>
                </div>
            </div>
        </div>
    );
}
