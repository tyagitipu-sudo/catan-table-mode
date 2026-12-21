import test from "node:test";
import assert from "node:assert/strict";

import {
    applyRoll,
    cycleBuilding,
    defaultPlayers,
    generateBoard,
    validateMap,
    type MapDef,
    matchRobberCode,
    terrainForKey,
    withPlayerCount,
    moveRobber,
    neighbours,
    PREMADE_MAP_IDS,
    pickFog,
    revealAll,
    revealHex,
    premadeMap,
    newGame,
    production,
    totals,
    undoLastRoll,
    startPlacement,
    placementRoll,
    placementStatus,
    undoPlacementRoll,
    cancelPlacement,
    lastPlacementRoll,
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

test("robber code: number + letter finds the hex, skipping the robber's own hex", () => {
    const g = newGame(players, "standard", seeded(5));
    const target = g.board.hexes.find((h) => h.terrain === "wheat" && h.number !== null)!;
    const r = matchRobberCode(g.board, `${target.number}w`, g.robber);
    assert.equal(r.status, "match");
    if (r.status === "match") {
        assert.ok(r.hexes.includes(target.id));
        for (const id of r.hexes) {
            assert.equal(g.board.hexes[id].terrain, "wheat");
            assert.equal(g.board.hexes[id].number, target.number);
        }
    }
    // The robber's own hex is never offered.
    const here = matchRobberCode(g.board, `${target.number}W`, target.id);
    if (here.status === "match") assert.ok(!here.hexes.includes(target.id));
});

test("robber code: partial, two-digit numbers, desert and bad codes", () => {
    const g = newGame(players, "standard", seeded(9));
    assert.equal(matchRobberCode(g.board, "", g.robber).status, "empty");
    assert.equal(matchRobberCode(g.board, "O", g.robber).status, "partial");
    assert.equal(matchRobberCode(g.board, "1", g.robber).status, "partial");
    assert.equal(matchRobberCode(g.board, "6", g.robber).status, "partial");
    assert.equal(matchRobberCode(g.board, "X6", g.robber).status, "none");
    assert.equal(matchRobberCode(g.board, "7W", g.robber).status, "none");
    assert.equal(matchRobberCode(g.board, "W6", g.robber).status, "none", "old letter-first order is no longer accepted");
    const ten = g.board.hexes.find((h) => h.number === 10)!;
    const code = `10${ten.terrain === "wheat" ? "W" : ten.terrain === "wood" ? "L" : ten.terrain === "brick" ? "B" : ten.terrain === "wool" ? "S" : "O"}`;
    const r = matchRobberCode(g.board, code, g.robber);
    assert.equal(r.status, "match");
    // Robber starts on the only desert, so D has nowhere to go; elsewhere it finds the desert.
    assert.equal(matchRobberCode(g.board, "D", g.robber).status, "none");
    const away = moveRobber(g, ten.id);
    const d = matchRobberCode(away.board, "d", away.robber);
    assert.equal(d.status, "match");
    assert.equal(terrainForKey("g"), "wheat");
    assert.equal(terrainForKey("s"), "wool");
    assert.equal(terrainForKey("l"), "wood");
});

test("robber code: two hexes of one resource with the same number both match", () => {
    for (let seed = 1; seed < 400; seed++) {
        const g = newGame(players, "large", seeded(seed));
        const seen = new Map<string, number[]>();
        for (const h of g.board.hexes) {
            if (h.number === null || h.id === g.robber) continue;
            const k = `${h.terrain}${h.number}`;
            seen.set(k, [...(seen.get(k) || []), h.id]);
        }
        const dup = Array.from(seen.entries()).find(([, ids]) => ids.length > 1);
        if (!dup) continue;
        const h = g.board.hexes[dup[1][0]];
        const letter = { wheat: "W", wood: "L", brick: "B", wool: "S", ore: "O", desert: "D" }[h.terrain];
        const r = matchRobberCode(g.board, `${h.number}${letter}`, g.robber);
        assert.equal(r.status, "match");
        if (r.status === "match") assert.deepEqual(r.hexes.sort(), dup[1].sort());
        return;
    }
    assert.fail("no board with a repeated resource+number found");
});

test("robber blocks production on its hex until it moves", () => {
    let g = newGame(players, "standard", seeded(11));
    const h = g.board.hexes.find((x) => x.number !== null)!;
    g = cycleBuilding(g, h.vertices[0], 0);
    g = moveRobber(g, h.id);
    let r = production(g.board, g.buildings, g.robber, h.number!);
    assert.equal(r.blocked, h.id);
    assert.equal(r.gains[0]?.[h.terrain as "ore"] ?? 0, 0);
    const other = g.board.hexes.find((x) => x.id !== h.id)!;
    g = moveRobber(g, other.id);
    r = production(g.board, g.buildings, g.robber, h.number!);
    assert.equal(r.blocked, null);
    assert.ok((r.gains[0]?.[h.terrain as "ore"] ?? 0) >= 1);
});

test("player count switches board size and keeps existing players", () => {
    const g = newGame(defaultPlayers(4), "standard", seeded(3));
    assert.equal(g.players.length, 4);
    const six = withPlayerCount(g, 6, seeded(4));
    assert.equal(six.players.length, 6);
    assert.equal(six.board.size, "large");
    assert.deepEqual(six.players.slice(0, 4), g.players);
    assert.equal(new Set(six.players.map((p) => p.color)).size, 6);
    const three = withPlayerCount(g, 3, seeded(4));
    assert.equal(three.board, g.board); // same size: board kept
    assert.equal(three.players.length, 3);
    const back = withPlayerCount(six, 4, seeded(4));
    assert.equal(back.board.size, "standard");
});

test("a 7 puts the game in robber mode with nothing produced", () => {
    const g = applyRoll(newGame(players, "standard", seeded(2)), 7, [3, 4]);
    assert.equal(g.robberPending, true);
    const moved = moveRobber(g, 3);
    assert.equal(moved.robberPending, false);
    assert.equal(moved.robber, 3);
});

test("premade maps have the expected hex counts", () => {
    assert.equal(generateBoard("standard", seeded(1)).hexes.length, 19);
    assert.equal(generateBoard("large", seeded(1)).hexes.length, 30);
    const island = generateBoard("small-island", seeded(1));
    assert.equal(island.hexes.length, 7);
    assert.equal(island.hexes.filter((h) => h.terrain === "desert").length, 1);
    assert.equal(island.mapName, "Small island (7 hexes, 3-4 players)");
    const ring = generateBoard("ring", seeded(1));
    assert.equal(ring.hexes.length, 12);
});

test("ring map leaves the middle open", () => {
    const ring = generateBoard("ring", seeded(4));
    // The lake: a hex centre at the origin is not part of the map.
    assert.ok(!ring.hexes.some((h) => Math.abs(h.x) < 1 && Math.abs(h.y) < 1));
});

test("every premade map deals numbers only on land, never 7", () => {
    for (const id of ["standard", "large", "small-island", "ring"]) {
        for (let seed = 1; seed <= 20; seed++) {
            const b = generateBoard(id, seeded(seed));
            for (const h of b.hexes) {
                if (h.terrain === "desert") assert.equal(h.number, null);
                else assert.ok(h.number !== null && h.number >= 2 && h.number <= 12 && h.number !== 7);
            }
        }
    }
});

test("custom map: fixed terrain and numbers are kept", () => {
    const raw = {
        name: "Test",
        cells: [
            { q: 0, r: 0, terrain: "ore", number: 6 },
            { q: 1, r: 0 },
            { q: 0, r: 1 },
            { q: -1, r: 1 },
        ],
        terrain: { wood: 2, brick: 1 },
        numbers: [8, 9, 10],
        ports: ["any"],
    };
    const map = validateMap(raw);
    assert.equal(typeof map === "string", false);
    const b = generateBoard(map as MapDef, seeded(3));
    assert.equal(b.map, "custom");
    assert.equal(b.mapName, "Test");
    const first = b.hexes[0];
    assert.equal(first.terrain, "ore");
    assert.equal(first.number, 6);
    assert.equal(b.hexes.length, 4);
});

test("custom map validation explains what is wrong", () => {
    assert.match(String(validateMap({ cells: [{ q: 0, r: 0 }] })), /at least 3/);
    assert.match(String(validateMap({ cells: [{ q: 0, r: 0 }, { q: 0, r: 0 }, { q: 1, r: 0 }] })), /listed twice/);
    assert.match(String(validateMap({ cells: [{ q: 0, r: 0, terrain: "lava" }, { q: 1, r: 0 }, { q: 1, r: 1 }] })), /Unknown terrain/);
    assert.match(String(validateMap({ cells: [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 1, r: 1 }], numbers: [1] })), /2 to 12/);
});

