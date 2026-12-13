import {
  BIZUM_NET,
  categorize,
  cleanName,
  isFixedCategory,
  sortRules,
  type UserRule,
} from "./categorize"
import { addDays, daysBetween } from "./format"
import { classify, LUMPY_AMOUNT, median, SMALL_PURCHASE, sum, type RecurringCharge } from "./analysis"
import type { Transaction } from "./ids"

/**
 * Weekly review and month (pay cycle) close, judged against one number: the cap on flexible
 * spending. Flexible = everything that is not a fixed cost (rent, utilities, bills,
 * subscriptions, insurance…), internal transfers or savings. Weeks run Monday to Sunday on
 * real bank dates.
 */

// ───────────────────────────── Flexible spending ─────────────────────────────

export type FlexItem = {
  date: string
  category: string
  name: string
  /** Positive = spent; refunds and Bizum received are negative. */
  amount: number
  /** One-off purchase (≥ LUMPY_AMOUNT): counted, but shown apart so it does not hide the pattern. */
  lumpy: boolean
}

/** Flexible movements: purchases, minus refunds and Bizum received; fixed costs excluded. */
export function flexibleItems(transactions: Transaction[], savingsAccounts: string[] = [], rules: UserRule[] = []): FlexItem[] {
  const sorted = sortRules(rules)
  const out: FlexItem[] = []
  for (const tx of transactions) {
    if (savingsAccounts.includes(tx.account)) continue
    const kind = classify(tx)
    let category = tx.category
    if (kind === "refund") category = categorize(tx.text, -tx.amount, sorted)
    else if (kind === "bizum") category = BIZUM_NET
    else if (kind !== "expense") continue
    if (isFixedCategory(category)) continue
    const amount = -tx.amount
    out.push({ date: tx.realDate ?? tx.date, category, name: cleanName(tx.text), amount, lumpy: amount >= LUMPY_AMOUNT })
  }
  return out
}

/** A purchase: money out that is not a Bizum (Bizum sent is spending, but not a shop visit). */
const isPurchase = (item: FlexItem) => item.amount > 0 && item.category !== BIZUM_NET

export type Bucket = {
  total: number
  /** Number of purchases. */
  count: number
  byCategory: Map<string, { amount: number, count: number }>
  items: FlexItem[]
}

export function bucketOf(items: FlexItem[]): Bucket {
  const byCategory = new Map<string, { amount: number, count: number }>()
  let count = 0
  for (const item of items) {
    const entry = byCategory.get(item.category) || { amount: 0, count: 0 }
    entry.amount += item.amount
    if (isPurchase(item)) {
      entry.count += 1
      count += 1
    }
    byCategory.set(item.category, entry)
  }
  return { total: sum(items.map((item) => item.amount)), count, byCategory, items }
}

const within = (items: FlexItem[], from: string, to: string) => items.filter((item) => item.date >= from && item.date <= to)

// ───────────────────────────── Drivers ─────────────────────────────

export type Driver = {
  category: string
  current: number
  /** Average of the comparison periods (an average, so drivers add up to the total gap). */
  baseline: number
  delta: number
  countNow: number
  countBefore: number
  ticketNow: number
  ticketBefore: number
  /** Part of the delta from buying more (or fewer) times, at the usual ticket. */
  frequencyEffect: number
  /** Part of the delta from each purchase costing more (or less). */
  priceEffect: number
}

/**
 * What moved spending against the usual: per category, current vs the average of the baseline
 * periods, split into "more purchases" and "pricier purchases":
 *   delta = (n₁ − n₀)·t₀ + n₁·(t₁ − t₀), with n = purchases and t = average ticket.
 */
