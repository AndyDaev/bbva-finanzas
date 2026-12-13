<script setup lang="ts">
import { computed } from "vue"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { euro, euroWhole, formatDay } from "@/lib/money"
import { useFinance } from "@/lib/useFinance"
import CommitmentResults from "./CommitmentResults.vue"
import CountUp from "./CountUp.vue"
import DriverList from "./DriverList.vue"
import ReadingCard from "./ReadingCard.vue"

/** Weekly review: how this week's flexible spending went, why, and what is left of the month. */
const { weekReview, capLeft, openCommitments, todayIso, stepWeek, openMerchant } = useFinance()

const week = computed(() => weekReview.value)
const short = (iso: string) => formatDay(iso).slice(0, 5)
/** Allowance for the days lived so far (a week in progress is judged at its pace). */
const allowanceSoFar = computed(() => (week.value.allowance != null ? (week.value.allowance * Math.max(week.value.daysElapsed, 1)) / 7 : null))
const verdict = computed(() => {
  const w = week.value
  if (w.allowance == null) return null
  const limit = w.inProgress ? allowanceSoFar.value! : w.allowance
  const ratio = w.total / Math.max(w.allowance, 1)
  if (w.total <= limit * 0.9) return { tone: "good", icon: "✓", text: w.inProgress ? "Vas por debajo de tu ritmo" : "Semana dentro del tope", ratio }
  if (w.total <= limit * 1.05) return { tone: "warn", icon: "≈", text: w.inProgress ? "Vas justo a tu ritmo" : "Semana justa", ratio }
  return { tone: "bad", icon: "⚠", text: w.inProgress ? "Vas por encima de tu ritmo" : "Te pasaste esta semana", ratio }
})
const toneClass = (tone: string) => (tone === "good" ? "text-good" : tone === "bad" ? "text-bad" : "text-warn")
const maxDay = computed(() => Math.max(...week.value.byDay.map((d) => d.amount), week.value.allowance ? week.value.allowance / 7 : 0, 1))
const weekendShare = computed(() => {
  const total = week.value.total
  const weekend = week.value.byDay.filter((d) => d.weekend).reduce((sum, d) => sum + d.amount, 0)
  return total > 0 ? weekend / total : 0
})
const isCurrentWeek = computed(() => week.value.inProgress)
const canGoForward = computed(() => week.value.end < todayIso.value)
</script>

