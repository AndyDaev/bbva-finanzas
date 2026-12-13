import { computed, ref } from "vue"
import {
  accountsFromTransactions,
  buildCycleCalendar,
  daysInMonth,
  detectSavingsAccounts,
  analyze,
  chatgptBrief,
  cleanName,
  formatDay,
  guessAccountName,
  addMonths,
  buildMonthlyCsv,
  buildMovementsCsv,
  buildShopping,
  buildProductsCsv,
  chatGptPrompt,
  isoDate,
  normalizeTransactions,
  privacyMode,
  replaceAccountTransactions,
  ruleMatches,
  sortRules,
  suggestPattern,
  addDays,
  buildCycleReview,
  buildWeekReview,
  daysBetween,
  detectPaydays,
  estimateNextPayday,
  expandManualRecurring,
  flexibleItems,
  reviewBrief,
  weekStart,
  weeklyAllowance,
  type BankBalance,
  type Budget,
  type Commitment,
  type CycleRange,
  type ManualRecurring,
  type Transaction,
  type UserRule,
} from "./money"
import { parseBankFile } from "./importFile"
import {
  bankConnect,
  bankDisconnect,
  bankRenameAccount,
  bankStatus,
  bankSync,
  type BankSession,
  checkSession,
  clearApiCaches,
  clearLocalData,
  deleteRule,
  deleteTicket,
  fetchData,
  importTransactions,
  loadCache,
  login,
  logout,
  migrateLocalIfNeeded,
  patchTransactionCategory,
  saveBudgets,
  saveCache,
  saveRule,
  saveTicket,
  addManualTransaction,
  askReviewReading,
  deleteManualRecurring,
  deleteManualTransaction,
  saveManualRecurring,
  saveReviewGoals,
  type ReviewReading,
  type StoreData,
  type StoredTicket,
} from "./store"
import { matchTransactions, parseTicketText, scanTicketImage, type TicketDraft } from "./tickets"

export type Tab = "revision" | "resumen" | "evolucion" | "comercios" | "tickets" | "movimientos" | "reglas"
export type Period = "1m" | "3m" | "6m" | "1y" | "custom" | "month"

export const BUDGET_CATEGORIES = [
  "Supermercado",
  "Restauración",
  "Comida a domicilio",
  "Compras",
  "Ropa",
  "Tecnología",
  "Ocio",
  "Transporte",
  "Suscripciones",
]

export type RuleSuggestion = {
  pattern: string
  category: string
  direction: "in" | "out"
  count: number
  sample: string
}

const PERIOD_MONTHS: Record<Exclude<Period, "custom" | "month">, number> = { "1m": 1, "3m": 3, "6m": 6, "1y": 12 }

/**
 * First day of the range covering the last N months, the current one included. Months are
 * counted from `anchorMonth` (YYYY-MM): the current pay cycle when cycles apply, so a
 * payroll at the end of a month never mixes two cycles into "Este mes".
 */
export function periodStart(period: Exclude<Period, "custom" | "month">, anchorMonth = isoDate(new Date()).slice(0, 7)) {
  return addMonths(`${anchorMonth}-01`, -(PERIOD_MONTHS[period] - 1))
}

// ───── Module-level singleton state (one app, one store) ─────

const authed = ref(false)
const authChecked = ref(false)
const tab = ref<Tab>("resumen")
const transactions = ref<Transaction[]>([])
const tickets = ref<StoredTicket[]>([])
const budgets = ref<Budget[]>([])
const rules = ref<UserRule[]>([])
const budgetDraft = ref<Record<string, string>>({})
const updatedAt = ref<string | null>(null)
const bankBalances = ref<Record<string, BankBalance>>({})
const manualRecurring = ref<ManualRecurring[]>([])
const flexCap = ref<number | null>(null)
const commitments = ref<Commitment[]>([])
const reviewedCycles = ref<string[]>([])
/** Review tab: which view, and the week (Monday) / cycle (YYYY-MM) picked; null = the default one. */
const reviewMode = ref<"week" | "cycle">("week")
const reviewWeekStart = ref<string | null>(null)
const reviewCycleLabel = ref<string | null>(null)
/** Claude's readings by review key ("week:2026-12-07", "cycle:2026-11"), this session. */
const readings = ref<Record<string, ReviewReading>>({})
const readingBusy = ref(false)
const notice = ref("")
const busy = ref(false)
const offline = ref(false)
const account = ref("all")
const category = ref("all")
const query = ref("")
// Opens on the pay cycle in progress: what matters day to day.
const period = ref<Period>("1m")
/** Month picked in the month selector (YYYY-MM, a pay cycle when cycles apply). */
const selectedMonth = ref<string | null>(null)
const from = ref(periodStart("1m"))
const to = ref(isoDate(new Date()))
const draft = ref<TicketDraft | null>(null)
const selectedTxId = ref("none")
const scanBusy = ref(false)
const suggestion = ref<RuleSuggestion | null>(null)
const bank = ref<{ configured: boolean, sessions: BankSession[], loaded: boolean }>({ configured: false, sessions: [], loaded: false })
const bankBusy = ref(false)
let noticeTimer: ReturnType<typeof setTimeout> | null = null
/** Ticks every minute so "hace X min" labels stay fresh. */
const now = ref(Date.now())
if (typeof window !== "undefined") setInterval(() => { now.value = Date.now() }, 60_000)

