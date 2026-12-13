import { describe, expect, it } from "vitest"
import {
  BIZUM_NET,
  buildCycleReview,
  buildWeekReview,
  bucketOf,
  categorize,
  detectRecurring,
  driverBreakdown,
  evaluateCommitment,
  expandManualRecurring,
  flexibleItems,
  manualChargeDates,
  replaceAccountTransactions,
  suggestFlexCap,
  weekStart,
  weeklyAllowance,
  type Commitment,
  type FlexItem,
  type ManualRecurring,
  type Transaction,
} from "./money"

function tx(date: string, amount: number, text: string, extra: Partial<Transaction> = {}): Transaction {
  return { date, amount, text, category: categorize(text, amount), account: "Cuenta", ...extra }
}

const flex = (date: string, amount: number, category: string, name = category): FlexItem => ({ date, amount, category, name, lumpy: amount >= 100 })

describe("flexible spending", () => {
  it("leaves out fixed costs, internal transfers and savings, and subtracts refunds", () => {
    const items = flexibleItems(
      [
        tx("2026-11-03", -40, "Compra MERCADONA"),
        tx("2026-11-04", -700, "ALQUILER PISO", { category: "Vivienda" }),
        tx("2026-11-05", -13, "NETFLIX", { category: "Suscripciones" }),
        tx("2026-11-06", -300, "Traspaso interno"),
        tx("2026-11-07", -200, "Aportación", { category: "Ahorro" }),
        tx("2026-11-08", 1500, "NÓMINA EMPRESA"),
        tx("2026-11-09", -100, "AMAZON MARKETPLACE"),
        tx("2026-11-10", 30, "Devolución AMAZON MARKETPLACE"),
        tx("2026-11-11", 50, "Ingreso en hucha", { account: "Ahorro" }),
      ],
      ["Ahorro"],
    )
    expect(items.map((item) => item.amount)).toEqual([40, 100, -30])
    expect(items[2]!.category).toBe(items[1]!.category)
    expect(items[1]!.lumpy).toBe(true)
  })

  it("counts Bizum sent as spending and Bizum received against it", () => {
    const items = flexibleItems([tx("2026-11-03", -20, "BIZUM A ANA"), tx("2026-11-04", 8, "BIZUM DE ANA")])
    expect(items.every((item) => item.category === BIZUM_NET)).toBe(true)
    expect(bucketOf(items).total).toBe(12)
    // A Bizum is not a shop visit.
    expect(bucketOf(items).count).toBe(0)
  })

  it("uses bank dates when the analysis moved them to the pay cycle", () => {
    const [item] = flexibleItems([tx("2026-12-01", -10, "Compra MERCADONA", { realDate: "2026-11-30" })])
    expect(item!.date).toBe("2026-11-30")
  })
})

describe("drivers", () => {
  const baselines = [
    bucketOf([flex("2026-11-02", 20, "Restauración"), flex("2026-11-03", 20, "Restauración"), flex("2026-11-03", 50, "Supermercado")]),
    bucketOf([flex("2026-11-09", 20, "Restauración"), flex("2026-11-10", 20, "Restauración"), flex("2026-11-10", 70, "Supermercado")]),
  ]
  const current = bucketOf([
    flex("2026-11-16", 30, "Restauración"),
    flex("2026-11-17", 30, "Restauración"),
    flex("2026-11-18", 30, "Restauración"),
    flex("2026-11-18", 45, "Ocio"),
  ])
  const drivers = driverBreakdown(current, baselines)

  it("add up to the gap against the average period", () => {
    const average = (baselines[0]!.total + baselines[1]!.total) / 2
    expect(drivers.reduce((total, d) => total + d.delta, 0)).toBeCloseTo(current.total - average)
  })

  it("split each change into more purchases and pricier purchases", () => {
    const food = drivers.find((d) => d.category === "Restauración")!
    // 2 → 3 dinners at 20 €, then 10 € more each: +20 from frequency, +30 from price.
    expect(food.frequencyEffect).toBeCloseTo(20)
    expect(food.priceEffect).toBeCloseTo(30)
    expect(food.frequencyEffect + food.priceEffect).toBeCloseTo(food.delta)
    const fun = drivers.find((d) => d.category === "Ocio")!
    expect(fun.frequencyEffect).toBeCloseTo(45)
    expect(fun.priceEffect).toBe(0)
  })

  it("are sorted by the size of the change", () => {
    expect(drivers[0]!.category).toBe("Supermercado")
  })
})