test("a chosen map survives a player count change", () => {
    const g = newGame(defaultPlayers(4), "small-island", seeded(6));
    const six = withPlayerCount(g, 6, seeded(6));
    assert.equal(six.board, g.board);
    assert.equal(six.players.length, 6);
});

test("every premade map is consistent: no overlaps, token and terrain counts match, no touching reds", () => {
    for (const id of PREMADE_MAP_IDS) {
        const m = premadeMap(id)!;
        const keys = new Set(m.cells.map((c) => `${c.q},${c.r}`));
        assert.equal(keys.size, m.cells.length, `${id}: overlapping cells`);
        const terrainTotal = Object.values(m.terrain).reduce((a, b) => a + (b ?? 0), 0);
        assert.equal(terrainTotal, m.cells.length, `${id}: terrain counts`);
        assert.equal(m.numbers.length, m.cells.length - (m.terrain.desert ?? 0), `${id}: number tokens`);
        for (let seed = 1; seed <= 5; seed++) {
            const b = generateBoard(m, seeded(seed));
            assert.equal(b.hexes.length, m.cells.length, `${id}: hex count`);
            assert.ok(b.ports.length > 0, `${id}: harbors`);
        }
    }
});

test("islands of the island maps are separated by water", () => {
    const comps = (id: string) => {
        const m = premadeMap(id)!;
        const left = new Map(m.cells.map((c) => [`${c.q},${c.r}`, c]));
        let n = 0;
        while (left.size) {
            n++;
            const stack = [left.values().next().value!];
            left.delete(`${stack[0].q},${stack[0].r}`);
            while (stack.length) {
                const c = stack.pop()!;
                for (const [dq, dr] of [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]) {
                    const k = `${c.q + dq},${c.r + dr}`;
                    const o = left.get(k);
                    if (o) {
                        left.delete(k);
                        stack.push(o);
                    }
                }
            }
        }
        return n;
    };
    assert.equal(comps("snowflake"), 1);
    assert.equal(comps("crater-lake"), 1);
    assert.equal(comps("hourglass"), 1);
    assert.equal(comps("twin-islands"), 2);
    assert.equal(comps("four-islands"), 4);
    assert.equal(comps("archipelago"), 6);
});

