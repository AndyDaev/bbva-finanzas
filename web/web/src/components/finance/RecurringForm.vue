<script setup lang="ts">
import { computed, ref } from "vue"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { CATEGORY_OPTIONS, euro, formatDay, type ManualRecurring } from "@/lib/money"
import { useFinance } from "@/lib/useFinance"

/**
 * Subscriptions and bills added by hand: a new one the bank has charged only once (so it is not
 * detected yet), or one paid with another card. Also where they are cancelled.
 */
const { manualRecurring, todayIso, upsertManualRecurring, removeManualRecurring } = useFinance()

const open = ref(false)
const editingId = ref<string | null>(null)
const blank = () => ({
  name: "",
  amount: "",
  cadence: "monthly" as ManualRecurring["cadence"],
  kind: "subscription" as ManualRecurring["kind"],
  category: "Suscripciones",
  startsOn: todayIso.value,
  paidWithBbva: true,
  bankMatch: "",
})
const form = ref(blank())
const expenseCategories = CATEGORY_OPTIONS.filter((name) => !["Nómina", "Otros ingresos", "Bizum recibido", "Devolución", "Traspaso interno", "Ahorro"].includes(name))

const active = computed(() => manualRecurring.value.filter((item) => !item.endsOn || item.endsOn >= todayIso.value))
const cancelled = computed(() => manualRecurring.value.filter((item) => item.endsOn && item.endsOn < todayIso.value))
const valid = computed(() => form.value.name.trim() && Number(String(form.value.amount).replace(",", ".")) > 0 && form.value.startsOn && (!form.value.paidWithBbva || form.value.bankMatch.trim()))

function startNew() {
  form.value = blank()
  editingId.value = null
  open.value = true
}
function startEdit(item: ManualRecurring) {
  form.value = {
    name: item.name,
    amount: String(item.amount),
    cadence: item.cadence,
    kind: item.kind,
    category: item.category,
    startsOn: item.startsOn,
    paidWithBbva: Boolean(item.bankMatch),
    bankMatch: item.bankMatch ?? "",
  }
  editingId.value = item.id
  open.value = true
}
/** The name usually is the text the bank shows ("Claude" → "CLAUDE.AI"): suggest it. */
function syncMatch() {
  if (!editingId.value && form.value.paidWithBbva && !form.value.bankMatch) form.value.bankMatch = form.value.name.trim().toLowerCase()
}
async function save() {
  if (!valid.value) return
  const existing = manualRecurring.value.find((item) => item.id === editingId.value)
  const ok = await upsertManualRecurring({
    id: editingId.value ?? undefined,
    name: form.value.name.trim(),
    amount: Number(String(form.value.amount).replace(",", ".")),
    cadence: form.value.cadence,
    day: Number(form.value.startsOn.slice(8, 10)),
    kind: form.value.kind,
    category: form.value.category,
    bankMatch: form.value.paidWithBbva ? form.value.bankMatch.trim() : null,
    startsOn: form.value.startsOn,
    endsOn: existing?.endsOn ?? null,
  })
  if (ok) open.value = false
}
async function cancel(item: ManualRecurring) {
  if (!window.confirm(`¿Dar de baja «${item.name}» desde hoy? Dejará de contar en tus fijos.`)) return
  await upsertManualRecurring({ ...item, endsOn: todayIso.value })
}
async function reactivate(item: ManualRecurring) {
  await upsertManualRecurring({ ...item, endsOn: null })
}
</script>

