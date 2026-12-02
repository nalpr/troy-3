/**
 * Divis — Nima's own world (sources: /workspace/divis-sources/drive/INDEX.md, the Drive design
 * sheet, dossiers and mythology doc). Divis is the collective; each individual is a div (دیو):
 * geometric, a bit scary, no hands or legs, one colour, printable. "Different instincts. Same direction."
 *
 * Open source conflicts, deliberately NOT resolved here: who carries vs who gives out (oDivi vs
 * ODiVi), and whether the loop starts at LOOK or WANT. Troy 3 follows the mythology doc (LOOK
 * first) and seats ODiVi (the carrier) at GIVE OUT.
 */
export const loop = ["look", "want", "organize", "prepare", "print", "fail", "give", "repeat"] as const;
export type Step = (typeof loop)[number];
export const sigil: Record<Step, string> = { look: "◉", want: "♥", organize: "▤", prepare: "✂", print: "⎙", fail: "✕", give: "◫", repeat: "⟳" };

export type DivId = "tidivi" | "lodivi" | "odivi" | "cudivi" | "divis" | "de" | "odivi-carrier" | "dedivi";
export const divs: readonly { id: DivId; name: string; role: string; step: Step; midi: number }[] = [
  { id: "tidivi", name: "TiDivi", role: "observer / engineer", step: "look", midi: 64 },
  { id: "lodivi", name: "LODiVi", role: "desire", step: "want", midi: 67 },
  { id: "odivi", name: "oDivi", role: "organizer", step: "organize", midi: 69 },
  { id: "cudivi", name: "cudivi", role: "cuts and packs", step: "prepare", midi: 71 },
  { id: "divis", name: "DiViS", role: "the maker", step: "print", midi: 72 },
  { id: "de", name: "De", role: "failure that learns", step: "fail", midi: 60 },
  { id: "odivi-carrier", name: "ODiVi", role: "carrier", step: "give", midi: 74 },
  { id: "dedivi", name: "DeDiVi", role: "the Evil Tutor, two-faced", step: "repeat", midi: 76 },
];
export const div = (id: DivId) => divs.find((d) => d.id === id)!;
