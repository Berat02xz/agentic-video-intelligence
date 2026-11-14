import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { LiveFaceStream } from "./live-face-stream"

const faces = Array.from({ length: 30 }, (_, index) => ({ character_id: `character_${String(index + 1).padStart(3, "0")}`, reference_path: `faces/character_${String(index + 1).padStart(3, "0")}.jpg` }))
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(84)
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it("reveals batched arrivals individually, newest first, and shrinks older portraits", () => {
  const view = render(<LiveFaceStream faces={faces.slice(0, 3)} videoId="a" paused={false} />)
  act(() => { vi.advanceTimersByTime(0) })
  expect(screen.getAllByRole("img").map(image => image.getAttribute("alt"))).toEqual(["Character 001"])
  act(() => { vi.advanceTimersByTime(380) })
  expect(screen.getAllByRole("img").map(image => image.getAttribute("alt"))).toEqual(["Character 002", "Character 001"])
  expect(screen.getByAltText("Character 001").parentElement?.style.getPropertyValue("--face-scale")).toBe("0.775")
  view.rerender(<LiveFaceStream faces={faces.slice(0, 3)} videoId="a" paused />)
  act(() => { vi.advanceTimersByTime(5000) })
  expect(screen.queryByAltText("Character 003")).toBeNull()
  view.rerender(<LiveFaceStream faces={faces.slice(0, 3)} videoId="a" paused={false} />)
  act(() => { vi.advanceTimersByTime(380) })
  expect(screen.getAllByRole("img")[0].getAttribute("alt")).toBe("Character 003")
  view.rerender(<LiveFaceStream faces={[...faces.slice(0, 3)]} videoId="a" paused={false} />)
  act(() => { vi.advanceTimersByTime(1000) })
  expect(screen.getAllByRole("img")).toHaveLength(3)
  fireEvent.error(screen.getByAltText("Character 003"))
  fireEvent.error(screen.getByAltText("Character 003"))
  expect(screen.getByLabelText("Character 003")).toBeTruthy()
})

it("bounds burst queues and cancels pending arrivals when the project changes", () => {
  const view = render(<LiveFaceStream key="a" faces={faces} videoId="a" paused={false} />)
  for (let index = 0; index < 28; index++) act(() => { vi.advanceTimersByTime(380) })
  expect(document.querySelectorAll(".face-arrival")).toHaveLength(16)
  expect(screen.getAllByRole("listitem")).toHaveLength(3)
  expect(screen.getAllByRole("img")[0].getAttribute("alt")).toBe("Character 030")
  view.rerender(<LiveFaceStream key="b" faces={[]} videoId="b" paused={false} />)
  act(() => { vi.advanceTimersByTime(5000) })
  expect(document.querySelectorAll(".face-arrival")).toHaveLength(0)
})
