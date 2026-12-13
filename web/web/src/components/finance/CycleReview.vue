<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { euro, euroWhole, formatDay, labelMonth, type Commitment } from "@/lib/money"
import { useFinance } from "@/lib/useFinance"
import CommitmentResults from "./CommitmentResults.vue"
import CountUp from "./CountUp.vue"
import DeltaNote from "./DeltaNote.vue"
import DriverList from "./DriverList.vue"
import ReadingCard from "./ReadingCard.vue"

/** Month (pay cycle) close: verdict, why, which weeks, last month's commitments, next month's. */
const { cycleReview, cycleRanges, reviewedCycles, commitments, flexCap, stepCycle, closeCycle, openMerchant } = useFinance()

const review = computed(() => cycleReview.value!)
const short = (iso: string) => formatDay(iso).slice(0, 5)
const monthName = (label: string) => labelMonth(label).replace(/ de \d{4}$/, "")
const capitalized = (text: string) => text.charAt(0).toLocaleUpperCase("es") + text.slice(1)
const nextLabel = computed(() => review.value.suggestions[0]?.period ?? "")
const reviewed = computed(() => reviewedCycles.value.includes(review.value.cycle.label))
const isFirst = computed(() => cycleRanges.value[0]?.label === review.value.cycle.label)
const isLast = computed(() => cycleRanges.value[cycleRanges.value.length - 1]?.label === review.value.cycle.label)

const verdict = computed(() => {
  const r = review.value
  const reference = r.cap ?? r.baseline
  if (reference == null) return null
  const projected = r.open ? (r.total / Math.max(1, elapsedDays.value)) * r.days : r.total
  const gap = projected - reference
  const versus = r.cap != null ? "tu tope" : "tu media"
  if (gap <= 0) return { tone: "good", icon: "✓", text: r.open ? `Vas camino de quedarte ${euroWhole.format(-gap)} por debajo de ${versus}` : `${euroWhole.format(-gap)} por debajo de ${versus}` }
  return { tone: "bad", icon: "⚠", text: r.open ? `Vas camino de pasarte ${euroWhole.format(gap)} de ${versus}` : `Te pasaste ${euroWhole.format(gap)} de ${versus}` }
})
const elapsedDays = computed(() => {
  const r = review.value
  const today = new Date()
  const from = new Date(`${r.cycle.from}T12:00:00`)
  return Math.min(r.days, Math.max(1, Math.round((today.valueOf() - from.valueOf()) / 86_400_000) + 1))
})
const maxWeek = computed(() => Math.max(...review.value.weeks.map((w) => Math.max(w.total, w.allowance ?? 0)), 1))

// ── Commitments for the next cycle ──
const existingNext = computed(() => commitments.value.filter((item) => item.period === nextLabel.value))
const picked = ref<Commitment[]>([])
const custom = ref("")
const nextCap = ref("")
watch(
  () => [review.value.cycle.label, existingNext.value.length] as const,
  () => {
    picked.value = existingNext.value.map((item) => ({ ...item }))
    nextCap.value = String(flexCap.value ?? review.value.suggestedCap ?? "")
  },
  { immediate: true },
)
const sameCommitment = (a: Commitment, b: Commitment) => a.kind === b.kind && a.category === b.category && a.text === b.text
const isPicked = (item: Commitment) => picked.value.some((p) => sameCommitment(p, item))
function toggle(item: Commitment) {
  if (isPicked(item)) picked.value = picked.value.filter((p) => !sameCommitment(p, item))
  else if (picked.value.length < 3) picked.value = [...picked.value, item]
}
function addCustom() {
  const text = custom.value.trim()
  if (!text || picked.value.length >= 3) return
  picked.value = [...picked.value, { id: "", period: nextLabel.value, kind: "custom", category: null, target: null, text }]
  custom.value = ""
}
const options = computed(() => {
  const list = [...review.value.suggestions]
  for (const item of picked.value) if (!list.some((s) => sameCommitment(s, item))) list.push(item)
  return list
})
async function save() {
  const cap = Number(nextCap.value.replace(",", "."))
  await closeCycle({
    period: nextLabel.value,
    items: picked.value,
    reviewed: review.value.open ? undefined : review.value.cycle.label,
    flexCap: cap > 0 ? Math.round(cap) : null,
  })
}
</script>

