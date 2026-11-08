import { useEffect, useMemo, useRef, useState, type RefObject } from "react"
import { END_EPSILON, playbackDuration, playbackRanges, positionAtSource, sourceAtPosition, type SeekRequest } from "@/lib/playback"
import type { Scene } from "@/lib/video"

interface Options {
  player: RefObject<HTMLVideoElement | null>; scenes: Scene[]; loopSceneId?: string | null
  mode: string; autoplay: boolean; seekRequest: SeekRequest | null
  onMode: (mode: string) => void; onTime: (time: number) => void
}

/** One media element follows the visible queue, including gaps, end stops, and scene loops. */
export function useTimelinePlayback({ player, scenes, loopSceneId, mode, autoplay, seekRequest, onMode, onTime }: Options) {
  const [sourceTime, setSourceTime] = useState(0)
  const [sourceDuration, setSourceDuration] = useState(Infinity)
  const [playing, setPlaying] = useState(false)
  const [notice, setNotice] = useState("")
  const isPlaying = useRef(false)
  const playRequest = useRef(0)
  const pendingSeek = useRef(0)
  const boundaryTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const actions = useRef<{ tick: () => void; schedule: () => void; toggle: () => void } | null>(null)
  const queue = useMemo(() => {
    const loop = scenes.find(scene => scene.source.scene_id === loopSceneId)
    return loop ? [loop] : scenes
  }, [scenes, loopSceneId])
  const looping = Boolean(loopSceneId && queue.some(scene => scene.source.scene_id === loopSceneId))
  const ranges = useMemo(() => playbackRanges(queue, sourceDuration), [queue, sourceDuration])
  const duration = playbackDuration(ranges)

  function clearBoundary() {
    if (boundaryTimer.current !== null) clearTimeout(boundaryTimer.current)
    boundaryTimer.current = null
  }
  function publish(time: number) { setSourceTime(time); onTime(time) }
  function move(time: number) {
    pendingSeek.current = time
    const node = player.current
    if (node && node.readyState >= 1 && Math.abs(node.currentTime - time) > END_EPSILON / 2) node.currentTime = time
    publish(time)
  }
  function pause() { playRequest.current++; clearBoundary(); isPlaying.current = false; setPlaying(false); player.current?.pause() }
  function play() {
    if (!ranges.length || !player.current) return
    const request = ++playRequest.current
    isPlaying.current = true; setPlaying(true)
    player.current.play().catch(() => { if (request === playRequest.current) { pause(); setNotice("Press play to start playback.") } })
  }
  function stopAtEnd() {
    const last = ranges.at(-1)
    pause()
    if (last) move(Math.max(last.start, last.end - END_EPSILON))
  }
  function tick() {
    const node = player.current
    if (!node || node.seeking) return
    if (!ranges.length) { pause(); return }
    const time = node.currentTime
    if (ranges.some(range => time >= range.start && time < range.end)) { publish(time); return }
    const next = ranges.find(range => range.start > time)
    if (next) move(next.start)
    else if (looping) move(ranges[0].start)
    else stopAtEnd()
  }
  function schedule() {
    clearBoundary()
    const node = player.current
    if (!node || !isPlaying.current || node.seeking || mode !== "video") return
    const range = ranges.find(range => node.currentTime >= range.start && node.currentTime < range.end)
    if (!range) return
    const remaining = (range.end - node.currentTime) / Math.max(.1, node.playbackRate || 1)
    boundaryTimer.current = setTimeout(() => {
      if (!isPlaying.current || !player.current || player.current.seeking) return
      // Buffering can stop the media clock while real time continues.
      if (player.current.currentTime < range.end - .002) { actions.current?.schedule(); return }
      const next = ranges[ranges.indexOf(range) + 1]
      // Adjacent scenes already share one continuous media stream. Seeking here,
      // even a few milliseconds backward, interrupts audio decoding unnecessarily.
      if (next) {
        if (Math.abs(next.start - range.end) > END_EPSILON) move(next.start)
        else publish(player.current.currentTime)
      }
      else if (looping) move(ranges[0].start)
      else stopAtEnd()
      actions.current?.schedule()
    }, Math.max(5, remaining * 1000))
  }
  function toggle() {
    if (mode === "inactive" || !ranges.length) return
    if (isPlaying.current) { pause(); return }
    onMode("video")
    const time = player.current?.currentTime ?? pendingSeek.current
    if (!ranges.some(range => time >= range.start && time < range.end - END_EPSILON * 2)) {
      move((ranges.find(range => range.start > time) || ranges[0]).start)
    }
    play()
  }
  actions.current = { tick, schedule, toggle }

  useEffect(() => {
    const node = player.current
    return () => { playRequest.current++; isPlaying.current = false; clearBoundary(); node?.pause(); node?.removeAttribute("src"); node?.load() }
  }, [player])
  useEffect(() => {
    clearBoundary()
    if (!ranges.length) { pause(); return }
    const time = player.current && player.current.readyState >= 1 ? player.current.currentTime : pendingSeek.current
    if (!ranges.some(range => time >= range.start && time < range.end - END_EPSILON / 2)) move(ranges[0].start)
    schedule()
    return clearBoundary
    // Queue changes preserve paused/playing state; ordinary clock updates do not seek.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ranges, looping])
  useEffect(() => {
    if (!seekRequest || !ranges.length) return
    const range = ranges.find(range => seekRequest.time >= range.start && seekRequest.time < range.end)
      || ranges.find(range => range.start >= seekRequest.time) || ranges.at(-1)!
    move(Math.max(range.start, Math.min(range.end - END_EPSILON, seekRequest.time)))
    if (seekRequest.play && mode === "video") play()
    schedule()
    // Explicit source seeks are independent of the running media clock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seekRequest])
  useEffect(() => {
    if (mode !== "video") pause()
    else if (autoplay && ranges.length) play()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, autoplay])
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if ((event.code !== "Space" && event.key !== " ") || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="combobox"]')) return
      if (document.querySelector('[role="menu"], [role="listbox"]')) return
      event.preventDefault(); if (!event.repeat) actions.current?.toggle()
    }
    const hidden = () => { if (document.hidden) pause() }
    document.addEventListener("keydown", keyboard); document.addEventListener("visibilitychange", hidden)
    return () => { document.removeEventListener("keydown", keyboard); document.removeEventListener("visibilitychange", hidden) }
    // Handlers read current queue/mode through the action ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (!playing || mode !== "video") return
    let frame = 0
    const check = () => {
      const node = player.current
      if (node && !node.seeking && !ranges.some(range => node.currentTime >= range.start && node.currentTime < range.end)) {
        actions.current?.tick(); actions.current?.schedule()
      }
      frame = requestAnimationFrame(check)
    }
    frame = requestAnimationFrame(check)
    return () => cancelAnimationFrame(frame)
  }, [playing, mode, ranges, player])

  return {
    sourceTime, time: positionAtSource(ranges, sourceTime), duration, playing, notice, setNotice, toggle,
    seek(position: number) { const time = sourceAtPosition(ranges, position); if (time !== null) { move(time); schedule() } },
    onLoadedMetadata() {
      const node = player.current
      if (!node) return
      if (Number.isFinite(node.duration)) setSourceDuration(node.duration)
      node.currentTime = Math.min(pendingSeek.current, node.duration || pendingSeek.current)
      if (mode === "video" && autoplay) play()
    },
    onTimeUpdate() { tick(); schedule() },
    onSeeked() { tick(); schedule() },
    onPlay() { isPlaying.current = true; setPlaying(true); setNotice(""); tick(); schedule() },
    onPause() { playRequest.current++; clearBoundary(); isPlaying.current = false; setPlaying(false) },
    onEnded() { if (looping && ranges.length) { move(ranges[0].start); play() } else stopAtEnd() },
    onWaiting: clearBoundary, onPlaying: schedule,
  }
}