// ───── Privacy mode (hide amounts), remembered per device ─────

const PRIVACY_KEY = "finanzas:privacy"
function setPrivacy(on: boolean) {
  privacyMode.value = on
  try {
    localStorage.setItem(PRIVACY_KEY, on ? "1" : "0")
  } catch {
    // storage blocked: the mode just is not remembered
  }
  if (typeof document !== "undefined") document.documentElement.classList.toggle("privacy", on)
}
function togglePrivacy() {
  setPrivacy(!privacyMode.value)
}
try {
  if (typeof localStorage !== "undefined" && localStorage.getItem(PRIVACY_KEY) === "1") setPrivacy(true)
} catch {
  // ignore
}

// ───── Derived data ─────

const sortedRules = computed(() => sortRules(rules.value))
/** Today, refreshed every minute (the app can stay open across midnight). */
const todayIso = computed(() => isoDate(new Date(now.value)))
/** Bank movements plus the charges of subscriptions added by hand and paid outside BBVA. */
const allTransactions = computed(() => [...transactions.value, ...expandManualRecurring(manualRecurring.value, todayIso.value)])
const normalized = computed(() => normalizeTransactions(allTransactions.value, rules.value))
const accountTx = computed(() =>
  account.value === "all" ? normalized.value : normalized.value.filter((tx) => tx.account === account.value),
)
/** Savings pots are detected over every account, so an account filter never changes them. */
const savingsAccounts = computed(() => detectSavingsAccounts(normalized.value))
const analysis = computed(() =>
  analyze({
    transactions: accountTx.value,
    tickets: tickets.value,
    budgets: budgets.value,
    rules: rules.value,
    savingsAccounts: savingsAccounts.value,
    bankBalances: bankBalances.value,
    manualRecurring: manualRecurring.value,
    from: from.value,
    to: to.value,
  }),
)
const view = computed(() => analysis.value.view)
// The movements list covers the same real dates as the figures (a pay cycle, not 1st–31st).
const periodTx = computed(() => {
  const { from: start, to: end } = analysis.value.cycle
  return accountTx.value.filter((tx) => tx.date >= start && tx.date <= end)
})
const filtered = computed(() => {
  const needle = query.value.trim().toLocaleLowerCase("es")
  return periodTx.value.filter((tx) => {
    if (category.value !== "all" && tx.category !== category.value) return false
    if (needle && !`${tx.text} ${tx.category}`.toLocaleLowerCase("es").includes(needle)) return false
    return true
  })
})
const accounts = computed(() => accountsFromTransactions(transactions.value))
const categories = computed(() => [...new Set(normalized.value.map((tx) => tx.category))].sort())
const hasData = computed(() => transactions.value.length > 0 || tickets.value.length > 0)
/** Product analysis over every receipt read with AI (the Purchases tab is not tied to a period). */
const shoppingAll = computed(() => buildShopping(tickets.value, "0000-01-01", "9999-12-31"))
/** Receipt linked to each bank movement, to open it from the movements list. */
const ticketByTx = computed(() => new Map(tickets.value.filter((ticket) => ticket.transactionId).map((ticket) => [ticket.transactionId!, ticket])))
const ticketMatches = computed(() => (draft.value ? matchTransactions(draft.value, transactions.value) : []))
const ruleCounts = computed(() => {
  const counts = new Map<string, number>()
  for (const rule of rules.value) {
    counts.set(rule.id, transactions.value.filter((tx) => !tx.categoryLocked && ruleMatches(rule, tx.text, tx.amount)).length)
  }
  return counts
})
/**
 * Stable category → color map: the 6 biggest spending categories across the whole
 * history get the categorical slots; everything else is "Resto" gray. Filters never repaint.
 */
