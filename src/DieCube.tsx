import { memo, useEffect, useRef } from "react";

/* A six-faced die made of CSS 3D faces. Opposite faces sum to 7 (1-6, 2-5, 3-4).

   Each face is absolutely positioned in the middle of the cube and pushed out to the surface with
   translateZ(half size), turned by its own rotateX/rotateY. The cube's own transform (rotateX, then
   rotateY) decides which face points at the viewer. Only transform and opacity change; no filter,
   blur or box-shadow. Written with plain DOM writes (no React state per frame) so it stays cheap on a Pi. */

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

/** Time the cube takes to ease from its tumble into the resting face, in ms. */
export const CUBE_SETTLE_MS = 500;
/** Tumble speed range while in flight, degrees per second, per axis. */
const TUMBLE_DEG_PER_S: [number, number] = [420, 660];
/** Longest frame step used for the tumble (a long frame does not jump the angle). */
const MAX_STEP_S = 0.1;

const SETTLE_EASE = "cubic-bezier(0.22, 1, 0.36, 1)"; // ease-out

/** The transform for a cube turned by (x, y) degrees. */
function cubeTransform(x: number, y: number): string {
    return `rotateX(${x.toFixed(2)}deg) rotateY(${y.toFixed(2)}deg)`;
}

/** The resting angle for `base` on one axis: a whole number of extra turns past `current`, so the cube keeps
 *  turning forward and arrives on the face (1 or 2 extra full turns, picked at random). */
function restingAngle(current: number, base: number): number {
    const turnsPast = Math.ceil((current - base) / 360);
    const extra = 1 + Math.floor(Math.random() * 2);
    return base + 360 * (turnsPast + extra);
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

/** A cube die showing `value` once `settled`; before that it tumbles continuously. */
export const DieCube = memo(function DieCube({ value, settled, size }: { value: number; settled: boolean; size: number }) {
    const cubeRef = useRef<HTMLDivElement>(null);
    // Current cube angle in degrees (x, y). Written to the DOM only from the effects below.
    const angle = useRef({ x: Math.random() * 360, y: Math.random() * 360 });
    const half = size / 2;
    const radius = size * 0.175; // the corner display's 7/40 rounding

    // In flight: turn the cube at a steady random rate on each axis, one rAF loop per die.
    useEffect(() => {
        if (settled) return;
        const el = cubeRef.current;
        if (!el) return;
        const rateX = TUMBLE_DEG_PER_S[0] + Math.random() * (TUMBLE_DEG_PER_S[1] - TUMBLE_DEG_PER_S[0]);
        const rateY = TUMBLE_DEG_PER_S[0] + Math.random() * (TUMBLE_DEG_PER_S[1] - TUMBLE_DEG_PER_S[0]);
        el.style.transition = "none";
        el.style.transform = cubeTransform(angle.current.x, angle.current.y);
        let raf = 0;
        let last = 0;
        const frame = (now: number) => {
            const dt = last ? Math.min((now - last) / 1000, MAX_STEP_S) : 0;
            last = now;
            angle.current = { x: angle.current.x + rateX * dt, y: angle.current.y + rateY * dt };
            el.style.transform = cubeTransform(angle.current.x, angle.current.y);
            raf = requestAnimationFrame(frame);
        };
        raf = requestAnimationFrame(frame);
        return () => cancelAnimationFrame(raf);
    }, [settled]);

    // Settled: ease from where the tumble left off to the resting face, a few turns further on.
    useEffect(() => {
        if (!settled) return;
        const el = cubeRef.current;
        const rest = REST_DEG[value];
        if (!el || !rest) return;
        const x = restingAngle(angle.current.x, rest[0]);
        const y = restingAngle(angle.current.y, rest[1]);
        el.style.transition = "none";
        void el.offsetWidth; // flush the tumble's last transform so the transition starts from it
        el.style.transition = `transform ${CUBE_SETTLE_MS}ms ${SETTLE_EASE}`;
        el.style.transform = cubeTransform(x, y);
        angle.current = { x, y };
    }, [settled, value]);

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
