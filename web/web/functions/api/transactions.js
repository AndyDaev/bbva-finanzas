import { json } from "../_lib/auth.js"
import { ensureSchema, mapTransaction, readJson, setUpdatedAt } from "../_lib/db.js"

/** Account that holds movements added by hand (cash, another card): the bank sync never touches it. */
export const MANUAL_ACCOUNT = "Manual"

/** Adds one expense by hand. Its id starts with "man_", which is what allows deleting it later. */
export async function onRequestPost(context) {
  const db = context.env.DB
  if (!db) return json({ error: "D1 no configurada" }, { status: 500 })
  const body = await readJson(context.request)
  const tx = body?.transaction
  const date = String(tx?.date || "")
  const amount = Number(tx?.amount)
  const text = String(tx?.text || "").trim().slice(0, 120)
  const category = String(tx?.category || "").trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ error: "Fecha no válida" }, { status: 400 })
  if (!Number.isFinite(amount) || amount === 0) return json({ error: "Importe no válido" }, { status: 400 })
  if (!text || !category) return json({ error: "Faltan el concepto o la categoría" }, { status: 400 })

  const id = `man_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  await ensureSchema(db)
  const row = await db
    .prepare(
      `INSERT INTO transactions (id, date, amount, text, category, category_locked, account, balance_after, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, NULL, ?) RETURNING *`,
    )
    .bind(id, date, Math.round(amount * 100) / 100, text, category, MANUAL_ACCOUNT, new Date().toISOString())
    .first()
  const updatedAt = await setUpdatedAt(db)
  return json({ transaction: mapTransaction(row), updatedAt })
}