export function driverBreakdown(current: Bucket, baselines: Bucket[]): Driver[] {
  const names = new Set([...current.byCategory.keys(), ...baselines.flatMap((b) => [...b.byCategory.keys()])])
  const periods = Math.max(baselines.length, 1)
  const drivers: Driver[] = []
  for (const category of names) {
    const now = current.byCategory.get(category) || { amount: 0, count: 0 }
    const before = {
      amount: sum(baselines.map((b) => b.byCategory.get(category)?.amount || 0)) / periods,
      count: sum(baselines.map((b) => b.byCategory.get(category)?.count || 0)) / periods,
    }
    const delta = now.amount - before.amount
    if (Math.abs(delta) < 0.005) continue
    const ticketNow = now.count ? now.amount / now.count : 0
    const ticketBefore = before.count ? before.amount / before.count : 0
    // Without purchases on one side (or a Bizum-only category) the change is all frequency.
    const decomposable = now.count > 0 && before.count > 0
    const frequencyEffect = decomposable ? (now.count - before.count) * ticketBefore : delta
    drivers.push({
      category,
      current: now.amount,
      baseline: before.amount,
      delta,
      countNow: now.count,
      countBefore: before.count,
      ticketNow,
      ticketBefore,
      frequencyEffect,
      priceEffect: delta - frequencyEffect,
    })
  }
  return drivers.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
}

/** Plain-words reason for a driver: "2 compras más" / "cada compra 8 € más cara". */
export function driverReason(driver: Driver) {
  const parts: string[] = []
  const extra = driver.countNow - driver.countBefore
  if (driver.countBefore > 0 && driver.countNow > 0) {
    const n = Math.round(Math.abs(extra))
    if (n >= 1 && Math.abs(driver.frequencyEffect) >= 1) parts.push(`${n} ${n === 1 ? "compra" : "compras"} ${extra > 0 ? "más" : "menos"}`)
    if (Math.abs(driver.priceEffect) >= 1) {
      const diff = Math.round(Math.abs(driver.ticketNow - driver.ticketBefore))
      if (diff >= 1) parts.push(`cada compra ${diff} € ${driver.ticketNow > driver.ticketBefore ? "más cara" : "más barata"}`)
    }
  } else if (driver.countNow > 0 && driver.countBefore === 0) {
    parts.push("no sueles gastar aquí")
  } else if (driver.countNow === 0 && driver.countBefore > 0) {
    parts.push("esta vez nada")
  }
  return parts.join(" · ")
}

// ───────────────────────────── Weeks ─────────────────────────────

/** Monday of the week of `iso`. */
export function weekStart(iso: string) {
  const day = new Date(`${iso}T12:00:00`).getDay()
  return addDays(iso, -((day + 6) % 7))
}

const dayName = new Intl.DateTimeFormat("es-ES", { weekday: "short" })

export type CycleRange = { label: string, from: string, to: string }

/** Cap per week: the cycle cap spread over the cycle's days. */
export function weeklyAllowance(cap: number | null, cycleDays: number) {
  return cap != null && cap > 0 && cycleDays > 0 ? (cap * 7) / cycleDays : null
}

/** Suggested cap: the median of recent cycles, 10 % lower, rounded to 10 €. */
export function suggestFlexCap(cycleTotals: number[]) {
  const values = cycleTotals.filter((value) => value > 0)
  if (!values.length) return null
  return Math.max(10, Math.round((median(values) * 0.9) / 10) * 10)
}

export type WeekReview = {
  start: string
  end: string
  inProgress: boolean
  /** Days of the week already lived (7 for a past week). */
  daysElapsed: number
  total: number
  allowance: number | null
  /** Average of up to the 8 previous weeks with data. */
  typical: number | null
  weeksCompared: number
  drivers: Driver[]
  byDay: Array<{ date: string, label: string, amount: number, weekend: boolean, future: boolean }>
  biggest: FlexItem[]
  lumpy: FlexItem[]
  small: { count: number, total: number, threshold: number }
  /** Complete weeks in a row under the allowance, ending with this one (or the last complete one). */
  streak: number
}