const SERIES_SLOTS = 6
const categoryColors = computed(() => {
  const totals = new Map<string, number>()
  for (const tx of normalized.value) {
    if (tx.amount < 0 && !["Ahorro", "Traspaso interno"].includes(tx.category)) {
      totals.set(tx.category, (totals.get(tx.category) || 0) - tx.amount)
    }
  }
  const top = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, SERIES_SLOTS).map(([name]) => name)
  const map = new Map(top.map((name, index) => [name, `var(--series-${index + 1})`]))
  return { top, color: (name: string) => map.get(name) || "var(--series-other)" }
})
/** "hace 12 min" since the last bank sync (null without a bank connection). */
const lastSyncLabel = computed(() => {
  const last = bank.value.sessions.map((s) => s.lastSyncAt).filter(Boolean).sort().pop()
  if (!last) return null
  const minutes = Math.max(0, Math.round((now.value - Date.parse(last)) / 60_000))
  if (minutes < 1) return "ahora mismo"
  if (minutes < 60) return `hace ${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `hace ${hours} h`
  const days = Math.round(hours / 24)
  return `hace ${days} ${days === 1 ? "día" : "días"}`
})
const updatedLabel = computed(() => {
  if (!updatedAt.value) return null
  const date = new Date(updatedAt.value)
  if (Number.isNaN(date.valueOf())) return null
  const time = date.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })
  return isoDate(date) === isoDate(new Date()) ? `Actualizado hoy ${time}` : `Actualizado ${formatDay(isoDate(date))} ${time}`
})

// ───── Helpers ─────

function flash(message: string) {
  notice.value = message
  if (noticeTimer) clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => {
    notice.value = ""
  }, 4200)
}

function snapshot(): StoreData {
  return {
    transactions: transactions.value,
    tickets: tickets.value,
    budgets: budgets.value,
    rules: rules.value,
    updatedAt: updatedAt.value,
    bankBalances: bankBalances.value,
    manualRecurring: manualRecurring.value,
    flexCap: flexCap.value,
    commitments: commitments.value,
    reviewedCycles: reviewedCycles.value,
  }
}

function persist(stamp: string | null = new Date().toISOString()) {
  if (stamp) updatedAt.value = stamp
  saveCache(snapshot())
}

function syncBudgetDraft() {
  const draftMap: Record<string, string> = {}
  for (const name of BUDGET_CATEGORIES) {
    const found = budgets.value.find((item) => item.category === name)
    draftMap[name] = found ? String(found.monthlyLimit) : ""
  }
  for (const item of budgets.value) if (!(item.category in draftMap)) draftMap[item.category] = String(item.monthlyLimit)
  budgetDraft.value = draftMap
}

function applyData(data: StoreData) {
  transactions.value = data.transactions
  tickets.value = data.tickets
  budgets.value = data.budgets
  rules.value = data.rules
  updatedAt.value = data.updatedAt || null
  bankBalances.value = data.bankBalances || {}
  manualRecurring.value = data.manualRecurring || []
  flexCap.value = data.flexCap ?? null
  commitments.value = data.commitments || []
  reviewedCycles.value = data.reviewedCycles || []
  syncBudgetDraft()
  saveCache(data)
  // Presets depend on the pay cycle we are in, which is only known once data is loaded.
  if (period.value !== "custom" && period.value !== "month") applyPeriod(period.value)
}

function isUnauthorized(error: unknown) {
  return error instanceof Error && error.message === "UNAUTHORIZED"
}

function handleUnauthorized() {
  authed.value = false
  flash("Sesión caducada. Vuelve a entrar.")
}

/** Runs a cloud write; on network failure applies `offlineApply` locally instead. */
async function cloudOrLocal<T>(remote: () => Promise<T>, onRemote: (result: T) => void, offlineApply: () => void, offlineMessage: string) {
  try {
    onRemote(await remote())
    offline.value = false
    return true
  } catch (error) {
    if (isUnauthorized(error)) {
      handleUnauthorized()
      return false
    }
    offlineApply()
    persist()
    offline.value = true
    flash(offlineMessage)
    return false
  }
}

// ───── Actions ─────

function applyPeriod(next: Period) {
  period.value = next
  selectedMonth.value = null
  if (next === "custom" || next === "month") return
  from.value = periodStart(next, currentMonth.value)
  to.value = isoDate(new Date())
}

// ───── Month selector ─────

const cycleCalendar = computed(() => buildCycleCalendar(normalized.value))
/** Month (or pay cycle) we are in today. */
const currentMonth = computed(() => cycleCalendar.value.toSynthetic(isoDate(new Date())).slice(0, 7))
/** Months with movements, newest first (labels are pay cycles when cycles apply). */
const availableMonths = computed(() => {
  const calendar = cycleCalendar.value
  const months = new Set(normalized.value.map((tx) => calendar.toSynthetic(tx.date).slice(0, 7)))
  months.add(currentMonth.value)
  return [...months].filter((month) => month <= currentMonth.value).sort().reverse()
})

/** Shows one month: from its first day to its last (or today for the current one). */
function applyMonth(month: string) {
  period.value = "month"
  selectedMonth.value = month
  from.value = `${month}-01`
  if (month >= currentMonth.value) {
    to.value = isoDate(new Date())
  } else {
    const [y, m] = month.split("-").map(Number)
    to.value = `${month}-${String(daysInMonth(y!, m! - 1)).padStart(2, "0")}`
  }
}

/** Steps to the previous (-1) or next (+1) month that has movements. */
function stepMonth(direction: -1 | 1) {
  const months = availableMonths.value
  const current = selectedMonth.value ?? currentMonth.value
  const index = months.indexOf(current)
  const next = index < 0 ? months[0] : months[index - direction]
  if (next) applyMonth(next)
}

// ───── Weekly review and month close ─────

/** Flexible spending over every account (the review is never filtered by account). */
const flexItems = computed(() => flexibleItems(normalized.value, savingsAccounts.value, rules.value))

/** Every cycle (or calendar month) with real dates, oldest first; the last one is open. */
const cycleRanges = computed<CycleRange[]>(() => {
  const today = todayIso.value
  const first = normalized.value.reduce((min, tx) => (tx.date < min ? tx.date : min), today)
  const calendar = cycleCalendar.value
  const ranges = calendar.periods(`${calendar.toSynthetic(first).slice(0, 7)}-01`, calendar.toSynthetic(today)).map((range) => ({ ...range }))
  const last = ranges[ranges.length - 1]
  if (last) {
    // The open cycle runs until the day before the next payday (or to the month end).
    const [y, m] = last.label.split("-").map(Number)
    // A missing payroll (or data not synced for a while) must not stretch it past a month.
    const monthLater = addDays(addMonths(last.from, 1), -1)
    const estimated = calendar.active
      ? addDays(estimateNextPayday(detectPaydays(normalized.value), today).date, -1)
      : `${last.label}-${String(daysInMonth(y!, m! - 1)).padStart(2, "0")}`
    const end = estimated > monthLater ? monthLater : estimated
    last.to = end > today ? end : today
  }
  return ranges
})
const openCycle = computed(() => cycleRanges.value[cycleRanges.value.length - 1] ?? null)
const cycleDays = (range: CycleRange) => daysBetween(range.from, range.to) + 1
const allowance = computed(() => (openCycle.value ? weeklyAllowance(flexCap.value, cycleDays(openCycle.value)) : null))

const weekReview = computed(() => {
  const today = todayIso.value
  const start = reviewWeekStart.value ?? weekStart(today)
  return buildWeekReview({ items: flexItems.value, start, today, allowance: allowance.value })
})

/** What is left of the cap in the open cycle, per day. */
const capLeft = computed(() => {
  const cycle = openCycle.value
  if (!cycle || flexCap.value == null) return null
  const today = todayIso.value
  const spent = flexItems.value.filter((item) => item.date >= cycle.from && item.date <= today).reduce((total, item) => total + item.amount, 0)
  const days = Math.max(1, daysBetween(today, cycle.to) + 1)
  const remaining = flexCap.value - spent
  return { spent, remaining, days, perDay: Math.max(0, remaining) / days, cycle }
})

/** Most recent closed cycle not reviewed yet (shown as a nudge). */
const pendingClose = computed(() => {
  const closed = cycleRanges.value[cycleRanges.value.length - 2]
  if (!closed || reviewedCycles.value.includes(closed.label)) return null
  return flexItems.value.some((item) => item.date >= closed.from && item.date <= closed.to) ? closed : null
})

const selectedCycle = computed(() => {
  const label = reviewCycleLabel.value ?? pendingClose.value?.label ?? openCycle.value?.label
  return cycleRanges.value.find((range) => range.label === label) ?? openCycle.value
})

const cycleReview = computed(() => {
  const cycle = selectedCycle.value
  if (!cycle) return null
  const index = cycleRanges.value.indexOf(cycle)
  return buildCycleReview({
    items: flexItems.value,
    cycle,
    previous: cycleRanges.value.slice(Math.max(0, index - 3), index),
    cap: flexCap.value,
    today: todayIso.value,
    recurring: analysis.value.recurring,
    commitments: commitments.value,
    nextPeriod: addMonths(`${cycle.label}-01`, 1).slice(0, 7),
  })
})

/** Commitments of the cycle in progress, with how they are going. */
const openCommitments = computed(() => {
  const cycle = openCycle.value
  if (!cycle) return []
  if (cycleReview.value?.cycle.label === cycle.label) return cycleReview.value.commitments
  return buildCycleReview({
    items: flexItems.value,
    cycle,
    previous: [],
    cap: flexCap.value,
    today: todayIso.value,
    recurring: analysis.value.recurring,
    commitments: commitments.value,
    nextPeriod: cycle.label,
  }).commitments
})

function stepWeek(direction: -1 | 1) {
  const next = addDays(weekReview.value.start, direction * 7)
  if (next > todayIso.value) return
  reviewWeekStart.value = next === weekStart(todayIso.value) ? null : next
}

function stepCycle(direction: -1 | 1) {
  const ranges = cycleRanges.value
  const index = selectedCycle.value ? ranges.indexOf(selectedCycle.value) : ranges.length - 1
  const next = ranges[index + direction]
  if (next) reviewCycleLabel.value = next.label
}

function openReview(mode: "week" | "cycle", cycleLabel?: string) {
  reviewMode.value = mode
  if (cycleLabel) reviewCycleLabel.value = cycleLabel
  tab.value = "revision"
  if (typeof window !== "undefined") window.scrollTo({ top: 0 })
}

async function updateGoals(body: Parameters<typeof saveReviewGoals>[0], offlineApply: () => void, message: string) {
  return cloudOrLocal(
    () => saveReviewGoals(body),
    (result) => {
      flexCap.value = result.flexCap
      commitments.value = result.commitments
      reviewedCycles.value = result.reviewedCycles
      persist(result.updatedAt)
      flash(message)
    },
    offlineApply,
    "Guardado en local (sin nube).",
  )
}

async function saveFlexCap(value: number | null) {
  const cap = value != null && value > 0 ? Math.round(value) : null
  await updateGoals({ flexCap: cap }, () => { flexCap.value = cap }, cap ? `Tope flexible: ${cap} € por mes.` : "Tope flexible quitado.")
}

/** Saves the commitments of one cycle and, optionally, closes a reviewed cycle and sets the next cap. */
async function closeCycle(input: { reviewed?: string, period: string, items: Commitment[], flexCap?: number | null }) {
  const items = input.items.map((item) => ({ ...item, period: input.period }))
  await updateGoals(
    { commitments: { period: input.period, items }, ...(input.reviewed ? { reviewed: input.reviewed } : {}), ...(input.flexCap !== undefined ? { flexCap: input.flexCap } : {}) },
    () => {
      commitments.value = [...commitments.value.filter((item) => item.period !== input.period), ...items]
      if (input.reviewed) reviewedCycles.value = [...reviewedCycles.value, input.reviewed]
      if (input.flexCap !== undefined) flexCap.value = input.flexCap
    },
    input.reviewed ? "Mes cerrado. Tus compromisos te esperan en la revisión semanal." : "Compromisos guardados.",
  )
}

function reviewKey(kind: "week" | "cycle") {
  return kind === "week" ? `week:${weekReview.value.start}` : `cycle:${cycleReview.value?.cycle.label}`
}

async function askReading(kind: "week" | "cycle", refresh = false) {
  const review = kind === "week" ? weekReview.value : cycleReview.value
  if (!review || readingBusy.value) return
  readingBusy.value = true
  try {
    const key = reviewKey(kind)
    const result = await askReviewReading(key, reviewBrief(review, kind), refresh)
    readings.value = { ...readings.value, [key]: result.reading }
  } catch (error) {
    if (isUnauthorized(error)) return handleUnauthorized()
    flash(error instanceof Error ? error.message : "No se pudo pedir la lectura.")
  } finally {
    readingBusy.value = false
  }
}

// ───── Expenses and subscriptions added by hand ─────

async function addManualExpense(input: { date: string, amount: number, text: string, category: string }) {
  try {
    const result = await addManualTransaction({ ...input, amount: -Math.abs(input.amount) })
    transactions.value = [result.transaction, ...transactions.value]
    persist(result.updatedAt)
    offline.value = false
    flash(`Gasto añadido: ${input.text}.`)
    return true
  } catch (error) {
    if (isUnauthorized(error)) handleUnauthorized()
    else flash(error instanceof Error ? error.message : "No se pudo añadir el gasto.")
    return false
  }
}

async function removeManualExpense(id: string) {
  if (!window.confirm("¿Borrar este gasto añadido a mano?")) return
  try {
    const result = await deleteManualTransaction(id)
    transactions.value = transactions.value.filter((tx) => tx.id !== id)
    persist(result.updatedAt)
    flash("Gasto borrado.")
  } catch (error) {
    if (isUnauthorized(error)) handleUnauthorized()
    else flash(error instanceof Error ? error.message : "No se pudo borrar.")
  }
}

async function upsertManualRecurring(item: Omit<ManualRecurring, "id"> & { id?: string }) {
  const full: ManualRecurring = { ...item, id: item.id || `sub-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` }
  return cloudOrLocal(
    () => saveManualRecurring(full),
    (result) => {
      manualRecurring.value = result.manualRecurring
      persist(result.updatedAt)
      flash(item.endsOn ? `${full.name}: dada de baja.` : `${full.name} guardada.`)
    },
    () => {
      manualRecurring.value = [...manualRecurring.value.filter((entry) => entry.id !== full.id), full]
    },
    "Guardada en local (sin nube).",
  )
}

async function removeManualRecurring(id: string) {
  const item = manualRecurring.value.find((entry) => entry.id === id)
  if (!window.confirm(`¿Borrar «${item?.name ?? "esta suscripción"}»? Sus cobros generados a mano desaparecen; los del banco se quedan.`)) return
  await cloudOrLocal(
    () => deleteManualRecurring(id),
    (result) => {
      manualRecurring.value = result.manualRecurring
      persist(result.updatedAt)
    },
    () => {
      manualRecurring.value = manualRecurring.value.filter((entry) => entry.id !== id)
    },
    "Borrada en local (sin nube).",
  )
}

/** Home-screen shortcuts open the app with ?accion=ticket or ?accion=movimientos. */
function applyLaunchAction() {
  if (typeof window === "undefined") return
  const params = new URLSearchParams(window.location.search)
  const action = params.get("accion")
  if (!action) return
  if (action === "ticket") tab.value = "tickets"
  else if (action === "movimientos") tab.value = "movimientos"
  params.delete("accion")
  const rest = params.toString()
  window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : ""))
}

async function init() {
  applyLaunchAction()
  const cache = loadCache()
  if (cache.transactions.length || cache.tickets.length) applyData(cache)
  const ok = await checkSession()
  authChecked.value = true
  authed.value = ok
  if (!ok) return
  try {
    applyData((await migrateLocalIfNeeded(cache)) || (await fetchData()))
    offline.value = false
    if (new URLSearchParams(window.location.search).has("bank")) await handleBankReturn()
    else void loadBankAndAutoSync()
    watchForeground()
  } catch (error) {
    offline.value = true
    flash(isUnauthorized(error) ? "Sesión caducada. Vuelve a entrar." : "Sin conexión: mostrando la última copia local.")
  }
}

// ───── Bank connection ─────

const activeBankSession = computed(() => bank.value.sessions.find((s) => !s.expired && s.validUntil > new Date().toISOString()) || null)

async function loadBank() {
  try {
    const status = await bankStatus()
    bank.value = { ...status, loaded: true }
  } catch {
    bank.value = { ...bank.value, loaded: true }
  }
}

async function connectBank() {
  bankBusy.value = true
  try {
    const { url } = await bankConnect()
    window.location.assign(url)
  } catch (error) {
    if (isUnauthorized(error)) return handleUnauthorized()
    flash(error instanceof Error ? error.message : "No se pudo iniciar la conexión con el banco.")
    bankBusy.value = false
  }
}

/**
 * Syncs with the bank. `quiet` (automatic sync) shows no progress and only speaks up when
 * new movements arrived or something needs the user's attention.
 */
async function syncBank(options: { quiet?: boolean } = {}) {
  if (bankBusy.value) return
  bankBusy.value = true
  try {
    const result = await bankSync((stats) => {
      if (!options.quiet) notice.value = `Sincronizando con BBVA… ${stats.inserted + stats.updated + stats.skipped} movimientos leídos`
    })
    applyData(result.data)
    bank.value = { ...bank.value, sessions: result.sessions }
    offline.value = false
    const { inserted, skipped } = result.stats
    if (options.quiet) {
      if (result.errors.length) flash(`BBVA: ${result.errors[0]!.message}`)
      else if (inserted) flash(`${inserted} ${inserted === 1 ? "movimiento nuevo" : "movimientos nuevos"} de BBVA.`)
      return
    }
    const parts = [`${inserted} movimientos nuevos`]
    if (skipped) parts.push(`${skipped} ya estaban importados del Excel`)
    flash(result.errors.length ? `${parts.join(" · ")}. Aviso: ${result.errors[0]!.message}` : `Banco sincronizado: ${parts.join(" · ")}.`)
  } catch (error) {
    if (isUnauthorized(error)) return handleUnauthorized()
    if (!options.quiet) flash(error instanceof Error ? error.message : "No se pudo sincronizar con el banco.")
  } finally {
    bankBusy.value = false
  }
}

/** Automatic sync: when the app opens or comes back, if the last sync is older than this. */
const AUTO_SYNC_AFTER_MS = 6 * 60 * 60 * 1000

async function autoSyncIfStale() {
  const session = activeBankSession.value
  if (!authed.value || !bank.value.configured || !session || bankBusy.value) return
  const last = session.lastSyncAt ? Date.parse(session.lastSyncAt) : 0
  if (Date.now() - last < AUTO_SYNC_AFTER_MS) return
  await syncBank({ quiet: true })
}

async function loadBankAndAutoSync() {
  await loadBank()
  await autoSyncIfStale()
}

let watchingForeground = false

/** An installed app often stays open for days: check again whenever it comes back to the front. */
function watchForeground() {
  if (watchingForeground || typeof document === "undefined") return
  watchingForeground = true
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void loadBankAndAutoSync()
  })
}

async function renameBankAccount(sessionId: string, uid: string, accountName: string) {
  try {
    const result = await bankRenameAccount(sessionId, uid, accountName)
    bank.value = { ...bank.value, sessions: result.bankSessions }
    applyData(await fetchData())
    flash(`La cuenta del banco se guardará como «${accountName}».`)
  } catch (error) {
    if (isUnauthorized(error)) return handleUnauthorized()
    flash(error instanceof Error ? error.message : "No se pudo renombrar.")
  }
}

async function disconnectBank(id: string) {
  if (!window.confirm("¿Desconectar BBVA? Se retira el permiso de lectura; tus movimientos ya guardados se quedan.")) return
  try {
    const result = await bankDisconnect(id)
    bank.value = { ...bank.value, sessions: result.bankSessions }
    flash("Banco desconectado.")
  } catch (error) {
    if (isUnauthorized(error)) return handleUnauthorized()
    flash(error instanceof Error ? error.message : "No se pudo desconectar.")
  }
}

/** Handles the ?bank=… flag the OAuth callback leaves on the URL. */
async function handleBankReturn() {
  const params = new URLSearchParams(window.location.search)
  const status = params.get("bank")
  if (!status) return
  const reason = params.get("reason")
  window.history.replaceState(null, "", window.location.pathname)
  await loadBank()
  if (status === "connected") {
    flash("BBVA conectado. Sincronizando…")
    await syncBank()
  } else {
    flash(`No se pudo conectar BBVA${reason ? `: ${reason}` : "."}`)
  }
}

async function doLogin(password: string) {
  await login(password)
  authed.value = true
  applyData((await migrateLocalIfNeeded(loadCache())) || (await fetchData()))
  flash("Sesión iniciada.")
  void loadBankAndAutoSync()
  watchForeground()
}

async function doLogout() {
  try {
    await logout()
  } catch {
    // ignore
  }
  clearLocalData()
  await clearApiCaches()
  applyData({ transactions: [], tickets: [], budgets: [], rules: [], updatedAt: null, manualRecurring: [], flexCap: null, commitments: [], reviewedCycles: [] })
  clearLocalData()
  authed.value = false
  flash("Sesión cerrada.")
}

async function importFiles(files: File[], targetAccount = "") {
  if (!files.length) return
  busy.value = true
  notice.value = ""
  try {
    let next = [...transactions.value]
    const incomingAll: Transaction[] = []
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index]!
      const guessed = targetAccount || guessAccountName(file.name, files.length > 1 ? index + 1 : 0)
      const name = window.prompt(`Nombre de la cuenta para «${file.name}»`, guessed)
      if (name === null) return
      const incoming = await parseBankFile(file, name.trim() || guessed)
      incomingAll.push(...incoming)
      next = replaceAccountTransactions(next, incoming)
    }
    if (!incomingAll.length) return
    await cloudOrLocal(
      () => importTransactions(incomingAll),
      (result) => {
        applyData(result)
        const stats = result.importStats
        flash(
          stats
            ? `Importado: ${stats.inserted} nuevos, ${stats.updated} ya existentes · ${transactions.value.length} en total.`
            : `Extracto actualizado · ${transactions.value.length} movimientos en total.`,
        )
      },
      () => {
        transactions.value = next
      },
      "Guardado en local (sin nube). Reintenta cuando haya conexión.",
    )
  } catch (error) {
    flash(error instanceof Error ? error.message : "No se pudo importar.")
  } finally {
    busy.value = false
  }
}

async function scanTicket(file: File) {
  scanBusy.value = true
  notice.value = ""
  try {
    const scanned = await scanTicketImage(file)
    const { reader, month, ...ticketDraft } = scanned
    draft.value = ticketDraft
    if (reader === "ai" && month) {
      // About 0,92 € per dollar; shown so the cost is always visible.
      flash(`Ticket leído con IA · ${month.scans} este mes · ~${(month.usd * 0.92).toFixed(3).replace(".", ",")} € en total`)
    } else if (reader === "ocr") {
      flash("Ticket leído sin IA (lector básico): revisa los productos.")
    }
    selectedTxId.value = matchTransactions(draft.value, periodTx.value)[0]?.id || "none"
    tab.value = "tickets"
  } catch (error) {
    flash(error instanceof Error ? error.message : "No se pudo leer el ticket.")
    draft.value = parseTicketText("")
    tab.value = "tickets"
  } finally {
    scanBusy.value = false
  }
}

async function saveTicketDraft() {
  if (!draft.value) return
  const linked = transactions.value.find((tx) => tx.id === selectedTxId.value)
  const ticket: StoredTicket = {
    ...draft.value,
    id: `ticket-${Date.now()}`,
    createdAt: new Date().toISOString(),
    transactionId: linked?.id || null,
    account: linked?.account || null,
  }
  await cloudOrLocal(
    () => saveTicket(ticket),
    (result) => {
      tickets.value = result.tickets
      persist(result.updatedAt)
      flash("Ticket guardado en la nube.")
    },
    () => {
      tickets.value = [ticket, ...tickets.value]
    },
    "Ticket guardado en local (sin nube).",
  )
  draft.value = null
  selectedTxId.value = "none"
}

async function removeTicket(id: string) {
  await cloudOrLocal(
    () => deleteTicket(id),
    (result) => {
      tickets.value = result.tickets
      persist(result.updatedAt)
    },
    () => {
      tickets.value = tickets.value.filter((item) => item.id !== id)
    },
    "Ticket eliminado en local (sin nube).",
  )
}

async function persistBudgets() {
  const next: Budget[] = Object.entries(budgetDraft.value)
    .map(([name, value]) => ({ category: name, monthlyLimit: Number(String(value).replace(",", ".")) }))
    .filter((item) => item.monthlyLimit > 0)
  await cloudOrLocal(
    () => saveBudgets(next),
    (result) => {
      budgets.value = result.budgets
      persist(result.updatedAt)
      flash("Presupuestos guardados.")
    },
    () => {
      budgets.value = next
    },
    "Presupuestos en local (sin nube).",
  )
}

function replaceTransaction(updated: Transaction) {
  const index = transactions.value.findIndex((tx) => tx.id === updated.id)
  if (index >= 0) transactions.value.splice(index, 1, updated)
}

async function setCategory(tx: Transaction, nextCategory: string) {
  if (!tx.id || tx.category === nextCategory) return
  const original = transactions.value.find((item) => item.id === tx.id)
  if (!original) return
  const previous = { ...original }
  replaceTransaction({ ...original, category: nextCategory, categoryLocked: true })

  // Offer a rule for the other movements of the same merchant.
  const pattern = suggestPattern(tx.text)
  const direction = tx.amount < 0 ? "out" : "in"
  const probe: UserRule = { id: "probe", pattern, matchType: "contains", category: nextCategory, direction }
  const count = pattern
    ? normalized.value.filter((item) => item.id !== tx.id && !item.categoryLocked && item.category !== nextCategory && ruleMatches(probe, item.text, item.amount)).length
    : 0
  suggestion.value = count > 0 ? { pattern, category: nextCategory, direction, count, sample: cleanName(tx.text) } : null

  try {
    const result = await patchTransactionCategory(tx.id, nextCategory)
    replaceTransaction(result.transaction)
    persist(result.updatedAt)
    offline.value = false
    if (!suggestion.value) flash(`Categoría fijada: ${nextCategory}`)
  } catch (error) {
    if (isUnauthorized(error)) {
      replaceTransaction(previous)
      return handleUnauthorized()
    }
    persist()
    offline.value = true
    flash("Categoría guardada en local (sin nube).")
  }
}

/** Releases a manual category so rules decide again. */
async function unlockCategory(tx: Transaction) {
  const original = transactions.value.find((item) => item.id === tx.id)
  if (!original?.id) return
  replaceTransaction({ ...original, categoryLocked: false })
  try {
    const result = await patchTransactionCategory(original.id, original.category, false)
    replaceTransaction(result.transaction)
    persist(result.updatedAt)
  } catch (error) {
    if (isUnauthorized(error)) return handleUnauthorized()
    persist()
    offline.value = true
  }
}

function nextRuleId() {
  return `rule-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

async function upsertRule(rule: Omit<UserRule, "id"> & { id?: string }) {
  const full: UserRule = {
    ...rule,
    id: rule.id || nextRuleId(),
    // Newer rules win over older ones unless a priority is given.
    priority: rule.priority ?? Math.max(0, ...rules.value.map((item) => item.priority || 0)) + 1,
  }
  const ok = await cloudOrLocal(
    () => saveRule(full),
    (result) => {
      rules.value = result.rules
      persist(result.updatedAt)
    },
    () => {
      rules.value = [...rules.value.filter((item) => item.id !== full.id), full]
    },
    "Regla guardada en local (sin nube).",
  )
  if (ok) flash(`Regla guardada: «${full.pattern}» → ${full.category}`)
}

async function acceptSuggestion(pattern?: string) {
  const current = suggestion.value
  if (!current) return
  suggestion.value = null
  await upsertRule({ pattern: pattern || current.pattern, matchType: "contains", category: current.category, direction: current.direction })
}

async function removeRule(id: string) {
  await cloudOrLocal(
    () => deleteRule(id),
    (result) => {
      rules.value = result.rules
      persist(result.updatedAt)
    },
    () => {
      rules.value = rules.value.filter((item) => item.id !== id)
    },
    "Regla eliminada en local (sin nube).",
  )
}

async function copyChatgpt() {
  // The copied text always carries the real amounts, even in privacy mode.
  const hidden = privacyMode.value
  privacyMode.value = false
  const brief = chatgptBrief(analysis.value)
  privacyMode.value = hidden
  await navigator.clipboard.writeText(brief)
  flash("Resumen copiado. Pégalo en ChatGPT.")
}

function downloadFile(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }))
  const link = document.createElement("a")
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * Two CSVs of the selected period (movements + monthly summary) plus a ready-made prompt
 * in the clipboard, to analyse the finances with ChatGPT. Card and account numbers are masked.
 */
