import { describe, expect, it } from "vitest"
import { countCall, overLimitFor, usageCost } from "./aiUsage.js"
import { LIMITS } from "../api/review/ai.js"

const labels = { plural: "lecturas", feature: "lecturas de la revisión" }

describe("review reading spending guard", () => {
  it("allows calls under every cap and counts them per day", () => {
    const usage = { scans: 0, input: 0, output: 0, days: {} }
    expect(overLimitFor(usage, "13", LIMITS, labels)).toBeNull()
    countCall(usage, "13")
    expect(usage).toMatchObject({ scans: 1, days: { 13: 1 } })
  })

  it("blocks by day, by month and by money", () => {
    expect(overLimitFor({ scans: 1, input: 0, output: 0, days: { 13: LIMITS.perDay } }, "13", LIMITS, labels)).toMatch(/al día/)
    expect(overLimitFor({ scans: LIMITS.perMonth, input: 0, output: 0, days: {} }, "13", LIMITS, labels)).toMatch(/este mes/)
    expect(overLimitFor({ scans: 1, input: 0, output: 1_000_000, days: {} }, "13", LIMITS, labels)).toMatch(/tope de gasto/)
  })

  it("the worst allowed month costs cents", () => {
    // Every allowed reading with a full summary (~3,000 tokens) and the longest answer.
    expect(usageCost({ input: LIMITS.perMonth * 3000, output: LIMITS.perMonth * 1500 })).toBeLessThan(0.05)
  })
})
