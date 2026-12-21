import { memo, useEffect, useRef } from "react";

/* A six-faced die made of CSS 3D faces. Opposite faces sum to 7 (1-6, 2-5, 3-4).

   Each face is absolutely positioned in the middle of the cube and pushed out to the surface with
   translateZ(half size), turned by its own rotateX/rotateY. The cube's own transform (rotateX, then
   rotateY) decides which face points at the viewer. Only transform changes; no filter, blur or box-shadow.
   Written with plain DOM writes (no React state per frame) so it stays cheap on a Pi.

   The tumble follows the physics: the caller (TableApp's roll loop) writes this die's spin into `spin` every
   frame, in degrees per second per axis, taken from the sim's angular velocity. This component integrates that
   rate into the cube angles, so the cube starts fast and slows as the sim does. When the roll settles, the cube
   eases from its current angles, with its current speed, onto the decided face (no restart, no snap). */

/** Cube rotation (degrees, x then y) that brings face v to the viewer. */
const REST_DEG: Record<number, [number, number]> = {
    1: [0, 0],
    6: [0, 180],
    2: [-90, 0],
    5: [90, 0],
    3: [0, -90],
    4: [0, 90],
};

/** Where each face sits on the cube (its own transform: turn, then push out to the surface). */
const FACE_TRANSFORM: Record<number, string> = {
    1: "translateZ(var(--h))",
    6: "rotateY(180deg) translateZ(var(--h))",
    3: "rotateY(90deg) translateZ(var(--h))",
    4: "rotateY(-90deg) translateZ(var(--h))",
    2: "rotateX(90deg) translateZ(var(--h))",
    5: "rotateX(-90deg) translateZ(var(--h))",
};

/** Pip centres on a 4 x 4 grid (in 10-unit cells of a 40 x 40 box), standard die layout. */
const PIPS: Record<number, [number, number][]> = {
    1: [[2, 2]],
    2: [[1, 1], [3, 3]],
    3: [[1, 1], [2, 2], [3, 3]],
    4: [[1, 1], [3, 1], [1, 3], [3, 3]],
    5: [[1, 1], [3, 1], [2, 2], [1, 3], [3, 3]],
    6: [[1, 1], [3, 1], [1, 2], [3, 2], [1, 3], [3, 3]],
};

/** Time the cube takes to ease from its tumble onto the resting face, in ms (the minimum: short moves take this long). */
export const CUBE_SETTLE_MS = 450;
/** Highest the settle may peak at, in deg/s. A longer move into the face takes longer rather than moving faster. */
const SETTLE_PEAK_DEG_S = 600;
/** Longest a settle may take, in ms (a guard; the peak cap normally ends the search well before this). */
const SETTLE_MAX_MS = 2000;
/** Longest frame step used for the tumble (a long frame does not jump the angle). */
const MAX_STEP_S = 0.1;

/** Spin in degrees per second, per cube axis (x = rotateX, y = rotateY). Written by the caller, read every frame. */
export type Spin = { x: number; y: number };

/** The transform for a cube turned by (x, y) degrees. */
function cubeTransform(x: number, y: number): string {
    return `rotateX(${x.toFixed(2)}deg) rotateY(${y.toFixed(2)}deg)`;
}

/** Peak cube speed (deg/s, per axis vector length) of the settle from spin `v0` over a move (dx, dy) that lasts `T` s.
 *  Derivative of the settle position below, sampled along the ease. */
function settlePeak(v0: Spin, dx: number, dy: number, T: number): number {
    let peak = 0;
    for (let k = 0; k <= 100; k++) {
        const u = k / 100;
        const c1 = 3 * u * u - 4 * u + 1;
        const c2 = (6 * u - 6 * u * u) / T;
        peak = Math.max(peak, Math.hypot(v0.x * c1 + dx * c2, v0.y * c1 + dy * c2));
    }
    return peak;
}

/** The shortest settle (ms, at least CUBE_SETTLE_MS) whose peak stays within SETTLE_PEAK_DEG_S. */
function settleMs(v0: Spin, dx: number, dy: number): number {
    let ms = CUBE_SETTLE_MS;
    while (ms < SETTLE_MAX_MS && settlePeak(v0, dx, dy, ms / 1000) > SETTLE_PEAK_DEG_S) ms += 10;
    return ms;
}

/** The nearest angle to `current` that is congruent to `base` (mod 360), reached by turning in the direction the
 *  cube is already turning (`rate` sign; forward if still). Never goes backwards. */
function nearestForward(current: number, base: number, rate: number): number {
    const dir = rate < 0 ? -1 : 1;
    const d = (((dir * (base - current)) % 360) + 360) % 360; // forward distance, 0 <= d < 360
    return current + dir * d;
}

/** Cubic Hermite ease from `from` (moving at `v0` deg/s) to `from + dist` (at rest), over `T` seconds.
 *  Position and velocity are continuous with the tumble at the start, and the velocity is 0 at the end. */
function settlePosition(from: number, v0: number, dist: number, T: number, u: number): number {
    const u2 = u * u;
    const u3 = u2 * u;
    return from + v0 * T * (u3 - 2 * u2 + u) + dist * (3 * u2 - 2 * u3);
}