async function exportForChatGpt() {
  const result = analysis.value
  const range = `${result.cycle.from}_${result.cycle.to}`
  const productsCsv = buildProductsCsv(result, tickets.value)
  const files = { movements: `movimientos_${range}.csv`, monthly: `resumen-mensual_${range}.csv`, ...(productsCsv ? { products: `productos_${range}.csv` } : {}) }
  downloadFile(files.movements, buildMovementsCsv(result, accountTx.value, savingsAccounts.value))
  // A short gap so browsers do not drop the second download.
  await new Promise((resolve) => setTimeout(resolve, 400))
  downloadFile(files.monthly, buildMonthlyCsv(result))
  if (productsCsv && files.products) {
    await new Promise((resolve) => setTimeout(resolve, 400))
    downloadFile(files.products, productsCsv)
  }
  let copied = false
  try {
    await navigator.clipboard.writeText(chatGptPrompt(result, files))
    copied = true
  } catch {
    // Clipboard may be blocked; the files are still downloaded.
  }
  const count = productsCsv ? 3 : 2
  flash(copied ? `${count} CSV descargados y texto para ChatGPT copiado: súbelos y pega el texto.` : `${count} CSV descargados para ChatGPT.`)
}

function clearLocal() {
  if (!window.confirm("¿Borrar la copia local de este dispositivo? Los datos en la nube no se borran.")) return
  clearLocalData()
  flash("Copia local borrada.")
}

