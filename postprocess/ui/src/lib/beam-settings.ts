/** Session-only controls for the search capsule's inner pulse. */
export interface BeamSettings {
  enabled: boolean
  strength: number
  glowSize: number
  duration: number
}

export const DEFAULT_BEAM: BeamSettings = {
  enabled: true, strength: .9, glowSize: 1.1, duration: 2.8,
}