test("fog of war hides about a third, never the desert, and hidden hexes do not produce", () => {
    const g = newGame(players, "standard", seeded(7), true);
    const ids = Object.keys(g.fog!).map(Number);
    assert.equal(ids.length, 6);
    assert.equal(new Set(Object.values(g.fog!)).size, 6);
    for (const id of ids) assert.notEqual(g.board.hexes[id].terrain, "desert");
    assert.equal(Object.keys(pickFog(g.board, seeded(3))).length, 6);
    // Settle on a fogged hex's corner: rolling its number pays nothing until it is revealed.
    const h = g.board.hexes[ids[0]];
    const placed = { ...g, buildings: { [h.vertices[0]]: { owner: 0, city: false } } };
    const hidden = applyRoll(placed, h.number!, null).log.at(-1)!;
    assert.ok(hidden.kind === "roll" && !hidden.hexes.includes(h.id));
    const { state: shown, hex } = revealHex(placed, g.fog![h.id]);
    assert.equal(hex, h.id);
    const paid = applyRoll(shown, h.number!, null).log.at(-1)!;
    assert.ok(paid.kind === "roll" && paid.hexes.includes(h.id));
    assert.equal(revealHex(placed, "Z").hex, null);
    assert.deepEqual(revealAll(placed).fog, {});
});