export function buildWeekReview(input: {
  items: FlexItem[]
  start: string
  today: string
  allowance: number | null
  /** Weeks to compare against. */
  history?: number
}): WeekReview {
  const { items, start, today, allowance } = input
  const end = addDays(start, 6)
  const inProgress = today >= start && today <= end
  const daysElapsed = today < start ? 0 : inProgress ? daysBetween(start, today) + 1 : 7
  const current = bucketOf(within(items, start, end))
  const firstDate = items.reduce((min, item) => (item.date < min ? item.date : min), "9999-12-31")
  const baselines: Bucket[] = []
  for (let n = 1; n <= (input.history ?? 8); n += 1) {
    const from = addDays(start, -7 * n)
    if (addDays(from, 6) < firstDate) break
    baselines.push(bucketOf(within(items, from, addDays(from, 6))))
  }
  const typical = baselines.length ? sum(baselines.map((b) => b.total)) / baselines.length : null

  const byDay = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(start, i)
    return {
      date,
      label: dayName.format(new Date(`${date}T12:00:00`)).replace(".", ""),
      amount: sum(current.items.filter((item) => item.date === date).map((item) => item.amount)),
      weekend: i >= 5,
      future: date > today,
    }
  })

  let streak = 0
  if (allowance != null) {
    let cursor = inProgress ? addDays(start, -7) : start
    while (addDays(cursor, 6) >= firstDate && streak < 104) {
      if (bucketOf(within(items, cursor, addDays(cursor, 6))).total > allowance) break
      streak += 1
      cursor = addDays(cursor, -7)
    }
  }

  const purchases = current.items.filter(isPurchase)
  const small = purchases.filter((item) => item.amount < SMALL_PURCHASE)
  return {
    start,
    end,
    inProgress,
    daysElapsed,
    total: current.total,
    allowance,
    typical,
    weeksCompared: baselines.length,
    drivers: driverBreakdown(current, baselines),
    byDay,
    biggest: [...purchases].sort((a, b) => b.amount - a.amount).slice(0, 3),
    lumpy: current.items.filter((item) => item.lumpy),
    small: { count: small.length, total: sum(small.map((item) => item.amount)), threshold: SMALL_PURCHASE },
    streak,
  }
}

// ───────────────────────────── Commitments ─────────────────────────────

export type CommitmentKind = "category_cap" | "small_purchases" | "cancel" | "custom"

/** Something you decide to change in one cycle, checked automatically when it can be. */
export type Commitment = {
  id: string
  /** Cycle it applies to (YYYY-MM label). */
  period: string
  kind: CommitmentKind
  /** Category (category_cap) or recurring key (cancel). */
  category: string | null
  /** € cap (category_cap) or purchases per week (small_purchases). */
  target: number | null
  text: string
}

export type CommitmentResult = {
  commitment: Commitment
  /** met / missed for a closed cycle; on_track / at_risk while it runs; manual when it cannot be measured. */
  status: "met" | "missed" | "on_track" | "at_risk" | "manual"
  actual: number | null
  note: string
}

const euro0 = (value: number) => `${Math.round(value).toLocaleString("es-ES")} €`

