<script setup lang="ts">
import { computed, ref } from "vue"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { euroWhole } from "@/lib/money"
import { useFinance } from "@/lib/useFinance"

/** The one number the review is judged against: how much flexible spending per month (pay cycle). */
const { flexCap, allowance, cycleReview, saveFlexCap } = useFinance()
const editing = ref(false)
const draft = ref("")
const suggested = computed(() => cycleReview.value?.suggestedCap ?? null)

function start() {
  draft.value = String(flexCap.value ?? suggested.value ?? "")
  editing.value = true
}
async function save() {
  const value = Number(draft.value.replace(",", "."))
  await saveFlexCap(value > 0 ? value : null)
  editing.value = false
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
    <template v-if="!editing">
      <p v-if="flexCap" class="text-muted-foreground">
        Tope flexible <strong class="text-foreground tabular-nums">{{ euroWhole.format(flexCap) }}/mes</strong>
        <template v-if="allowance"> · <span class="tabular-nums">{{ euroWhole.format(allowance) }}</span>/semana</template>
      </p>
      <p v-else class="text-muted-foreground">
        Sin tope de gasto flexible.<template v-if="suggested"> Te sugiero <strong class="text-foreground">{{ euroWhole.format(suggested) }}/mes</strong> (tu mes típico −10 %).</template>
      </p>
      <Button v-if="!flexCap && suggested" size="sm" class="min-h-9" @click="saveFlexCap(suggested)">Usar {{ euroWhole.format(suggested) }}</Button>
      <Button size="sm" variant="ghost" class="min-h-9" @click="start">{{ flexCap ? "Cambiar" : "Poner otro" }}</Button>
    </template>
    <form v-else class="flex flex-wrap items-end gap-2" @submit.prevent="save">
      <label class="grid gap-1 text-xs text-muted-foreground">
        Tope de gasto flexible al mes (€)
        <Input v-model="draft" type="number" min="0" step="10" class="min-h-10 w-40" placeholder="Sin tope" autofocus />
      </label>
      <Button type="submit" size="sm" class="min-h-10">Guardar</Button>
      <Button type="button" size="sm" variant="ghost" class="min-h-10" @click="editing = false">Cancelar</Button>
      <p class="basis-full text-xs text-muted-foreground">Flexible = todo menos vivienda, suministros, recibos, suscripciones, seguros, traspasos y ahorro.</p>
    </form>
  </div>
</template>
