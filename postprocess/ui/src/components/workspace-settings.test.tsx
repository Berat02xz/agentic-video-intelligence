import { useState } from "react"
import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { WorkspaceSettings, type StatusPreview } from "@/components/workspace-settings"

describe("admin tools", () => {
  it("shows flex pricing and the status preview select with progress", () => {
    if (!window.matchMedia) {
      Object.defineProperty(window, "matchMedia", {
        writable: true,
        value: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
      })
    }
    const onTier = vi.fn()
    const onProgress = vi.fn()
    function Harness() {
      const [status, setStatus] = useState<StatusPreview>("live")
      const [progress, setProgress] = useState(.5)
      return (
        <WorkspaceSettings
          tier="standard"
          onTier={onTier}
          status={status}
          onStatus={setStatus}
          progress={progress}
          onProgress={value => { setProgress(value); onProgress(value) }}
        />
      )
    }
    render(<Harness />)
    expect(screen.getByRole("region", { name: "Admin tools" }).textContent).toContain("50% off")
    fireEvent.click(screen.getByRole("switch", { name: /Flex/i }))
    expect(onTier).toHaveBeenCalledWith("flex")
    fireEvent.change(screen.getByLabelText("Status preview"), { target: { value: "transcription" } })
    fireEvent.change(screen.getByLabelText("Preview progress"), { target: { value: "80" } })
    expect(onProgress).toHaveBeenCalledWith(.8)
  })
})