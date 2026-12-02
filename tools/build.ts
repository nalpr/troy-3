import { $ } from "bun";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { pages, type PageDef } from "../src/site";
import { cssTokens, hex, neon } from "../src/style/tokens";

/**
 * Builds every page in src/site.ts into docs/ (GitHub Pages: main /docs). Page HTML is generated
 * from the one PageDef list. The map page is static HTML generated from catalog/catalog.json.
 */
const gen = ".gen"; // rebuildable
rmSync(gen, { recursive: true, force: true });
rmSync("docs", { recursive: true, force: true });
mkdirSync("docs", { recursive: true });
const icon = (g: string) =>
  `data:image/svg+xml,<svg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 100 100%27><rect width=%27100%27 height=%27100%27 fill=%27%2305040a%27/><text x=%2750%27 y=%2772%27 font-size=%2766%27 text-anchor=%27middle%27>${encodeURIComponent(g)}</text></svg>`;
const head = (p: PageDef, css: string) => `<meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
    <meta name="theme-color" content="#05040a" />
    <title>${p.title}</title>
    <link rel="icon" href="${icon(p.favicon)}" />
    <style>${cssTokens()} :root { --accent: ${hex(neon[p.accent])}; }</style>
    ${css}`;

for (const p of pages as readonly PageDef[]) {
  const out = `docs/${p.path}`;
  if (p.entry) {
    const up = "../../"; // from .gen/<id>/
    mkdirSync(`${gen}/${p.id}`, { recursive: true });
    writeFileSync(
      `${gen}/${p.id}/index.html`,
      `<!doctype html>
<html lang="en" data-page="${p.id}">
  <head>
    ${head(p, `<link rel="stylesheet" href="${up}src/style/troy.css" />
    <script type="module" src="${up}src/${p.entry}"></script>`)}
  </head>
  <body>
    <div id="world"></div>
    <a class="maplink" href="./map/" aria-label="map of the engine">▦</a>
  </body>
</html>
`,
    );
    await $`bun build ./${gen}/${p.id}/index.html --target=browser --outdir=./${out || "."} --minify`.quiet();
  } else if (p.id === "map") {
    mkdirSync(out, { recursive: true });
    const { renderMap } = await import("./map-page");
    const catalog = existsSync("catalog/catalog.json") ? JSON.parse(readFileSync("catalog/catalog.json", "utf8")) : { modules: [], totals: {} };
    writeFileSync(`${out}index.html`, renderMap(catalog, head(p, "")));
  }
}
writeFileSync("docs/.nojekyll", "");
console.log(`built docs/: ${pages.map((p) => p.id).join(" ")}`);
