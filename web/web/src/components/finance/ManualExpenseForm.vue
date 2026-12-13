<script setup lang="ts">
import { computed, ref } from "vue"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { CATEGORY_OPTIONS } from "@/lib/money"
import { useFinance } from "@/lib/useFinance"

/** An expense paid outside BBVA (cash, another card): saved in the "Manual" account. */
const emit = defineEmits<{ done: [] }>()
const { todayIso, addManualExpense } = useFinance()
const expenseCategories = CATEGORY_OPTIONS.filter((name) => !["Nómina", "Otros ingresos", "Bizum recibido", "Devolución", "Traspaso interno", "Ahorro"].includes(name))
const form = ref({ date: todayIso.value, amount: "", text: "", category: "Restauración" })
const busy = ref(false)
const valid = computed(() => form.value.text.trim() && Number(String(form.value.amount).replace(",", ".")) > 0 && form.value.date)

async function save() {
  if (!valid.value || busy.value) return
  busy.value = true
  const ok = await addManualExpense({
    date: form.value.date,
    amount: Number(String(form.value.amount).replace(",", ".")),
    text: form.value.text.trim(),
    category: form.value.category,
  })
  busy.value = false
  if (ok) emit("done")
}
</script>

<template>
  <Card>
    <CardContent class="pt-6">
      <form class="grid gap-3 sm:grid-cols-2 lg:grid-cols-[9rem_8rem_1fr_12rem_auto]" @submit.prevent="save">
        <label class="grid gap-1 text-xs text-muted-foreground">
          Fecha
          <Input v-model="form.date" type="date" class="min-h-10" required />
        </label>
        <label class="grid gap-1 text-xs text-muted-foreground">
          Importe (€)
          <Input v-model="form.amount" type="number" min="0" step="0.01" class="min-h-10" placeholder="12,50" required />
        </label>
        <label class="grid gap-1 text-xs text-muted-foreground">
          Concepto
          <Input v-model="form.text" class="min-h-10" placeholder="Cena en efectivo" maxlength="120" required />
        </label>
        <label class="grid gap-1 text-xs text-muted-foreground">
          Categoría
          <select v-model="form.category" class="h-10 rounded-md border bg-background px-2 text-sm text-foreground">
            <option v-for="name in expenseCategories" :key="name" :value="name">{{ name }}</option>
          </select>
        </label>
        <div class="flex items-end gap-2">
          <Button type="submit" class="min-h-10" :disabled="!valid || busy">Añadir</Button>
          <Button type="button" variant="ghost" class="min-h-10" @click="emit('done')">Cerrar</Button>
        </div>
        <p class="text-xs text-muted-foreground sm:col-span-2 lg:col-span-5">Para gastos en efectivo o con otra tarjeta. Van a la cuenta «Manual»; la sincronización con BBVA no la toca.</p>
      </form>
    </CardContent>
  </Card>
</template>