<template>
  <div class="flex items-center gap-2">
    <button type="button" class="pill grid size-9 shrink-0 place-items-center disabled:opacity-30" :disabled="isFirst" aria-label="Mes anterior" @click="stepCycle(-1)">‹</button>
    <p class="min-w-0 flex-1 text-center text-sm font-medium">
      {{ capitalized(monthName(review.cycle.label)) }} · {{ short(review.cycle.from) }} – {{ short(review.cycle.to) }}
      <span v-if="review.open" class="normal-case text-muted-foreground">(en curso)</span>
      <span v-else-if="reviewed" class="normal-case text-good">✓ cerrado</span>
    </p>
    <button type="button" class="pill grid size-9 shrink-0 place-items-center disabled:opacity-30" :disabled="isLast" aria-label="Mes siguiente" @click="stepCycle(1)">›</button>
  </div>

  <!-- Verdict -->
  <Card>
    <CardContent class="grid gap-6 pt-6 md:grid-cols-[1.1fr_1fr]">
      <div class="space-y-3">
        <p class="mono-label">Gasto flexible del mes</p>
        <p class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span class="text-[clamp(2.4rem,8vw,3.4rem)] leading-none font-semibold tracking-[-0.045em]"><CountUp :value="review.total" :format="(v: number) => euroWhole.format(v)" /></span>
          <span v-if="review.cap" class="text-sm text-muted-foreground">de {{ euroWhole.format(review.cap) }}</span>
        </p>
        <p v-if="verdict" class="text-sm font-medium" :class="verdict.tone === 'good' ? 'text-good' : 'text-bad'"><span aria-hidden="true">{{ verdict.icon }}</span> {{ verdict.text }}</p>
        <p v-if="review.baseline != null" class="text-sm text-muted-foreground">
          Media de los {{ review.cyclesCompared }} meses anteriores: <span class="tabular-nums">{{ euroWhole.format(review.baseline) }}</span>
          · <DeltaNote :delta="review.total - review.baseline" />
        </p>
      </div>
      <div v-if="review.fixedChanges.length" class="space-y-2 rounded-xl border border-white/[0.06] p-4">
        <p class="mono-label">Fijos que cambian (aparte del flexible)</p>
        <button v-for="item in review.fixedChanges" :key="item.key" type="button" class="flex w-full items-center justify-between gap-3 text-left text-sm hover:bg-muted/40" @click="openMerchant(item.name)">
          <span class="min-w-0 truncate">{{ item.name }} <span class="text-xs text-muted-foreground">· {{ item.status === "new" ? "nuevo" : `antes ${euro.format(item.previousAmount)}` }}</span></span>
          <span class="shrink-0 tabular-nums">{{ euro.format(item.amount) }}/{{ item.cadence === "yearly" ? "año" : "mes" }}</span>
        </button>
      </div>
    </CardContent>
  </Card>

  <section class="grid gap-3 lg:grid-cols-2">
    <Card>
      <CardHeader>
        <CardTitle>Por qué</CardTitle>
        <CardDescription>Categorías frente a tu media de meses anteriores · más veces o más caro</CardDescription>
      </CardHeader>
      <CardContent class="space-y-3">
        <DriverList :drivers="review.drivers" :limit="5" :rest="review.rest" baseline-label="de media" />
        <div v-if="review.lumpy.length" class="border-t border-dashed border-white/10 pt-3 text-sm">
          <p class="mono-label pb-1">Compras puntuales (100 € o más)</p>
          <p v-for="item in review.lumpy" :key="`${item.date}-${item.name}`" class="flex justify-between gap-3">
            <span class="truncate">{{ item.name }} <span class="text-xs text-muted-foreground">· {{ short(item.date) }}</span></span>
            <span class="tabular-nums">{{ euro.format(item.amount) }}</span>
          </p>
        </div>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle>Semana a semana</CardTitle>
        <CardDescription v-if="review.cap">La raya marca lo que te tocaba cada semana</CardDescription>
        <CardDescription v-else>Pon un tope para ver qué semanas se pasaron</CardDescription>
      </CardHeader>
      <CardContent>
        <ul class="space-y-2.5">
          <li v-for="week in review.weeks" :key="week.start" class="grid grid-cols-[5.5rem_1fr_auto] items-center gap-3 text-sm" :title="`${short(week.start)} – ${short(week.end)}: ${euro.format(week.total)}${week.allowance ? ` de ${euro.format(week.allowance)}` : ''}`">
            <span class="text-xs text-muted-foreground tabular-nums">{{ short(week.start) }}–{{ short(week.end) }}</span>
            <span class="relative h-2.5 rounded-full bg-muted">
              <span class="bar-grow absolute inset-y-0 left-0 rounded-full" :class="week.allowance != null && week.total > week.allowance ? 'bg-bad' : 'bg-[var(--series-expense)]'" :style="{ width: `${Math.max(2, (Math.max(0, week.total) / maxWeek) * 100)}%` }" />
              <span v-if="week.allowance" class="absolute -inset-y-1 w-0.5 rounded bg-foreground" :style="{ left: `${(week.allowance / maxWeek) * 100}%` }" />
            </span>
            <span class="tabular-nums">
              {{ euroWhole.format(week.total) }}
              <span v-if="week.allowance != null && week.total > week.allowance" class="text-xs text-bad" aria-label="por encima">⚠</span>
            </span>
          </li>
        </ul>
      </CardContent>
    </Card>
  </section>

  <Card v-if="review.commitments.length">
    <CardHeader>
      <CardTitle>Lo que te propusiste para {{ monthName(review.cycle.label) }}</CardTitle>
    </CardHeader>
    <CardContent><CommitmentResults :results="review.commitments" /></CardContent>
  </Card>

  <ReadingCard kind="cycle" />

  <!-- Close: choose 1–2 commitments and the cap for the next cycle -->
  <Card class="border-foreground/20">
    <CardHeader>
      <p class="mono-label">{{ review.open ? "Para el mes que viene" : reviewed ? "Mes cerrado" : "Cierra el mes" }}</p>
      <CardTitle class="text-xl">Compromisos para {{ monthName(nextLabel) }}</CardTitle>
      <CardDescription>Elige 1 o 2. La revisión semanal te dirá cómo vas.</CardDescription>
    </CardHeader>
    <CardContent class="space-y-4">
      <div class="flex flex-wrap gap-2">
        <button
          v-for="item in options"
          :key="`${item.kind}-${item.category}-${item.text}`"
          type="button"
          class="pill min-h-10 px-3.5 text-left text-sm"
          :aria-pressed="isPicked(item)"
          @click="toggle(item)"
        >
          {{ isPicked(item) ? "✓ " : "" }}{{ item.text }}
        </button>
        <p v-if="!options.length" class="text-sm text-muted-foreground">Sin sugerencias este mes: escribe el tuyo.</p>
      </div>
      <form class="flex flex-wrap items-end gap-2" @submit.prevent="addCustom">
        <label class="grid min-w-[14rem] flex-1 gap-1 text-xs text-muted-foreground">
          Otro compromiso
          <Input v-model="custom" class="min-h-10" placeholder="p. ej. Cocinar los domingos para la semana" maxlength="140" />
        </label>
        <Button type="submit" variant="outline" class="min-h-10" :disabled="!custom.trim() || picked.length >= 3">Añadir</Button>
      </form>
      <label class="grid w-fit gap-1 text-xs text-muted-foreground">
        Tope flexible para {{ monthName(nextLabel) }} (€)<template v-if="review.suggestedCap"> · sugerido {{ euroWhole.format(review.suggestedCap) }}</template>
        <Input v-model="nextCap" type="number" min="0" step="10" class="min-h-10 w-40" placeholder="Sin tope" />
      </label>
      <Button class="min-h-11" @click="save">{{ review.open ? "Guardar compromisos" : reviewed ? "Actualizar" : "Cerrar el mes" }}</Button>
    </CardContent>
  </Card>
</template>
