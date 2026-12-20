/**
 * Physically simulated dice roll (planck.js, a Box2D port). Pure: no DOM, no React.
 *
 * The world has no gravity. A static box of walls surrounds the board's visible square, and two dice are
 * dynamic boxes thrown from the middle. The UI owns the clock: it calls `advance(dt)` from its
 * requestAnimationFrame loop, and the sim runs fixed 1/60 s steps from an accumulator.
 *
 * Units: the world is WORLD_HALF units from the middle to each wall, which is the board's visible half-size.
 * `pxPerUnit` turns that into screen pixels (the board's viewBox is a square of min(w, h) pixels, centred).
 */
import { Box, Vec2, World, type Body } from "planck";

/** Fixed simulation step (seconds). */
export const SIM_STEP_S = 1 / 60;
const VELOCITY_ITERATIONS = 8;
const POSITION_ITERATIONS = 3;

/** Middle to wall, in world units. Equal to the board's visible half-size. */
export const WORLD_HALF = 10;
/** Side of one die, in world units. */
export const DIE_SIDE = 0.9;
/** Longest flight before the dice are treated as at rest, even if still creeping. */
export const MAX_FLIGHT_S = 0.9;

const WALL_THICKNESS = 1;
const DIE_DENSITY = 1;
const DIE_FRICTION = 0.3;
const DIE_RESTITUTION = 0.5;
/* Light damping: the dice keep rolling (spin ~300 deg/s, still sliding) up to the flight cap, so the cube's landing
   continues the tumble instead of starting from a near stop. Tuned with a 200-seed sim sweep (see the roll notes). */
const DIE_LINEAR_DAMPING = 3;
const DIE_ANGULAR_DAMPING = 1.5;
/** The two dice start this far apart on the x axis (more than one side, so they do not start overlapping). */
const SPAWN_OFFSET = 0.6;
/** Throw speed range (world units per second). */
const SPEED_RANGE: [number, number] = [15, 19];
/** Spin range (radians per second, sign random). */
const SPIN_RANGE: [number, number] = [16, 24];
/** A die counts as at rest when it is slower than this (units/s) and spins slower than REST_SPIN (rad/s)... */
const REST_SPEED = 0.15;
const REST_SPIN = 0.3;
/** ...for this long in a row (or Box2D has put it to sleep). */
const REST_HOLD_S = 0.25;
/** A long frame (tab hidden, GC pause) is clamped so the dice do not jump. */
const MAX_FRAME_S = 0.1;

type Vec2Like = { x: number; y: number };

export interface DiePose {
    /** Centre, in world units from the middle of the board (y points down, like the screen). */
    x: number;
    y: number;
    /** Angle in radians. */
    angle: number;
}

/** Screen pixels per world unit for a viewport of this size (the board fills the smaller side). */
export function pxPerUnit(viewW: number, viewH: number): number {
    return Math.min(viewW, viewH) / (2 * WORLD_HALF);
}

function lerp(range: [number, number], t: number): number {
    return range[0] + (range[1] - range[0]) * t;
}

function isResting(body: Body): boolean {
    if (!body.isAwake()) return true;
    const v = body.getLinearVelocity();
    return Math.hypot(v.x, v.y) < REST_SPEED && Math.abs(body.getAngularVelocity()) < REST_SPIN;
}

export class DiceSim {
    private readonly world: World;
    private readonly dice: [Body, Body];
    /** Per die, the unit axis (in the screen plane) the die tumbles about: perpendicular to its launch direction. */
    private readonly axes: [Vec2Like, Vec2Like];
    private acc = 0;
    private restFor = 0;
    private time = 0;
    private finished = false;
    private rested = false;