<template>
  <Card>
    <CardHeader class="flex flex-row flex-wrap items-start justify-between gap-3">
      <div>
        <CardTitle class="text-xl">Añadidas a mano</CardTitle>
        <CardDescription>Una suscripción nueva aparece sola al segundo cobro; añádela aquí para verla desde el primero, o si la pagas con otra tarjeta.</CardDescription>
      </div>
      <Button v-if="!open" size="sm" class="min-h-10" @click="startNew">+ Añadir suscripción o recibo</Button>
    </CardHeader>
    <CardContent class="space-y-4">
      <form v-if="open" class="grid gap-3 rounded-xl border border-white/[0.08] p-4 sm:grid-cols-2 lg:grid-cols-3" @submit.prevent="save">
        <label class="grid gap-1 text-xs text-muted-foreground">
          Nombre
          <Input v-model="form.name" class="min-h-10" placeholder="Claude Pro" maxlength="80" required @blur="syncMatch" />
        </label>
        <label class="grid gap-1 text-xs text-muted-foreground">
          Importe (€)
          <Input v-model="form.amount" type="number" min="0" step="0.01" class="min-h-10" placeholder="18,00" required />
        </label>
        <label class="grid gap-1 text-xs text-muted-foreground">
          Primer cobro (marca el día de cada cobro)
          <Input v-model="form.startsOn" type="date" class="min-h-10" required />
        </label>
        <label class="grid gap-1 text-xs text-muted-foreground">
          Cada
          <select v-model="form.cadence" class="h-10 rounded-md border bg-background px-2 text-sm text-foreground">
            <option value="monthly">Mes</option>
            <option value="yearly">Año</option>
          </select>
        </label>
        <label class="grid gap-1 text-xs text-muted-foreground">
          Tipo
          <select v-model="form.kind" class="h-10 rounded-md border bg-background px-2 text-sm text-foreground">
            <option value="subscription">Suscripción (la eliges tú)</option>
            <option value="bill">Recibo (casa, suministros, seguro…)</option>
          </select>
        </label>
        <label class="grid gap-1 text-xs text-muted-foreground">
          Categoría
          <select v-model="form.category" class="h-10 rounded-md border bg-background px-2 text-sm text-foreground">
            <option v-for="name in expenseCategories" :key="name" :value="name">{{ name }}</option>
          </select>
        </label>
        <label class="flex items-center gap-2 text-sm sm:col-span-2 lg:col-span-1">
          <input v-model="form.paidWithBbva" type="checkbox" class="size-4 accent-[var(--brand)]" @change="syncMatch">
          Se cobra en BBVA
        </label>
        <label v-if="form.paidWithBbva" class="grid gap-1 text-xs text-muted-foreground sm:col-span-2">
          Texto con el que aparece en el banco
          <Input v-model="form.bankMatch" class="min-h-10" placeholder="claude.ai" maxlength="80" />
          <span>Los movimientos que lo contengan son sus cobros (no se cuentan dos veces).</span>
        </label>
        <p v-else class="text-xs text-muted-foreground sm:col-span-2">Se añadirá un cargo cada {{ form.cadence === "yearly" ? "año" : "mes" }} en la cuenta «Manual», para que cuente en tus gastos y fijos.</p>
        <div class="flex gap-2 sm:col-span-2 lg:col-span-3">
          <Button type="submit" class="min-h-10" :disabled="!valid">Guardar</Button>
          <Button type="button" variant="ghost" class="min-h-10" @click="open = false">Cancelar</Button>
        </div>
      </form>

      <ul v-if="active.length || cancelled.length" class="divide-y divide-dashed divide-white/10 text-sm">
        <li v-for="item in active" :key="item.id" class="flex flex-wrap items-center justify-between gap-2 py-2">
          <span class="min-w-0">
            <span class="block font-medium">{{ item.name }}</span>
            <span class="text-xs text-muted-foreground">
              {{ euro.format(item.amount) }}/{{ item.cadence === "yearly" ? "año" : "mes" }} · {{ item.bankMatch ? `BBVA «${item.bankMatch}»` : "fuera de BBVA" }} · desde {{ formatDay(item.startsOn) }}
            </span>
          </span>
          <span class="flex gap-1">
            <Button size="sm" variant="ghost" class="min-h-9" @click="startEdit(item)">Editar</Button>
            <Button size="sm" variant="ghost" class="min-h-9" @click="cancel(item)">Dar de baja</Button>
          </span>
        </li>
        <li v-for="item in cancelled" :key="item.id" class="flex flex-wrap items-center justify-between gap-2 py-2 text-muted-foreground">
          <span class="min-w-0">
            <span class="block line-through">{{ item.name }}</span>
            <span class="text-xs">De baja desde {{ formatDay(item.endsOn!) }} · ahorras {{ euro.format(item.cadence === "yearly" ? item.amount : item.amount * 12) }}/año</span>
          </span>
          <span class="flex gap-1">
            <Button size="sm" variant="ghost" class="min-h-9" @click="reactivate(item)">Reactivar</Button>
            <Button size="sm" variant="ghost" class="min-h-9" @click="removeManualRecurring(item.id)">Borrar</Button>
          </span>
        </li>
      </ul>
    </CardContent>
  </Card>
</template>
