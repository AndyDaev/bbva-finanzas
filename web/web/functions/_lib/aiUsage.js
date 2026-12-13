import { getMeta, setMeta } from "./db.js"

/**
 * Spending guard shared by every Claude call (receipt reader, review reading): usage is counted
 * per feature and month in `meta`, before calling the API, so retries cannot exceed the caps.
 */

// Claude Haiku 5.5 list price, USD per million tokens (input / output).
const PRICE_IN = 0.1
const PRICE_OUT = 0.5

export function usageCost(usage) {
  return (usage.input * PRICE_IN + usage.output * PRICE_OUT) / 1_000_000
}

export async function loadUsage(db, feature, month) {
  const raw = await getMeta(db, `${feature}:${month}`)
  try {
    return { scans: 0, input: 0, output: 0, days: {}, ...(raw ? JSON.parse(raw) : {}) }
  } catch {
    return { scans: 0, input: 0, output: 0, days: {} }
  }
}

export function saveUsage(db, feature, month, usage) {
  return setMeta(db, `${feature}:${month}`, JSON.stringify(usage))
}

/** Why a new call is not allowed right now, or null. `labels` names the thing being counted. */
export function overLimitFor(usage, day, limits, labels) {
  if ((usage.days[day] || 0) >= limits.perDay) return `Has llegado al máximo de ${limits.perDay} ${labels.plural} al día.`
  if (usage.scans >= limits.perMonth) return `Has llegado al máximo de ${limits.perMonth} ${labels.plural} este mes.`
  if (usageCost(usage) >= limits.usdPerMonth) return `Has llegado al tope de gasto de este mes en ${labels.feature}.`
  return null
}

/** Counts one call (before making it). */
export function countCall(usage, day) {
  usage.scans += 1
  usage.days[day] = (usage.days[day] || 0) + 1
}
