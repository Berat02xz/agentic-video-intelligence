import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { FullscreenControl } from "./fullscreen-control"

const originalElement = Object.getOwnPropertyDescriptor(document, "fullscreenElement")
const originalEnabled = Object.getOwnPropertyDescriptor(document, "fullscreenEnabled")
beforeEach(() => {
  Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => null })
  Object.defineProperty(document, "fullscreenEnabled", { configurable: true, get: () => true })
})
afterEach(() => {
  cleanup(); vi.restoreAllMocks()
  for (const [key, descriptor] of [["fullscreenElement", originalElement], ["fullscreenEnabled", originalEnabled]] as const) {
    if (descriptor) Object.defineProperty(document, key, descriptor)
    else Reflect.deleteProperty(document, key)
  }
  Reflect.deleteProperty(document.documentElement, "requestFullscreen")
  Reflect.deleteProperty(document, "exitFullscreen")
})

it("enters fullscreen and tracks browser exit independently of its button", async () => {
  let current: Element | null = null
  vi.spyOn(document, "fullscreenElement", "get").mockImplementation(() => current)
  vi.spyOn(document, "fullscreenEnabled", "get").mockReturnValue(true)
  const request = vi.fn(async () => { current = document.documentElement; document.dispatchEvent(new Event("fullscreenchange")) })
  const exit = vi.fn(async () => { current = null; document.dispatchEvent(new Event("fullscreenchange")) })
  Object.defineProperty(document.documentElement, "requestFullscreen", { configurable: true, value: request })
  Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exit })
  render(<FullscreenControl />)
  fireEvent.click(screen.getByRole("button", { name: "Enter fullscreen" }))
  await screen.findByRole("button", { name: "Exit fullscreen" })
  expect(request).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole("button", { name: "Exit fullscreen" }))
  await screen.findByRole("button", { name: "Enter fullscreen" })
  expect(exit).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole("button", { name: "Enter fullscreen" }))
  await screen.findByRole("button", { name: "Exit fullscreen" })
  current = null
  fireEvent(document, new Event("fullscreenchange"))
  expect(screen.getByRole("button", { name: "Enter fullscreen" })).toBeTruthy()
})

it("reports a rejected request and disables unavailable fullscreen", async () => {
  vi.spyOn(document, "fullscreenElement", "get").mockReturnValue(null)
  vi.spyOn(document, "fullscreenEnabled", "get").mockReturnValue(true)
  Object.defineProperty(document.documentElement, "requestFullscreen", { configurable: true, value: vi.fn().mockRejectedValue(new Error("denied")) })
  const view = render(<FullscreenControl />)
  fireEvent.click(screen.getByRole("button", { name: "Enter fullscreen" }))
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Fullscreen could not be opened"))
  vi.spyOn(document, "fullscreenEnabled", "get").mockReturnValue(false)
  view.rerender(<FullscreenControl />)
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Enter fullscreen" }).disabled).toBe(true)
})
