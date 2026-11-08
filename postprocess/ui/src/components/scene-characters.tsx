import { useState } from "react"
import { UserRound } from "lucide-react"
import { Button } from "@/components/ui/button"
import { mediaUrl, scenePeople, type Scene, type ScenePerson } from "@/lib/video"

interface IdentityProps {
  person: ScenePerson; scene: Scene; videoId: string; references: Map<string, string>
  onCharacter: (id: string) => void
  imageOnly?: boolean
}

/** Assigned identities use saved portraits; unknown faces use their actual frame crop. */
export function CharacterIdentity({ person, scene, videoId, references, onCharacter, imageOnly = false }: IdentityProps) {
  const [size, setSize] = useState({ width: 0, height: 0 })
  const reference = person.characterId ? references.get(person.characterId) : undefined
  const src = mediaUrl(videoId, reference || (person.face ? scene.source.frame_path : undefined))
  const [failedSrc, setFailedSrc] = useState("")
  const label = person.characterId?.replace("character_", "Character ") || "Unidentified"
  let crop
  if (!reference && person.face && size.width && size.height) {
    const [x, y, width, height] = person.face.bbox
    const side = Math.max(width, height, 1) * 1.35
    crop = { width: `${size.width / side * 100}%`, height: `${size.height / side * 100}%`,
      left: `${-(x - (side - width) / 2) / side * 100}%`, top: `${-(y - (side - height) / 2) / side * 100}%` }
  }
  return <Button variant="ghost" className="character-identity" title={label} aria-label={`Explore ${person.characterId || person.key}`} onClick={() => onCharacter(person.characterId || "unknown")}>
    <span className="character-portrait">{src && failedSrc !== src ? <img src={src} alt={label} style={crop}
      className={reference ? "reference-portrait" : "frame-portrait"} onError={() => setFailedSrc(src)}
      onLoad={event => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} /> : <UserRound />}</span>
    {!imageOnly && <span className="character-identity-label"><span>{label}</span><span>{person.characterId ? "In this scene" : "Identity not assigned"}</span></span>}
  </Button>
}

export function SceneAvatars({ scene, videoId, references, onCharacter }: Omit<IdentityProps, "person">) {
  const people = scenePeople(scene)
  if (!people.length) return null
  return <div className="context-avatars" aria-label="People in current scene">
    {people.map(person => <div className="presence-card" key={person.characterId || `${scene.source.scene_id}:${person.key}`}>
      <CharacterIdentity person={person} scene={scene} videoId={videoId} references={references} onCharacter={onCharacter} imageOnly />
    </div>)}
  </div>
}
