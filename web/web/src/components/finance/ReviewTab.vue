<script setup lang="ts">
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { labelMonth } from "@/lib/money"
import { useFinance } from "@/lib/useFinance"
import CycleReview from "./CycleReview.vue"
import FlexCapEditor from "./FlexCapEditor.vue"
import WeekReview from "./WeekReview.vue"

/** Review: a 2-minute weekly check and a month close, both judged against the flexible cap. */
const { reviewMode, pendingClose, cycleReview, openReview } = useFinance()
const monthName = (label: string) => labelMonth(label).replace(/ de \d{4}$/, "")
</script>

<template>
  <div class="flex flex-wrap items-center justify-between gap-3">
    <div class="flex gap-1.5" role="group" aria-label="Tipo de revisión">
      <button type="button" class="pill min-h-10 px-4 text-[0.82rem] font-medium" :aria-pressed="reviewMode === 'week'" @click="reviewMode = 'week'">Semana</button>
      <button type="button" class="pill min-h-10 px-4 text-[0.82rem] font-medium" :aria-pressed="reviewMode === 'cycle'" @click="reviewMode = 'cycle'">Cierre de mes</button>
    </div>
    <FlexCapEditor />
  </div>

  <Card v-if="pendingClose && !(reviewMode === 'cycle' && cycleReview?.cycle.label === pendingClose.label)" class="border-brand/40">
    <CardContent class="flex flex-wrap items-center justify-between gap-3 pt-6 text-sm">
      <p><span class="capitalize">{{ monthName(pendingClose.label) }}</span> ya terminó y no lo has cerrado. Son 2 minutos: qué pasó y qué cambias este mes.</p>
      <Button class="min-h-10" @click="openReview('cycle', pendingClose.label)">Cerrar {{ monthName(pendingClose.label) }}</Button>
    </CardContent>
  </Card>

  <WeekReview v-if="reviewMode === 'week'" />
  <CycleReview v-else-if="cycleReview" />
</template>
