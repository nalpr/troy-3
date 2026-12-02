/**
 * The one definition of every Troy 3 page. tools/build.ts generates each page's HTML from this
 * list; tools/catalog.ts attributes engine use to the pages through their import graph.
 */
export type PageDef = Readonly<{ id: string; path: string; entry?: string; title: string; accent: keyof typeof import("./style/tokens").neon; favicon: string }>;
export const pages = [
  { id: "world", path: "", entry: "world/main.ts", title: "TROY·3", accent: "red", favicon: "👁" },
  { id: "map", path: "map/", title: "TROY·3 // MAP", accent: "cyan", favicon: "▦" },
] as const satisfies readonly PageDef[];