export function evaluateCommitment(
  commitment: Commitment,
  context: { bucket: Bucket, from: string, to: string, today: string, cycleDays: number, recurring: RecurringCharge[] },
): CommitmentResult {
  const { bucket, from, to, today, cycleDays, recurring } = context
  const open = today <= to
  const elapsed = open ? Math.max(1, daysBetween(from, today) + 1) : cycleDays
  const progress = Math.min(1, elapsed / Math.max(cycleDays, 1))
  const verdict = (ok: boolean, projectedOk: boolean): CommitmentResult["status"] => (open ? (projectedOk ? "on_track" : "at_risk") : ok ? "met" : "missed")

  switch (commitment.kind) {
    case "category_cap": {
      const target = commitment.target ?? 0
      const actual = Math.max(0, bucket.byCategory.get(commitment.category || "")?.amount || 0)
      const status = verdict(actual <= target, actual <= target * progress * 1.05 || actual <= target * 0.5)
      return { commitment, status, actual, note: `${euro0(actual)} de ${euro0(target)}` }
    }
    case "small_purchases": {
      const target = commitment.target ?? 0
      const small = bucket.items.filter((item) => isPurchase(item) && item.amount < SMALL_PURCHASE).length
      const weeks = Math.max(elapsed / 7, 1)
      const perWeek = small / weeks
      return { commitment, status: verdict(perWeek <= target, perWeek <= target), actual: perWeek, note: `${String(Math.round(perWeek * 10) / 10).replace(".", ",")} por semana (máx. ${target})` }
    }
    case "cancel": {
      const item = recurring.find((r) => r.key === commitment.category)
      const charged = item ? item.lastDate >= from && item.lastDate <= to : false
      const gone = !item || charged === false
      return { commitment, status: open ? (gone ? "on_track" : "at_risk") : gone ? "met" : "missed", actual: null, note: gone ? "sin cobros en el ciclo" : `cobrado el ${item!.lastDate.split("-").reverse().join("/")}` }
    }
    default:
      return { commitment, status: "manual", actual: null, note: "a tu criterio" }
  }
}

/** Commitments worth proposing after a cycle: what pushed spending up, ant purchases, subscriptions. */
export function suggestCommitments(input: { drivers: Driver[], bucket: Bucket, cycleDays: number, recurring: RecurringCharge[], period: string }): Commitment[] {
  const out: Commitment[] = []
  for (const driver of input.drivers) {
    if (out.length >= 2) break
    if (driver.delta < 10 || driver.category === BIZUM_NET || driver.baseline <= 0) continue
    const target = Math.max(10, Math.round(driver.baseline / 10) * 10)
    out.push({ id: "", period: input.period, kind: "category_cap", category: driver.category, target, text: `${driver.category} ≤ ${target} €` })
  }
  const small = input.bucket.items.filter((item) => isPurchase(item) && item.amount < SMALL_PURCHASE).length
  const perWeek = small / Math.max(input.cycleDays / 7, 1)
  if (perWeek >= 4) {
    const target = Math.max(1, Math.floor(perWeek * 0.6))
    out.push({ id: "", period: input.period, kind: "small_purchases", category: null, target, text: `Máximo ${target} compras de menos de ${SMALL_PURCHASE} € por semana` })
  }
  const subscriptions = input.recurring.filter((item) => item.kind === "subscription").sort((a, b) => b.monthly - a.monthly).slice(0, 2)
  for (const item of subscriptions) {
    out.push({ id: "", period: input.period, kind: "cancel", category: item.key, target: null, text: `Cancelar ${item.name} (${euro0(item.annual)}/año)` })
  }
  return out
}

// ───────────────────────────── Cycle close ─────────────────────────────

export type CycleReview = {
  cycle: CycleRange
  open: boolean
  days: number
  total: number
  cap: number | null
  /** Average of the previous cycles (up to 3). */
  baseline: number | null
  cyclesCompared: number
  drivers: Driver[]
  /** Everything outside the top drivers, so the list adds up to the gap. */
  rest: number
  lumpy: FlexItem[]
  weeks: Array<{ start: string, end: string, total: number, allowance: number | null, partial: boolean }>
  /** Fixed costs that changed: new ones and price rises (not flexible spending). */
  fixedChanges: RecurringCharge[]
  commitments: CommitmentResult[]
  suggestions: Commitment[]
  /** Cap suggested for the next cycle. */
  suggestedCap: number | null
}

