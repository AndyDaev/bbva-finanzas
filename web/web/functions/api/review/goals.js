import { json } from "../../_lib/auth.js"
import { ensureSchema, loadReview, readJson, setMeta, setUpdatedAt } from "../../_lib/db.js"

const PERIOD = /^\d{4}-\d{2}$/
const KINDS = new Set(["category_cap", "small_purchases", "cancel", "custom"])

/**
 * Review goals. Any of: `flexCap` (€ per cycle, null to remove), `commitments` for one cycle
 * (`{ period, items }` replaces that cycle's list) and `reviewed` (a cycle marked as closed).
 */
export async function onRequestPut(context) {
  const db = context.env.DB
  if (!db) return json({ error: "D1 no configurada" }, { status: 500 })
  const body = await readJson(context.request)
  if (!body) return json({ error: "JSON inválido" }, { status: 400 })
  await ensureSchema(db)
  const statements = []

  if ("flexCap" in body) {
    const cap = Number(body.flexCap)
    if (body.flexCap == null || !(cap > 0)) statements.push(db.prepare(`DELETE FROM meta WHERE key = 'flex_cap'`))
    else statements.push(db.prepare(`INSERT INTO meta (key, value) VALUES ('flex_cap', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(String(Math.round(cap))))
  }

  if (body.commitments) {
    const period = String(body.commitments.period || "")
    if (!PERIOD.test(period)) return json({ error: "Periodo no válido" }, { status: 400 })
    const items = Array.isArray(body.commitments.items) ? body.commitments.items.slice(0, 5) : []
    statements.push(db.prepare(`DELETE FROM commitments WHERE period = ?`).bind(period))
    const now = new Date().toISOString()
    items.forEach((item, index) => {
      const kind = KINDS.has(item?.kind) ? item.kind : "custom"
      const text = String(item?.text || "").trim().slice(0, 140)
      if (!text) return
      const target = Number(item.target)
      statements.push(
        db
          .prepare(`INSERT INTO commitments (id, period, kind, category, target, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .bind(`${period}-${index}-${Date.now().toString(36)}`, period, kind, item.category ? String(item.category).slice(0, 120) : null, Number.isFinite(target) ? target : null, text, now),
      )
    })
  }

  if (statements.length) await db.batch(statements)
  if (body.reviewed) {
    const period = String(body.reviewed)
    if (!PERIOD.test(period)) return json({ error: "Periodo no válido" }, { status: 400 })
    await setMeta(db, `review_done:${period}`, new Date().toISOString())
  }
  const updatedAt = await setUpdatedAt(db)
  return json({ ...(await loadReview(db)), updatedAt })
}
