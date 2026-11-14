import type { BorderBeamColorVariant, BorderBeamSize } from "border-beam"

export interface BeamSettings {
  enabled: boolean
  activation: "always" | "interactive"
  size: BorderBeamSize
  processingSize: BorderBeamSize
  palette: BorderBeamColorVariant | "accent"
  strength: number
  brightness: number
  saturation: number
  glowSize: number
  duration: number
  animatedColors: boolean
}

export const DEFAULT_BEAM: BeamSettings = {
  enabled: true, activation: "always", size: "md", processingSize: "pulse-inner", palette: "accent",
  strength: .9, brightness: 1.5, saturation: 1.6, glowSize: 1.1, duration: 2.8, animatedColors: true,
}

export const BEAM_STYLES: [BorderBeamSize, string][] = [
  ["sm", "Compact border"], ["md", "Full border"], ["line", "Traveling line"],
  ["pulse-inner", "Inner pulse"], ["pulse-outside", "Outer pulse"],
]

export const BEAM_PALETTES: [BeamSettings["palette"], string][] = [
  ["accent", "Project accent"],
  ["colorful", "Rainbow"], ["ocean", "Ocean"], ["sunset", "Sunset"], ["forest", "Forest"],
  ["candy", "Candy"], ["ice", "Ice"], ["gold", "Gold"], ["mono", "Monochrome"],
]

// Recolor only the library's decorative layers. Its masks, movement, blur,
// intensity and timing stay intact; CSS tokens update immediately on project changes.
const accentEdge = "linear-gradient(120deg, color-mix(in oklab, var(--primary), white 18%), var(--primary) 45%, color-mix(in oklab, var(--primary), black 20%))"
const accentPulse = [1, 2, 3].map((region, index) =>
  `radial-gradient(ellipse calc(150px * var(--bw${region}-{id}, 1)) calc(48px * var(--bh${region}-{id}, 1)) at calc(${[20, 65, 95][index]}% + var(--bx${region}-{id}, 0px)) calc(${index === 1 ? 100 : 0}% + var(--by${region}-{id}, 0px)), color-mix(in oklab, var(--primary) 85%, transparent), transparent)`
).join(",")
export const PROJECT_ACCENT_BEAM_CSS = `
[data-beam="{id}"][data-project-accent="true"] { --beam-stroke-opacity: 2; --beam-inner-opacity: 2; --beam-bloom-opacity: 2; }
[data-beam="{id}"][data-project-accent="true"]::before, [data-beam="{id}"][data-project-accent="true"]::after {
  filter: brightness(var(--project-beam-brightness)) saturate(var(--project-beam-saturation));
}
[data-beam="{id}"][data-project-accent="true"]::after, [data-beam="{id}"][data-project-accent="true"] [data-beam-bloom] { background: ${accentEdge}; }
[data-beam="{id}"][data-project-accent="true"]::before {
  background: radial-gradient(ellipse at 50% 100%, color-mix(in oklab, var(--primary) 70%, transparent), transparent 75%);
  box-shadow: inset 0 0 6px 1px color-mix(in oklab, var(--primary) 30%, transparent);
}
[data-beam="{id}"][data-project-accent="true"][data-beam-size^="pulse"]::after,
[data-beam="{id}"][data-project-accent="true"][data-beam-size^="pulse"]::before,
[data-beam="{id}"][data-project-accent="true"][data-beam-size^="pulse"] [data-beam-bloom] { background: ${accentPulse}; }
[data-beam="{id}"][data-project-accent="true"][data-beam-size="line"]::before {
  background: radial-gradient(ellipse 110px 40px at calc(var(--beam-x-{id}, .5) * 100%) 100%, var(--primary), transparent);
}
`