describe("weeks", () => {
  it("start on Monday", () => {
    expect(weekStart("2026-12-13")).toBe("2026-12-07") // Sunday
    expect(weekStart("2026-12-07")).toBe("2026-12-07") // Monday
    expect(weekStart("2026-01-01")).toBe("2025-12-29") // across the year
  })

  it("spread the cycle cap per week", () => {
    expect(weeklyAllowance(300, 30)).toBeCloseTo(70)
    expect(weeklyAllowance(null, 30)).toBeNull()
  })

  it("review a week against the allowance and the usual week, with a streak", () => {
    const items = [
      flex("2026-11-17", 50, "Restauración"),
      flex("2026-11-24", 60, "Restauración"),
      flex("2026-12-01", 40, "Restauración"),
      flex("2026-12-08", 30, "Restauración"),
      flex("2026-12-12", 25, "Ocio"),
      flex("2026-12-13", 3, "Supermercado"),
    ]
    const week = buildWeekReview({ items, start: "2026-12-07", today: "2026-12-13", allowance: 70 })
    expect(week.inProgress).toBe(true)
    expect(week.daysElapsed).toBe(7)
    expect(week.total).toBe(58)
    expect(week.typical).toBeCloseTo(50)
    expect(week.weeksCompared).toBe(3)
    expect(week.byDay.filter((d) => d.weekend).reduce((t, d) => t + d.amount, 0)).toBe(28)
    expect(week.small.count).toBe(1)
    // Previous complete weeks: 40 and 60 under 70, 50 under 70 → 3 in a row.
    expect(week.streak).toBe(3)
  })
})

describe("cap suggestion", () => {
  it("is the recent median, 10 % lower, rounded to 10 €", () => {
    expect(suggestFlexCap([500, 620, 560])).toBe(500)
    expect(suggestFlexCap([])).toBeNull()
  })
})

describe("commitments", () => {
  const base: Omit<Commitment, "kind" | "category" | "target" | "text"> = { id: "c1", period: "2026-12" }
  const bucket = bucketOf([
    flex("2026-12-02", 60, "Restauración"),
    flex("2026-12-09", 50, "Restauración"),
    flex("2026-12-03", 2, "Supermercado"),
    flex("2026-12-04", 3, "Supermercado"),
  ])
  const context = { bucket, from: "2026-12-01", to: "2026-12-28", cycleDays: 28, recurring: [] }

  it("checks a category cap once the cycle is closed", () => {
    const cap: Commitment = { ...base, kind: "category_cap", category: "Restauración", target: 100, text: "" }
    expect(evaluateCommitment(cap, { ...context, today: "2027-01-05" }).status).toBe("missed")
    expect(evaluateCommitment({ ...cap, target: 120 }, { ...context, today: "2027-01-05" }).status).toBe("met")
  })

  it("warns while the cycle runs if the pace will not make it", () => {
    const cap: Commitment = { ...base, kind: "category_cap", category: "Restauración", target: 150, text: "" }
    // 110 € spent after 10 of 28 days, for a 150 € cap.
    expect(evaluateCommitment(cap, { ...context, today: "2026-12-10" }).status).toBe("at_risk")
    expect(evaluateCommitment({ ...cap, target: 400 }, { ...context, today: "2026-12-10" }).status).toBe("on_track")
  })

  it("counts ant purchases per week", () => {
    const small: Commitment = { ...base, kind: "small_purchases", category: null, target: 1, text: "" }
    const result = evaluateCommitment(small, { ...context, today: "2027-01-05" })
    expect(result.actual).toBeCloseTo(0.5)
    expect(result.status).toBe("met")
  })
})

