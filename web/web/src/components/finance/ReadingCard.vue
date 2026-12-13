<script setup lang="ts">
import { computed } from "vue"
import { SparklesIcon } from "@lucide/vue"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { euroWhole } from "@/lib/money"
import { useFinance } from "@/lib/useFinance"

/** Optional reading written by Claude from the review's totals (never the movements). */
const props = defineProps<{ kind: "week" | "cycle" }>()
const { readings, readingBusy, askReading, reviewKey } = useFinance()
const reading = computed(() => readings.value[reviewKey(props.kind)] ?? null)
</script>

<template>
  <Card>
    <CardContent class="space-y-3 pt-6">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="mono-label flex items-center gap-1.5"><SparklesIcon class="size-3.5" aria-hidden="true" />Lectura de Claude</p>
        <Button v-if="!reading" size="sm" variant="outline" class="min-h-9" :disabled="readingBusy" @click="askReading(kind)">
          {{ readingBusy ? "Pensando…" : "Pedir lectura" }}
        </Button>
        <Button v-else size="sm" variant="ghost" class="min-h-9" :disabled="readingBusy" @click="askReading(kind, true)">{{ readingBusy ? "Pensando…" : "Rehacer" }}</Button>
      </div>
      <template v-if="reading">
        <p class="text-sm leading-relaxed">{{ reading.lectura }}</p>
        <ol class="list-decimal space-y-1 pl-4 text-sm">
          <li v-for="item in reading.sugerencias" :key="item.texto">
            {{ item.texto }}<span v-if="item.ahorroEstimado" class="text-muted-foreground"> · ~{{ euroWhole.format(item.ahorroEstimado) }}/mes</span>
          </li>
        </ol>
      </template>
      <p v-else class="text-xs text-muted-foreground">Envía solo los totales por categoría de esta revisión (no tus movimientos). Cuesta menos de un céntimo.</p>
    </CardContent>
  </Card>
</template>
