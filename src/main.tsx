// Table mode entry point. scripts/build.js bundles this into one offline
// HTML file (dist/catan-table.html) that runs from file:// with no server,
// for example on a Raspberry Pi driving a projector.
import { createRoot } from "react-dom/client";

import TableApp from "./TableApp";
import dice from "../assets/sounds/dice.mp3";
import robber from "../assets/sounds/robber.mp3";

const projector = new URLSearchParams(window.location.search).get("view") === "projector";

createRoot(document.getElementById("root")!).render(
    <TableApp ready projector={projector} projectorUrl="?view=projector" sounds={{ dice, robber }} />,
);
