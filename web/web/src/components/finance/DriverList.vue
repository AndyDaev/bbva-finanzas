<script setup lang="ts">
import { computed } from "vue"
import { driverReason, euroWhole, type Driver } from "@/lib/money"
import { useFinance } from "@/lib/useFinance"
import DeltaNote from "./DeltaNote.vue"

/** What moved spending against the usual: per category, the gap and its "more times / pricier" reason. */
const props = defineProps<{ drivers: Driver[], limit?: number, rest?: number, baselineLabel: string }>()
const { categoryColors, openCategory } = useFinance()

const rows = computed(() => {
  const list = props.drivers.filter((d) => Math.abs(d.delta) >= 1).slice(0, props.limit ?? 3)
  const max = Math.max(...list.map((d) => Math.abs(d.delta)), 1)
  return list.map((d) => ({ ...d, width: (Math.abs(d.delta) / max) * 100, reason: driverReason(d) }))
})
</script>

<template>
  <ul v-if="rows.length" class="space-y-1">
    <li v-for="item in rows" :key="item.category">
      <button type="button" class="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-md px-1 py-2 text-left text-sm hover:bg-muted/60" @click="openCategory(item.category)">
        <span class="flex min-w-0 items-center gap-2">
          <span class="size-2.5 shrink-0 rounded-sm" :style="{ background: categoryColors.color(item.category) }" />
          <span class="truncate font-medium">{{ item.category }}</span>
        </span>
        <span class="text-right text-sm"><DeltaNote :delta="item.delta" /></span>
        <span class="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-1 pl-4.5">
          <span class="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-muted sm:w-40">
            <span class="bar-grow block h-full rounded-full" :class="item.delta > 0 ? 'bg-bad/80' : 'bg-good/80'" :style="{ width: `${Math.max(4, item.width)}%` }" />
          </span>
          <span class="min-w-0 text-xs text-muted-foreground">
            {{ euroWhole.format(Math.max(0, item.current)) }} vs {{ euroWhole.format(Math.max(0, item.baseline)) }} {{ baselineLabel }}<template v-if="item.reason"> · {{ item.reason }}</template>
          </span>
        </span>
      </button>
    </li>
    <li v-if="rest != null && Math.abs(rest) >= 1" class="flex justify-between px-1 pt-1 text-xs text-muted-foreground">
      <span>Resto de categorías</span>
      <DeltaNote :delta="rest" />
    </li>
  </ul>
  <p v-else class="text-sm text-muted-foreground">Nada se sale de lo habitual.</p>
</template>
