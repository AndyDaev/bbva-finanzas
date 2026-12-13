import { describe, expect, it, vi } from "vitest"
import { createSSRApp, defineComponent, h } from "vue"
import { renderToString } from "vue/server-renderer"
import { categorize, isoDate, withStableIds, type Transaction } from "@/lib/money"
import { useFinance, type Tab } from "@/lib/useFinance"

// Charts need a DOM: replace every Unovis component with an inert stub.
vi.mock("@unovis/vue", () => {
  const stub = defineComponent({ setup: (_, { slots }) => () => h("div", { "data-chart": "" }, slots.default?.()) })
  const names = ["VisAxis", "VisCrosshair", "VisDonut", "VisGroupedBar", "VisLine", "VisScatter", "VisSingleContainer", "VisStackedBar", "VisTooltip", "VisXYContainer"]
  return Object.fromEntries(names.map((name) => [name, stub]))
})

function sampleData(): Transaction[] {
  const rows: Transaction[] = []
  const today = new Date()
  let balance = 1500
  for (let back = 5; back >= 0; back -= 1) {
    const month = new Date(today.getFullYear(), today.getMonth() - back, 1)
    const day = (d: number) => isoDate(new Date(month.getFullYear(), month.getMonth(), Math.min(d, back === 0 ? today.getDate() : 28)))
    const add = (d: number, amount: number, text: string) => {
      balance += amount
      rows.push({ date: day(d), amount, text, category: categorize(text, amount), account: "Principal", balanceAfter: Math.round(balance * 100) / 100 })
    }
    add(1, 2100, "Abono de nómina · Empresa")
    add(2, -750, "Recibo alquiler piso")
    add(3, -12.99, "NETFLIX.COM")
    add(5, -64.3 - back, "MERCADONA VALENCIA · Pago con tarjeta")
    add(9, -38.5, "Restaurante Goiko · Pago con tarjeta")
    add(12, -30, "BIZUM A ANA cena")
    add(13, 15, "BIZUM DE LUIS cena")
    add(15, -300, "Traspaso a cuenta ahorro")
  }
  return withStableIds(rows)
}

async function renderTab(tab: Tab) {
  const finance = useFinance()
  finance.transactions.value = sampleData()
  finance.rules.value = [{ id: "r1", pattern: "goiko", matchType: "contains", category: "Ocio", direction: "out", priority: 1 }]
  finance.budgets.value = [{ category: "Supermercado", monthlyLimit: 50 }]
  finance.authed.value = true
  finance.authChecked.value = true
  finance.applyPeriod("6m")
  finance.tab.value = tab
  const { default: App } = await import("@/App.vue")
  return renderToString(createSSRApp(App))
}

describe("App renders every tab with data", () => {
  for (const tab of ["resumen", "comercios", "movimientos"] as Tab[]) {
    it(tab, async () => {
      const html = await renderTab(tab)
      expect(html).toContain("Andy Corzo")
      expect(html).toContain("finanzas")
      expect(html).not.toContain("Importa tu primer extracto")
    })
  }

  it("summary folds secondary sections, with a one-line summary", async () => {
    const html = await renderTab("resumen")
    expect(html).toContain("Hoy · hasta tu nómina")
    expect(html).toContain("En qué gastas")
    expect(html).toContain("Fijos")
    expect(html).toMatch(/\d+ suscripciones · /)
    expect(html).not.toContain("Servicios que eliges")
  })

  it("summary shows forecast, recurring and cushion once unfolded", async () => {
    const storage = new Map<string, string>()
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => (key.startsWith("finanzas:fold:") ? "1" : storage.get(key) ?? null),
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    })
    const html = await renderTab("resumen")
    vi.unstubAllGlobals()
    expect(html).toContain("Suscripciones")
    expect(html).toContain("Recibos")
    expect(html).toContain("Netflix")
    expect(html).toContain("Ritmo de gasto")
    expect(html).toContain("En qué gastas")
    expect(html.toLowerCase()).toContain("colchón")
  })

  it("privacy mode hides every amount", async () => {
    const finance = useFinance()
    finance.privacyMode.value = true
    const html = await renderTab("movimientos")
    finance.privacyMode.value = false
    expect(html).toContain("•••• €")
    expect(html).not.toMatch(/\d+,\d{2}\s€/)
  })

  it("review: week and month close, judged against the flexible cap", async () => {
    const finance = useFinance()
    finance.flexCap.value = 400
    finance.reviewMode.value = "week"
    const week = await renderTab("revision")
    expect(week).toContain("Gasto flexible")
    expect(week).toContain("Qué movió la semana")
    expect(week).toContain("Lo que queda del mes")
    finance.reviewMode.value = "cycle"
    const month = await renderTab("revision")
    expect(month).toContain("Semana a semana")
    expect(month).toContain("Compromisos para")
    finance.flexCap.value = null
    finance.reviewMode.value = "week"
  })

  it("summary links to the weekly review and lists subscriptions added by hand", async () => {
    const finance = useFinance()
    const start = isoDate(new Date(new Date().getFullYear(), new Date().getMonth(), 1))
    finance.manualRecurring.value = [{ id: "c", name: "Claude Pro", amount: 18, cadence: "monthly", day: 1, kind: "subscription", category: "Suscripciones", bankMatch: null, startsOn: start, endsOn: null }]
    const storage = new Map<string, string>()
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => (key === "finanzas:fold:fijos" ? "1" : storage.get(key) ?? null),
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    })
    const html = await renderTab("resumen")
    vi.unstubAllGlobals()
    finance.manualRecurring.value = []
    expect(html).toContain("Esta semana")
    expect(html).toContain("Claude Pro")
    expect(html).toContain("A mano")
  })

  it("trends, tickets and rules tabs render on their own", async () => {
    const { useFinance: use } = await import("@/lib/useFinance")
    const finance = use()
    finance.transactions.value = sampleData()
    finance.applyPeriod("6m")
    for (const [path, text] of [
      ["./TrendsTab.vue", "Gasto por categoría y mes"],
      ["./RulesTab.vue", "Tus reglas"],
      ["./TicketsTab.vue", "Escanea un ticket"],
    ] as const) {
      const { default: Component } = await import(/* @vite-ignore */ path)
      const html = await renderToString(createSSRApp(Component))
      expect(html).toContain(text)
    }
  })
})
