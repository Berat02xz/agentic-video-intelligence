import type { Scene } from "./video"

export interface SeekRequest { time: number; serial: number; play: boolean }

export const END_EPSILON = .0001
export interface PlaybackRange { scene: Scene; start: number; end: number; offset: number }

/** Timeline positions omit every source interval that is not visible in the queue. */
export function playbackRanges(scenes: Scene[], sourceDuration = Infinity): PlaybackRange[] {
  let offset = 0
  return scenes.flatMap(scene => {
    const start = scene.source.scene_start_time, end = Math.min(scene.source.scene_end_time, sourceDuration)
    if (end <= start) return []
    const range = { scene, start, end, offset }
    offset += end - start
    return [range]
  })
}
export function playbackDuration(ranges: PlaybackRange[]) {
  const last = ranges.at(-1)
  return last ? last.offset + last.end - last.start : 0
}
export function sourceAtPosition(ranges: PlaybackRange[], position: number): number | null {
  if (!ranges.length) return null
  const target = Math.max(0, Math.min(playbackDuration(ranges), position))
  const range = ranges.find(item => target < item.offset + item.end - item.start) || ranges.at(-1)!
  return Math.min(range.end - END_EPSILON, range.start + target - range.offset)
}
export function positionAtSource(ranges: PlaybackRange[], time: number) {
  for (const range of ranges) {
    if (time < range.start) return range.offset
    if (time < range.end - END_EPSILON * 2) return range.offset + time - range.start
  }
  return playbackDuration(ranges)
}