export function buildCycleReview(input: {
  items: FlexItem[]
  cycle: CycleRange
  previous: CycleRange[]
  cap: number | null
  today: string
  recurring: RecurringCharge[]
  commitments: Commitment[]
  nextPeriod: string
}): CycleReview {
  const { items, cycle, cap, today, recurring } = input
  const open = today <= cycle.to
  const days = daysBetween(cycle.from, cycle.to) + 1
  const current = bucketOf(within(items, cycle.from, cycle.to))
  const firstDate = items.reduce((min, item) => (item.date < min ? item.date : min), "9999-12-31")
  const previous = input.previous.filter((p) => p.to >= firstDate).slice(-3)
  const baselines = previous.map((p) => bucketOf(within(items, p.from, p.to)))
  const baseline = baselines.length ? sum(baselines.map((b) => b.total)) / baselines.length : null
  const allDrivers = driverBreakdown(current, baselines)
  const drivers = allDrivers.slice(0, 5)
  const rest = sum(allDrivers.slice(5).map((d) => d.delta))

  const allowance = weeklyAllowance(cap, days)
  const weeks: CycleReview["weeks"] = []
  for (let start = weekStart(cycle.from); start <= cycle.to; start = addDays(start, 7)) {
    const from = start < cycle.from ? cycle.from : start
    const end = addDays(start, 6)
    const to = end > cycle.to ? cycle.to : end
    const length = daysBetween(from, to) + 1
    weeks.push({ start: from, end: to, total: bucketOf(within(items, from, to)).total, allowance: allowance != null ? (allowance * length) / 7 : null, partial: length < 7 })
  }

  const context = { bucket: current, from: cycle.from, to: cycle.to, today, cycleDays: days, recurring }
  const fixedChanges = recurring.filter((item) => item.status === "increase" || (item.status === "new" && item.lastDate >= addDays(cycle.from, -31)))
  return {
    cycle,
    open,
    days,
    total: current.total,
    cap,
    baseline,
    cyclesCompared: baselines.length,
    drivers,
    rest,
    lumpy: current.items.filter((item) => item.lumpy),
    weeks,
    fixedChanges,
    commitments: input.commitments.filter((c) => c.period === cycle.label).map((c) => evaluateCommitment(c, context)),
    suggestions: suggestCommitments({ drivers: allDrivers, bucket: current, cycleDays: days, recurring, period: input.nextPeriod }),
    suggestedCap: suggestFlexCap([...baselines.map((b) => b.total), ...(open ? [] : [current.total])].slice(-3)),
  }
}

/** Compact, anonymous summary of a review for Claude: totals and categories, no movements. */
export function reviewBrief(review: CycleReview | WeekReview, kind: "week" | "cycle") {
  const round = (value: number | null) => (value == null ? null : Math.round(value))
  const drivers = review.drivers.slice(0, 5).map((d) => ({
    categoria: d.category,
    ahora: round(d.current),
    habitual: round(d.baseline),
    compras: [Math.round(d.countNow * 10) / 10, Math.round(d.countBefore * 10) / 10],
    ticketMedio: [round(d.ticketNow), round(d.ticketBefore)],
  }))
  if (kind === "week") {
    const week = review as WeekReview
    return {
      tipo: "semana",
      desde: week.start,
      hasta: week.end,
      enCurso: week.inProgress,
      gastoFlexible: round(week.total),
      asignacionSemanal: round(week.allowance),
      semanaMedia: round(week.typical),
      porDia: week.byDay.map((d) => [d.label, round(d.amount)]),
      motivos: drivers,
      puntuales: week.lumpy.map((item) => [item.name, round(item.amount)]),
      hormiga: week.small,
    }
  }
  const cycle = review as CycleReview
  return {
    tipo: "mes",
    mes: cycle.cycle.label,
    enCurso: cycle.open,
    gastoFlexible: round(cycle.total),
    tope: round(cycle.cap),
    mediaCiclosAnteriores: round(cycle.baseline),
    motivos: drivers,
    puntuales: cycle.lumpy.map((item) => [item.name, round(item.amount)]),
    semanas: cycle.weeks.map((w) => [w.start, round(w.total), round(w.allowance)]),
    fijosQueCambian: cycle.fixedChanges.map((item) => [item.name, Math.round(item.amount * 100) / 100, item.status]),
    compromisos: cycle.commitments.map((c) => [c.commitment.text, c.status, c.note]),
  }
}