    /** `rand` returns numbers in [0, 1). Pass a seeded one to make a roll repeatable. */
    constructor(rand: () => number = Math.random) {
        this.world = new World({ gravity: Vec2(0, 0) });

        // Four static walls just outside the board's visible square.
        const walls = this.world.createBody({ type: "static" });
        const h = WORLD_HALF;
        const t = WALL_THICKNESS;
        const wallDef = { density: 0, friction: DIE_FRICTION, restitution: DIE_RESTITUTION };
        walls.createFixture({ ...wallDef, shape: Box(h + t, t, Vec2(0, -h - t), 0) });
        walls.createFixture({ ...wallDef, shape: Box(h + t, t, Vec2(0, h + t), 0) });
        walls.createFixture({ ...wallDef, shape: Box(t, h + t, Vec2(-h - t, 0), 0) });
        walls.createFixture({ ...wallDef, shape: Box(t, h + t, Vec2(h + t, 0), 0) });

        const a = this.throwDie(-SPAWN_OFFSET, rand);
        const b = this.throwDie(SPAWN_OFFSET, rand);
        this.dice = [a.body, b.body];
        this.axes = [a.axis, b.axis];
    }

    private throwDie(x: number, rand: () => number): { body: Body; axis: Vec2Like } {
        const body = this.world.createBody({
            type: "dynamic",
            position: Vec2(x, 0),
            linearDamping: DIE_LINEAR_DAMPING,
            angularDamping: DIE_ANGULAR_DAMPING,
        });
        body.createFixture({
            shape: Box(DIE_SIDE / 2, DIE_SIDE / 2),
            density: DIE_DENSITY,
            friction: DIE_FRICTION,
            restitution: DIE_RESTITUTION,
        });
        // Random direction and speed as an impulse, random spin as an angular impulse.
        const dir = rand() * Math.PI * 2;
        const speed = lerp(SPEED_RANGE, rand());
        const mass = body.getMass();
        body.applyLinearImpulse(Vec2(Math.cos(dir) * speed * mass, Math.sin(dir) * speed * mass), body.getWorldCenter(), true);
        const spin = (rand() < 0.5 ? -1 : 1) * lerp(SPIN_RANGE, rand());
        body.applyAngularImpulse(spin * body.getInertia(), true);
        // A die rolling along its launch direction turns about the axis across that direction (in the screen plane).
        // The 2D spin is about the screen normal, so it sets the speed of that roll, not the axis.
        return { body, axis: { x: -Math.sin(dir), y: Math.cos(dir) } };
    }

    /** Moves the simulation on by `dt` seconds, in whole fixed steps. Does nothing once finished. */
    advance(dt: number): void {
        if (this.finished) return;
        this.acc += Math.min(Math.max(dt, 0), MAX_FRAME_S);
        while (this.acc >= SIM_STEP_S && !this.finished) {
            this.acc -= SIM_STEP_S;
            this.step();
        }
    }

    private step(): void {
        this.world.step(SIM_STEP_S, VELOCITY_ITERATIONS, POSITION_ITERATIONS);
        this.time += SIM_STEP_S;
        const resting = this.dice.every(isResting);
        this.restFor = resting ? this.restFor + SIM_STEP_S : 0;
        if (this.restFor >= REST_HOLD_S) {
            this.rested = true;
            this.finished = true;
        } else if (this.time >= MAX_FLIGHT_S) {
            this.finished = true;
        }
    }

    /** True once both dice are at rest or the max flight time has passed. */
    isFinished(): boolean {
        return this.finished;
    }

    /** True if the dice came to rest on their own (false if the max time ran out first). */
    didRest(): boolean {
        return this.rested;
    }

    /** Simulated seconds so far. */
    elapsed(): number {
        return this.time;
    }

    /** Angular velocity of die 0 or 1, in radians per second (signed; positive is counter-clockwise in world axes). */
    angularVelocity(i: 0 | 1): number {
        return this.dice[i].getAngularVelocity();
    }

    /** Linear velocity of die 0 or 1, in world units per second. */
    linearVelocity(i: 0 | 1): { x: number; y: number } {
        const v = this.dice[i].getLinearVelocity();
        return { x: v.x, y: v.y };
    }

    /** The fixed unit axis (screen plane) that die 0 or 1 tumbles about, set at the throw. */
    tumbleAxis(i: 0 | 1): { x: number; y: number } {
        return { ...this.axes[i] };
    }

    /** Pose of die 0 or 1. */
    pose(i: 0 | 1): DiePose {
        const body = this.dice[i];
        const p = body.getPosition();
        return { x: p.x, y: p.y, angle: body.getAngle() };
    }
}
