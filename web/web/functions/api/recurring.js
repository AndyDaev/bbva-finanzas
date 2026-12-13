import { json } from "../_lib/auth.js"
import { ensureSchema, loadManualRecurring, readJson, setUpdatedAt } from "../_lib/db.js"

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Subscriptions and bills added by hand: one the bank has not charged twice yet (so it is not
 * detected), or one paid outside BBVA. `bankMatch` links it to the bank movements that pay it.
 */
export async function onRequestPut(context) {
  const db = context.env.DB
  if (!db) return json({ error: "D1 no configurada" }, { status: 500 })
  const body = await readJson(context.request)
  const item = body?.item
  const name = String(item?.name || "").trim()
  const amount = Number(item?.amount)
  const category = String(item?.category || "").trim()
  const startsOn = String(item?.startsOn || "")
  const endsOn = item?.endsOn ? String(item.endsOn) : null
  if (!item?.id || !name || !category || !(amount > 0)) return json({ error: "Faltan el nombre, el importe o la categoría" }, { status: 400 })
  if (!ISO_DATE.test(startsOn) || (endsOn && !ISO_DATE.test(endsOn))) return json({ error: "Fecha no válida" }, { status: 400 })
  if (name.length > 80) return json({ error: "Nombre demasiado largo" }, { status: 400 })
  const bankMatch = String(item.bankMatch || "").trim().slice(0, 80) || null
  const day = Math.min(31, Math.max(1, Math.round(Number(item.day) || Number(startsOn.slice(8, 10)))))

  await ensureSchema(db)
  await db
    .prepare(
      `INSERT INTO manual_recurring (id, name, amount, cadence, day, kind, category, bank_match, starts_on, ends_on, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name, amount = excluded.amount, cadence = excluded.cadence, day = excluded.day,
         kind = excluded.kind, category = excluded.category, bank_match = excluded.bank_match,
         starts_on = excluded.starts_on, ends_on = excluded.ends_on`,
    )
    .bind(
      String(item.id),
      name,
      Math.round(amount * 100) / 100,
      item.cadence === "yearly" ? "yearly" : "monthly",
      day,
      item.kind === "bill" ? "bill" : "subscription",
      category,
      bankMatch,
      startsOn,
      endsOn,
      new Date().toISOString(),
    )
    .run()
  const updatedAt = await setUpdatedAt(db)
  return json({ manualRecurring: await loadManualRecurring(db), updatedAt })
}
