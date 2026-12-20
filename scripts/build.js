#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-var-requires */
// Builds table mode into one self-contained HTML file that works offline
// (file://, no server, no internet): React, the tile images, the dice and
// robber sounds and the Tailwind CSS are all inlined.
//
//   npm run build        -> dist/catan-table.html
//                           and keyboard-table/catan-table.html (same file,
//                           in the ready-to-use folder for a Raspberry Pi)
//
// The Raspberry Pi installer (pi/install-kiosk.sh) downloads the committed
// copy of that file, so re-run this and commit after changing table mode.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const outDir = path.join(root, "dist");
const outFile = path.join(outDir, "catan-table.html");
const readyFile = path.join(root, "keyboard-table", "catan-table.html");

async function main() {
    const js = await esbuild.build({
        entryPoints: [path.join(root, "src/main.tsx")],
        bundle: true,
        minify: true,
        write: false,
        format: "iife",
        target: "es2020",
        jsx: "automatic",
        loader: { ".png": "dataurl", ".mp3": "dataurl" },
        define: { "process.env.NODE_ENV": '"production"' },
        legalComments: "none",
    });

    // Tailwind with only the table files as content keeps the CSS small.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "table-css-"));
    const cfg = path.join(tmp, "tailwind.config.js");
    fs.writeFileSync(
        cfg,
        `module.exports = { content: [${JSON.stringify(path.join(root, "src/**/*.tsx"))}], plugins: [require(${JSON.stringify(require.resolve("@tailwindcss/forms"))})] };`,
    );
    const input = path.join(tmp, "in.css");
    fs.writeFileSync(input, "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n");
    const cssOut = path.join(tmp, "out.css");
    execFileSync(path.join(root, "node_modules/.bin/tailwindcss"), ["-c", cfg, "-i", input, "-o", cssOut, "--minify"], {
        stdio: "inherit",
    });
    const css = fs.readFileSync(cssOut, "utf8");
    fs.rmSync(tmp, { recursive: true, force: true });

    const script = js.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Catan table mode</title>
<style>${css}
html,body{margin:0;background:#000;font-family:"Noto Sans","Segoe UI",system-ui,sans-serif}</style>
</head>
<body>
<div id="root"></div>
<script>${script}</script>
</body>
</html>
`;
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(outFile, html);
    fs.mkdirSync(path.dirname(readyFile), { recursive: true });
    fs.writeFileSync(readyFile, html);
    // The folder must work on its own once copied to a Pi or USB stick.
    fs.copyFileSync(path.join(root, "pi", "install-kiosk.sh"), path.join(path.dirname(readyFile), "install-kiosk.sh"));
    console.log(`wrote ${path.relative(process.cwd(), outFile)} (${Math.round(html.length / 1024)} KB)`);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