<template>
  <!-- Week navigation -->
  <div class="flex items-center gap-2">
    <button type="button" class="pill grid size-9 shrink-0 place-items-center" aria-label="Semana anterior" @click="stepWeek(-1)">‹</button>
    <p class="min-w-0 flex-1 text-center text-sm font-medium">
      {{ isCurrentWeek ? "Esta semana" : "Semana" }} · {{ short(week.start) }} – {{ short(week.end) }}
    </p>
    <button type="button" class="pill grid size-9 shrink-0 place-items-center disabled:opacity-30" :disabled="!canGoForward" aria-label="Semana siguiente" @click="stepWeek(1)">›</button>
  </div>

  <!-- Verdict -->
  <Card>
    <CardContent class="grid gap-6 pt-6 md:grid-cols-[1.1fr_1fr]">
      <div class="space-y-3">
        <p class="mono-label">Gasto flexible{{ week.inProgress ? ` · día ${week.daysElapsed} de 7` : "" }}</p>
        <p class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span class="text-[clamp(2.4rem,8vw,3.4rem)] leading-none font-semibold tracking-[-0.045em]"><CountUp :value="week.total" :format="(v: number) => euroWhole.format(v)" /></span>
          <span v-if="week.allowance" class="text-sm text-muted-foreground">de {{ euroWhole.format(week.allowance) }}</span>
        </p>
        <div v-if="week.allowance" class="relative h-3 rounded-full bg-muted" role="img" :aria-label="`${euroWhole.format(week.total)} de ${euroWhole.format(week.allowance)}`">
          <span class="bar-grow absolute inset-y-0 left-0 rounded-full" :class="verdict?.tone === 'bad' ? 'bg-bad' : verdict?.tone === 'warn' ? 'bg-warn' : 'bg-good'" :style="{ width: `${Math.min(100, Math.max(2, (verdict?.ratio ?? 0) * 100))}%` }" />
          <span v-if="week.inProgress && allowanceSoFar" class="absolute -inset-y-1 w-0.5 rounded bg-foreground" :style="{ left: `${Math.min(100, (allowanceSoFar / week.allowance) * 100)}%` }" title="Lo que te tocaba hasta hoy" />
        </div>
        <p v-if="verdict" class="text-sm font-medium" :class="toneClass(verdict.tone)"><span aria-hidden="true">{{ verdict.icon }}</span> {{ verdict.text }}</p>
        <p class="text-sm text-muted-foreground">
          <template v-if="week.typical != null">Tu semana media: <span class="tabular-nums">{{ euroWhole.format(week.typical) }}</span> (últimas {{ week.weeksCompared }}).</template>
          <template v-if="week.streak >= 2"> 🔥 {{ week.streak }} semanas seguidas dentro del tope.</template>
        </p>
      </div>

      <!-- Left in the month -->
      <div v-if="capLeft" class="space-y-2 rounded-xl border border-white/[0.06] p-4">
        <p class="mono-label">Lo que queda del mes</p>
        <p class="text-2xl font-semibold tabular-nums" :class="capLeft.remaining < 0 ? 'text-bad' : ''">
          {{ capLeft.remaining < 0 ? "−" : "" }}{{ euroWhole.format(Math.abs(capLeft.remaining)) }}
        </p>
        <p class="text-sm text-muted-foreground">
          <template v-if="capLeft.remaining >= 0">≈ <strong class="text-foreground tabular-nums">{{ euro.format(capLeft.perDay) }}/día</strong> durante {{ capLeft.days }} {{ capLeft.days === 1 ? "día" : "días" }}, hasta el {{ short(capLeft.cycle.to) }}.</template>
          <template v-else>Ya superas el tope del mes; {{ capLeft.days === 1 ? "queda 1 día" : `quedan ${capLeft.days} días` }}.</template>
        </p>
        <p class="text-xs text-muted-foreground">Llevas {{ euroWhole.format(capLeft.spent) }} flexibles desde el {{ short(capLeft.cycle.from) }}.</p>
      </div>
    </CardContent>
  </Card>

  <section class="grid gap-3 lg:grid-cols-2">
    <!-- Why -->
    <Card>
      <CardHeader>
        <CardTitle>Qué movió la semana</CardTitle>
        <CardDescription>Frente a tu semana media · más veces o más caro</CardDescription>
      </CardHeader>
      <CardContent>
        <DriverList :drivers="week.drivers" baseline-label="de media" />
      </CardContent>
    </Card>

    <!-- By day -->
    <Card>
      <CardHeader>
        <CardTitle>Por días</CardTitle>
        <CardDescription>
          El finde se llevó {{ Math.round(weekendShare * 100) }} % del gasto
          <template v-if="week.small.count"> · {{ week.small.count }} compras de menos de {{ week.small.threshold }} € ({{ euro.format(week.small.total) }})</template>
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div class="flex h-36 items-end gap-2" role="img" :aria-label="week.byDay.map((d) => `${d.label} ${euroWhole.format(d.amount)}`).join(', ')">
          <div v-for="day in week.byDay" :key="day.date" class="group flex h-full flex-1 flex-col items-center justify-end gap-1.5" :title="`${day.label} ${short(day.date)}: ${euro.format(day.amount)}`">
            <span class="text-[0.65rem] text-muted-foreground tabular-nums opacity-0 transition-opacity group-hover:opacity-100">{{ euroWhole.format(day.amount) }}</span>
            <span
              class="bar-grow w-full max-w-10 rounded-t-[4px]"
              :class="day.future ? 'bg-white/5' : ''"
              :style="{ height: `${day.amount > 0 ? Math.max(3, (day.amount / maxDay) * 100) : 1}%`, background: day.future ? undefined : 'var(--series-expense)' }"
            />
            <span class="text-xs capitalize" :class="day.weekend ? 'font-semibold' : 'text-muted-foreground'">{{ day.label }}</span>
          </div>
        </div>
        <table class="sr-only">
          <caption>Gasto flexible por día</caption>
          <tbody><tr v-for="day in week.byDay" :key="day.date"><th>{{ day.label }} {{ short(day.date) }}</th><td>{{ euro.format(day.amount) }}</td></tr></tbody>
        </table>
      </CardContent>
    </Card>
  </section>

  <section class="grid gap-3 lg:grid-cols-2">
    <Card>
      <CardHeader>
        <CardTitle>Las compras más grandes</CardTitle>
        <CardDescription v-if="week.lumpy.length">{{ week.lumpy.length }} {{ week.lumpy.length === 1 ? "es puntual" : "son puntuales" }} (100 € o más)</CardDescription>
      </CardHeader>
      <CardContent class="space-y-1">
        <button v-for="item in week.biggest" :key="`${item.date}-${item.name}-${item.amount}`" type="button" class="flex min-h-10 w-full items-center justify-between gap-3 border-t border-dashed border-white/10 pt-2 text-left text-sm first:border-0 first:pt-0" @click="openMerchant(item.name)">
          <span class="min-w-0">
            <span class="block truncate font-medium">{{ item.name }}</span>
            <span class="text-xs text-muted-foreground">{{ short(item.date) }} · {{ item.category }}<template v-if="item.lumpy"> · puntual</template></span>
          </span>
          <strong class="shrink-0 tabular-nums">{{ euro.format(item.amount) }}</strong>
        </button>
        <p v-if="!week.biggest.length" class="text-sm text-muted-foreground">Sin compras flexibles esta semana.</p>
      </CardContent>
    </Card>

    <Card v-if="openCommitments.length">
      <CardHeader>
        <CardTitle>Tus compromisos del mes</CardTitle>
        <CardDescription>Cómo vas a estas alturas</CardDescription>
      </CardHeader>
      <CardContent><CommitmentResults :results="openCommitments" /></CardContent>
    </Card>
  </section>

  <ReadingCard kind="week" />
</template>
