import { describe, expect, it } from "vitest"
import { formatTime } from "./video"

describe("video time formatting", () => {
  it("rolls minutes into hours without displaying 60 seconds", () => {
    expect(formatTime(3599)).toBe("59:59")
    expect(formatTime(3599.5)).toBe("01:00:00")
    expect(formatTime(3600)).toBe("01:00:00")
    expect(formatTime(7323)).toBe("02:02:03")
    expect(formatTime(360000)).toBe("100:00:00")
  })
  it("uses matching hour fields for both sides of a long playback range", () => {
    expect(formatTime(65, false, true)).toBe("00:01:05")
    expect(formatTime(0, false, true)).toBe("00:00:00")
    expect(formatTime(7323, false, true)).toBe("02:02:03")
  })
  it("preserves precise frame times and handles unavailable values", () => {
    expect(formatTime(3661.25, true)).toBe("01:01:01.25")
    expect(formatTime(59.999, true)).toBe("01:00.00")
    expect(formatTime(NaN)).toBe("00:00")
    expect(formatTime(-1)).toBe("00:00")
    expect(formatTime(Infinity, false, true)).toBe("00:00:00")
  })
})