describe("cycle close", () => {
  it("compares with previous cycles, splits weeks and proposes commitments", () => {
    const items = [
      flex("2026-10-05", 100, "Restauración"),
      flex("2026-10-06", 300, "Supermercado"),
      flex("2026-11-05", 120, "Restauración"),
      flex("2026-11-06", 280, "Supermercado"),
      flex("2026-12-02", 90, "Restauración"),
      flex("2026-12-09", 90, "Restauración"),
      flex("2026-12-16", 90, "Restauración"),
      flex("2026-12-17", 290, "Supermercado"),
    ]
    const review = buildCycleReview({
      items,
      cycle: { label: "2026-12", from: "2026-12-01", to: "2026-12-31" },
      previous: [
        { label: "2026-10", from: "2026-10-01", to: "2026-10-31" },
        { label: "2026-11", from: "2026-11-01", to: "2026-11-30" },
      ],
      cap: 400,
      today: "2027-01-02",
      recurring: [],
      commitments: [],
      nextPeriod: "2027-01",
    })
    expect(review.open).toBe(false)
    expect(review.total).toBe(560)
    expect(review.baseline).toBe(400)
    expect(review.drivers[0]!.category).toBe("Restauración")
    expect(review.drivers.reduce((t, d) => t + d.delta, 0) + review.rest).toBeCloseTo(review.total - review.baseline!)
    expect(review.weeks.reduce((t, w) => t + w.total, 0)).toBeCloseTo(560)
    expect(review.weeks[0]!.start).toBe("2026-12-01")
    expect(review.weeks.at(-1)!.end).toBe("2026-12-31")
    expect(review.suggestions[0]).toMatchObject({ kind: "category_cap", category: "Restauración", target: 110, period: "2027-01" })
  })
})

describe("subscriptions added by hand", () => {
  const claude: ManualRecurring = {
    id: "claude",
    name: "Claude Pro",
    amount: 18,
    cadence: "monthly",
    day: 5,
    kind: "subscription",
    category: "Suscripciones",
    bankMatch: null,
    startsOn: "2026-10-05",
    endsOn: null,
  }

  it("generate one charge per month when paid outside BBVA", () => {
    expect(manualChargeDates(claude, "2026-12-13")).toEqual(["2026-10-05", "2026-11-05", "2026-12-05"])
    const charges = expandManualRecurring([claude], "2026-12-13")
    expect(charges).toHaveLength(3)
    expect(charges[0]).toMatchObject({ amount: -18, account: "Manual", categoryLocked: true, manual: true })
  })

  it("use the last day of shorter months and stop when cancelled", () => {
    expect(manualChargeDates({ ...claude, day: 31, startsOn: "2026-01-31" }, "2026-03-31")).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"])
    expect(manualChargeDates({ ...claude, endsOn: "2026-11-20" }, "2026-12-13")).toEqual(["2026-10-05", "2026-11-05"])
  })

  it("show up from the first charge, and its generated charges are not detected twice", () => {
    const transactions = [...expandManualRecurring([{ ...claude, startsOn: "2026-12-05" }], "2026-12-13"), tx("2026-12-01", -30, "Compra MERCADONA")]
    const recurring = detectRecurring(transactions, "2026-12-13", [{ ...claude, startsOn: "2026-12-05" }])
    expect(recurring).toHaveLength(1)
    expect(recurring[0]).toMatchObject({ manualId: "claude", status: "new", count: 1, amount: 18, nextDate: "2027-01-05", kind: "subscription" })
  })

  it("link to bank movements by text and flag a different price", () => {
    const linked = { ...claude, bankMatch: "claude.ai", startsOn: "2026-11-05" }
    const transactions = [
      tx("2026-11-05", -18, "CLAUDE.AI SUBSCRIPTION · Pago con tarjeta"),
      tx("2026-12-05", -21.78, "CLAUDE.AI SUBSCRIPTION · Pago con tarjeta"),
    ]
    expect(expandManualRecurring([linked], "2026-12-13")).toHaveLength(0)
    const recurring = detectRecurring(transactions, "2026-12-13", [linked])
    expect(recurring).toHaveLength(1)
    expect(recurring[0]).toMatchObject({ manualId: "claude", count: 2, amount: 21.78, expectedAmount: 18, status: "increase" })
  })

  it("disappear from the fixed costs once cancelled", () => {
    expect(detectRecurring([], "2026-12-13", [{ ...claude, endsOn: "2026-12-01" }])).toHaveLength(0)
  })

  it("are never removed by a bank import of another account", () => {
    const manual = { ...tx("2026-12-01", -12, "Cena", { account: "Manual" }), id: "man_1", manual: true }
    const merged = replaceAccountTransactions([manual, tx("2026-12-02", -5, "Compra MERCADONA")], [tx("2026-12-02", -5, "Compra MERCADONA")])
    expect(merged.some((item) => item.id === "man_1")).toBe(true)
  })
})