function Pips({ value }: { value: number }) {
    return (
        <svg viewBox="0 0 40 40" width="100%" height="100%" style={{ position: "absolute", inset: 0 }}>
            {(PIPS[value] || []).map(([cx, cy], i) => (
                <circle key={i} cx={cx * 10} cy={cy * 10} r="3.6" fill="#1b1b1b" />
            ))}
        </svg>
    );
}

/** A cube die showing `value` once `settled`; before that it tumbles at the rate in `spin` (set by the caller). */
export const DieCube = memo(function DieCube({
    value,
    settled,
    size,
    spin,
}: {
    value: number;
    settled: boolean;
    size: number;
    spin: Spin;
}) {
    const cubeRef = useRef<HTMLDivElement>(null);
    // Current cube angle in degrees (x, y). Written to the DOM only from the effects below.
    const angle = useRef({ x: Math.random() * 360, y: Math.random() * 360 });
    const half = size / 2;
    const radius = size * 0.175; // the corner display's 7/40 rounding

    // In flight: integrate the physics spin into the angles every frame. The effect depends on `settled` only,
    // so a change of face never restarts the tumble.
    useEffect(() => {
        if (settled) return;
        const el = cubeRef.current;
        if (!el) return;
        el.style.transition = "none";
        el.style.transform = cubeTransform(angle.current.x, angle.current.y);
        let raf = 0;
        let last = 0;
        const frame = (now: number) => {
            const dt = last ? Math.min((now - last) / 1000, MAX_STEP_S) : 0;
            last = now;
            angle.current = { x: angle.current.x + spin.x * dt, y: angle.current.y + spin.y * dt };
            el.style.transform = cubeTransform(angle.current.x, angle.current.y);
            raf = requestAnimationFrame(frame);
        };
        raf = requestAnimationFrame(frame);
        return () => cancelAnimationFrame(raf);
    }, [settled, spin]);

    // Settled: from the current angles, with the current spin as the starting speed, ease (zero speed at the end)
    // onto the face. A face is shown by two orientations, 180 degrees apart in the screen plane; take the nearer one
    // forward. The ease lasts CUBE_SETTLE_MS, or longer if the move is long, so it never peaks above SETTLE_PEAK_DEG_S.
    useEffect(() => {
        if (!settled) return;
        const el = cubeRef.current;
        const rest = REST_DEG[value];
        if (!el || !rest) return;
        const from = { ...angle.current };
        const v0 = { x: spin.x, y: spin.y };
        const plan = (bx: number, by: number) => {
            const toX = nearestForward(from.x, bx, v0.x);
            const toY = nearestForward(from.y, by, v0.y);
            return { toX, toY, dist: Math.hypot(toX - from.x, toY - from.y) };
        };
        const a = plan(rest[0], rest[1]);
        // The same face turned 180 degrees in the screen plane: rotateZ(180) * Rx(a) * Ry(b) = Rx(180 - a) * Ry(180 + b).
        // (Not (a + 180, b + 180): for faces 2 and 5 that turns the opposite face to the viewer.)
        const b = plan(180 - rest[0], rest[1] + 180);
        const { toX, toY, dist } = a.dist <= b.dist ? a : b;
        const dx = toX - from.x;
        const dy = toY - from.y;
        // Shortest ease that keeps the peak under SETTLE_PEAK_DEG_S, starting from the current spin (C1 continuous).
        const durMs = settleMs(v0, dx, dy);
        const T = durMs / 1000;
        let startMs = -1; // set from the first frame's timestamp, so the ease runs on rAF time
        let raf = 0;
        const frame = (now: number) => {
            if (startMs < 0) startMs = now;
            const u = Math.min(1, (now - startMs) / durMs);
            const x = u >= 1 ? toX : settlePosition(from.x, v0.x, dx, T, u);
            const y = u >= 1 ? toY : settlePosition(from.y, v0.y, dy, T, u);
            angle.current = { x, y };
            el.style.transform = cubeTransform(x, y);
            if (u < 1) raf = requestAnimationFrame(frame);
        };
        raf = requestAnimationFrame(frame);
        return () => cancelAnimationFrame(raf);
    }, [settled, value, spin]);

    return (
        <div
            style={{
                position: "relative",
                width: size,
                height: size,
                perspective: size * 3,
                ["--h" as string]: `${half}px`,
            }}
        >
            <div
                ref={cubeRef}
                style={{
                    position: "absolute",
                    left: 0,
                    top: 0,
                    width: size,
                    height: size,
                    transformStyle: "preserve-3d",
                    willChange: "transform",
                }}
            >
                {[1, 2, 3, 4, 5, 6].map((face) => (
                    <div
                        key={face}
                        style={{
                            position: "absolute",
                            left: 0,
                            top: 0,
                            width: size,
                            height: size,
                            boxSizing: "border-box",
                            background: "#fbf7ee",
                            border: "1.5px solid #333",
                            borderRadius: radius,
                            transform: FACE_TRANSFORM[face],
                            backfaceVisibility: "hidden",
                        }}
                    >
                        <Pips value={face} />
                    </div>
                ))}
            </div>
        </div>
    );
});