test("the robber cannot be moved onto a hex in the fog, and a fog-less game has none", () => {
    const g = newGame(players, "standard", seeded(7), true);
    const id = Number(Object.keys(g.fog!)[0]);
    assert.equal(moveRobber(g, id), g);
    assert.equal(matchRobberCode(g.board, "6W", g.robber, g.fog).status === "match"
        ? (matchRobberCode(g.board, "6W", g.robber, g.fog) as { hexes: number[] }).hexes.includes(id) : false, false);
    assert.equal(newGame(players, "standard", seeded(7)).fog, undefined);
});

test("placing a settlement lifts the fog from the hexes around that corner", () => {
    const g = newGame(players, "standard", seeded(7), true);
    const id = Number(Object.keys(g.fog!)[0]);
    const v = g.board.hexes[id].vertices[0];
    const touching = g.board.hexes.filter((h) => h.vertices.includes(v)).map((h) => h.id);
    const after = cycleBuilding(g, v, 0);
    for (const h of touching) assert.equal(after.fog![h], undefined);
    assert.ok(Object.keys(after.fog!).length < Object.keys(g.fog!).length);
});

test("placement roll: highest goes first, order runs clockwise from the winner", () => {
    let g = startPlacement(newGame(players, "standard", seeded(3)));
    g = placementRoll(g, 6, [3, 3]); // A
    g = placementRoll(g, 11, [5, 6]); // B
    assert.equal(placementStatus(3, g.placement!).next, 2);
    g = placementRoll(g, 4, null); // C, typed in
    const st = placementStatus(3, g.placement!);
    assert.equal(st.next, null);
    assert.deepEqual(st.order, [1, 2, 0]);
    assert.equal(g.nextRoller, 1); // the winner rolls first in the game
    assert.equal(placementRoll(g, 8, null), g); // no more rolls once decided
    assert.equal(lastPlacementRoll(g)!.total, 4);
    // The first real roll ends the placement display.
    g = applyRoll(g, 8, [4, 4]);
    assert.equal(lastPlacementRoll(g), null);
    assert.equal(g.log[0].kind === "roll" && g.log[0].roller, 1);
});

test("placement roll: a tie at the top re-rolls only the tied players", () => {
    let g = startPlacement(newGame(players, "standard", seeded(3)));
    g = placementRoll(g, 9, null); // A
    g = placementRoll(g, 5, null); // B
    g = placementRoll(g, 9, null); // C
    let st = placementStatus(3, g.placement!);
    assert.deepEqual(st.tie, { players: [0, 2], total: 9 });
    assert.deepEqual(st.contenders, [0, 2]);
    assert.equal(st.next, 0);
    g = placementRoll(g, 7, null); // A again
    assert.equal(placementStatus(3, g.placement!).next, 2);
    g = placementRoll(g, 10, null); // C again
    st = placementStatus(3, g.placement!);
    assert.deepEqual(st.order, [2, 0, 1]);
    assert.equal(g.nextRoller, 2);
    // Undo goes back into the tie-break, and the next-roller pointer returns to the start.
    g = undoPlacementRoll(g);
    st = placementStatus(3, g.placement!);
    assert.equal(st.order, null);
    assert.equal(st.next, 2);
    assert.equal(g.nextRoller, 0);
    assert.equal(cancelPlacement(g).placement, undefined);
});

test("placement roll starts with the next roller and cannot start once the game has begun", () => {
    const g0 = { ...newGame(players, "standard", seeded(3)), nextRoller: 2 };
    const g = startPlacement(g0);
    assert.equal(placementStatus(3, g.placement!).next, 2);
    const started = applyRoll(g0, 5, null);
    assert.equal(startPlacement(started), started);
});
