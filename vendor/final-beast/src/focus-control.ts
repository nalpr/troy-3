import type { SpatialTarget } from "./spatial-focus";

/** A foreground command, deliberately separate from the overview's local controls. */
export function makeFocusControl(
  entries: readonly { label: string; target: SpatialTarget }[],
  focus: (target: SpatialTarget) => { readonly reason: string } | undefined,
) {
  const panel = document.createElement("div");
  panel.className = "spatial-focus";
  const select = document.createElement("select");
  select.setAttribute("aria-label", "Spatial target");
  entries.forEach(({ label }, index) => select.add(new Option(label, String(index))));
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Focus target";
  const status = document.createElement("p");
  status.role = "status";
  button.onclick = () => {
    const entry = entries[select.selectedIndex];
    if (!entry) return;
    const failed = focus(entry.target);
    status.textContent = failed ? `Focus rejected: ${failed.reason}.` : `Framed ${entry.label}.`;
  };
  panel.append(select, button, status);
  return panel;
}
