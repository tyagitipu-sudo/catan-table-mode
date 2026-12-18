import test from "node:test";
import assert from "node:assert/strict";

import {
    applyRoll,
    cycleBuilding,
    generateBoard,
    moveRobber,
    neighbours,
    newGame,
    production,
    totals,
    undoLastRoll,
    type TablePlayer,
} from "./model.ts";

function seeded(seed: number) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 2 ** 32;
    };
}

const players: TablePlayer[] = [
    { name: "A", color: "#f00" },
    { name: "B", color: "#00f" },
    { name: "C", color: "#fff" },
];

test("standard board has 19 hexes, 54 corners, 18 numbers and 9 harbors", () => {
    const b = generateBoard("standard", seeded(1));
    assert.equal(b.hexes.length, 19);
    assert.equal(Object.keys(b.vertices).length, 54);
    assert.equal(b.hexes.filter((h) => h.number !== null).length, 18);
    assert.equal(b.hexes.filter((h) => h.terrain === "desert").length, 1);
    assert.equal(b.ports.length, 9);
    assert.equal(b.sea.length, 18);
});

test("5-6 player board has 30 hexes, 2 deserts, 28 numbers and 11 harbors", () => {
    const b = generateBoard("large", seeded(2));
    assert.equal(b.hexes.length, 30);
    assert.equal(b.hexes.filter((h) => h.terrain === "desert").length, 2);
    assert.equal(b.hexes.filter((h) => h.number !== null).length, 28);
    assert.equal(b.ports.length, 11);
});

test("no 6 or 8 sit next to each other", () => {
    for (let seed = 1; seed < 40; seed++) {
        const b = generateBoard(seed % 2 ? "standard" : "large", seeded(seed));
        for (const h of b.hexes) {
            if (h.number !== 6 && h.number !== 8) continue;
            for (const n of neighbours(b, h.id)) {
                const num = b.hexes[n].number;
                assert.ok(num !== 6 && num !== 8, `seed ${seed}`);
            }
        }
    }
});

test("harbors never share a corner", () => {
    for (let seed = 1; seed < 40; seed++) {
        const b = generateBoard(seed % 2 ? "standard" : "large", seeded(seed));
        const used = new Set<string>();
        for (const p of b.ports) {
            for (const v of [p.a, p.b]) {
                const k = `${v.x},${v.y}`;
                assert.ok(!used.has(k), `seed ${seed}`);
                used.add(k);
            }
        }
    }
});

test("rolls pay settlements 1 and cities 2, and the robber blocks a hex", () => {
    let s = newGame(players, "standard", seeded(3));
    const hex = s.board.hexes.find((h) => h.number !== null)!;
    const [v0, v1] = hex.vertices;
    s = cycleBuilding(s, v0, 0); // A settlement
    s = cycleBuilding(s, v1, 1); // B settlement
    s = cycleBuilding(s, v1, 1); // B city
    s = moveRobber(s, hex.id === 0 ? 1 : 0);
    assert.equal(s.log.length, 0, "setup placements are not spending");

    const p = production(s.board, s.buildings, s.robber, hex.number!);
    assert.equal(p.gains[0][hex.terrain as "wood"], 1);
    assert.equal(p.gains[1][hex.terrain as "wood"], 2);

    s = moveRobber(s, hex.id);
    const blocked = production(s.board, s.buildings, s.robber, hex.number!);
    assert.equal(blocked.blocked, hex.id);
    assert.equal(blocked.gains[0]?.[hex.terrain as "wood"] ?? 0, 0);
});

test("rolls advance the roller, a 7 asks for the robber, undo rewinds", () => {
    let s = newGame(players, "standard", seeded(4));
    s = applyRoll(s, 8, [3, 5]);
    assert.equal(s.nextRoller, 1);
    s = applyRoll(s, 7, null);
    assert.equal(s.robberPending, true);
    assert.equal(s.nextRoller, 2);
    s = undoLastRoll(s);
    assert.equal(s.nextRoller, 1);
    assert.equal(s.robberPending, false);
    assert.equal(s.log.length, 1);
});

test("builds after the first roll are logged as spending", () => {
    let s = newGame(players, "standard", seeded(5));
    s = applyRoll(s, 6, [3, 3]);
    const v = s.board.hexes[0].vertices[0];
    s = cycleBuilding(s, v, 2);
    s = cycleBuilding(s, v, 2);
    const t = totals(s)[2];
    assert.equal(t.builds.settlement, 1);
    assert.equal(t.builds.city, 1);
    assert.equal(t.spent.ore, 3);
    assert.equal(t.spent.wheat, 3);
});