/** Opens the movements of one merchant or category, from the top of the page. */
function openMovements() {
  tab.value = "movimientos"
  if (typeof window !== "undefined") window.scrollTo({ top: 0 })
}

function openMerchant(name: string) {
  query.value = name
  category.value = "all"
  openMovements()
}

function openCategory(name: string) {
  category.value = name
  query.value = ""
  openMovements()
}

export function useFinance() {
  return {
    // state
    authed, authChecked, tab, transactions, tickets, budgets, rules, budgetDraft, updatedAt, notice, busy,
    offline, account, category, query, period, privacyMode, bankBalances, selectedMonth, availableMonths, currentMonth, from, to, draft, selectedTxId, scanBusy, suggestion,
    // derived
    sortedRules, normalized, analysis, view, periodTx, filtered, accounts, categories, hasData, ticketMatches,
    ruleCounts, updatedLabel, lastSyncLabel, shoppingAll, ticketByTx, categoryColors, savingsAccounts,
    // actions
    flash, applyPeriod, applyMonth, stepMonth, init, doLogin, doLogout, importFiles, scanTicket, saveTicketDraft, removeTicket,
    persistBudgets, setCategory, unlockCategory, upsertRule, acceptSuggestion, removeRule, copyChatgpt,
    clearLocal, openMerchant, openCategory, exportForChatGpt, togglePrivacy,
    // review
    manualRecurring, flexCap, commitments, reviewedCycles, reviewMode, reviewWeekStart, reviewCycleLabel, readings, readingBusy,
    flexItems, cycleRanges, openCycle, allowance, weekReview, capLeft, pendingClose, cycleReview, openCommitments, todayIso,
    stepWeek, stepCycle, openReview, saveFlexCap, closeCycle, askReading, reviewKey,
    addManualExpense, removeManualExpense, upsertManualRecurring, removeManualRecurring,
    // bank
    bank, bankBusy, activeBankSession, loadBank, connectBank, syncBank, renameBankAccount, disconnectBank,
  }
}
