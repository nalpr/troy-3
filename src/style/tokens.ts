/**
 * Troy 3 design tokens — cyber / computer / devilish. One source for Pixi (numbers) and CSS
 * (tools/build.ts writes them as custom properties into style/tokens.css).
 */
export const base = {
  void: 0x05040a, // near-black world
  deep: 0x0c0a16, // panels, frames' inside
  grid: 0x1b1630, // backdrop grid lines
  dim: 0x3a3358, // quiet lines
  bone: 0xe8e6ff, // the few light marks
} as const;

export const neon = {
  acid: 0xb6ff2e,
  magenta: 0xff2bd6,
  red: 0xff2448,
  cyan: 0x1ee8ff,
  amber: 0xffb020,
  violet: 0x9a6bff,
} as const;
export type Accent = keyof typeof neon;

export const font = {
  mono: `"JetBrains Mono", "IBM Plex Mono", ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace`,
} as const;

export const motion = {
  breathe: 2.6, // s per idle breath
  glitch: 0.32, // s of glitch on refusal
  trail: 0.45, // s a grab trail lingers
} as const;

export const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

export function cssTokens() {
  const lines = [
    ...Object.entries(base).map(([k, v]) => `--${k}: ${hex(v)};`),
    ...Object.entries(neon).map(([k, v]) => `--${k}: ${hex(v)};`),
    `--mono: ${font.mono};`,
  ];
  return `:root { ${lines.join(" ")} }\n`;
}
