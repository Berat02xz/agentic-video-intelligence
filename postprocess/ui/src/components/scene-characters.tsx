import { useState } from "react"
import { UserRound } from "lucide-react"
import { Button } from "@/components/ui/button"
import { mediaUrl, previewUrl, scenePeople, type Scene, type ScenePerson } from "@/lib/video"

interface IdentityProps {
  person: ScenePerson; scene: Scene; videoId: string; references: Map<string, string>
  onCharacter: (id: string) => void
  imageOnly?: boolean
}

type PortraitProps = Pick<IdentityProps, "person" | "scene" | "videoId" | "references"> & { loading?: "eager" | "lazy" }

/** A shared non-interactive portrait, including saved-frame crops and image fallbacks. */
export function CharacterPortrait({ person, scene, videoId, references, loading = "eager" }: PortraitProps) {
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [failedSources, setFailedSources] = useState<string[]>([])
  const reference = person.characterId ? references.get(person.characterId) : undefined
  const referenceSrc = mediaUrl(videoId, reference)
  const useReference = Boolean(referenceSrc && !failedSources.includes(referenceSrc))
  const referencePreview = previewUrl(videoId, reference, "avatar-112")
  const cropPreview = person.face && previewUrl(videoId, scene.source.frame_path, "crop-112", person.face.bbox)
  const src = useReference ? referencePreview && !failedSources.includes(referencePreview) ? referencePreview : referenceSrc
    : cropPreview && !failedSources.includes(cropPreview) ? cropPreview : mediaUrl(videoId, person.face ? scene.source.frame_path : undefined)
  const label = person.characterId?.replace("character_", "Character ") || "Unidentified"
  let crop
  if (!useReference && src !== cropPreview && person.face && size.width && size.height) {
    const [x, y, width, height] = person.face.bbox
    const side = Math.max(width, height, 1) * 1.35
    crop = { width: `${size.width / side * 100}%`, height: `${size.height / side * 100}%`,
      left: `${-(x - (side - width) / 2) / side * 100}%`, top: `${-(y - (side - height) / 2) / side * 100}%` }
  }
  return <span className="character-portrait">{src && !failedSources.includes(src) ? <img key={src} src={src} alt={label} style={crop} loading={loading} decoding="async" draggable={false} width={112} height={112}
    className={useReference || src === cropPreview ? "reference-portrait" : "frame-portrait"} onError={() => setFailedSources(previous => [...previous, src])}
    onLoad={event => { if (!useReference && src !== cropPreview) setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight }) }} /> : <UserRound />}</span>
}

/** Assigned identities use saved portraits; unknown faces use their actual frame crop. */
export function CharacterIdentity({ person, scene, videoId, references, onCharacter, imageOnly = false }: IdentityProps) {
  const label = person.characterId?.replace("character_", "Character ") || "Unidentified"
  return <Button variant="ghost" className="character-identity" title={label} aria-label={`Explore ${person.characterId || person.key}`} onClick={() => onCharacter(person.characterId || "unknown")}>
    <CharacterPortrait person={person} scene={scene} videoId={videoId} references={references} />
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
