<script setup lang="ts">
import type { CommitmentResult } from "@/lib/money"

defineProps<{ results: CommitmentResult[] }>()

const LABEL: Record<CommitmentResult["status"], { icon: string, text: string, tone: string }> = {
  met: { icon: "✓", text: "Cumplido", tone: "text-good" },
  missed: { icon: "✕", text: "No cumplido", tone: "text-bad" },
  on_track: { icon: "✓", text: "Vas bien", tone: "text-good" },
  at_risk: { icon: "⚠", text: "En riesgo", tone: "text-warn" },
  manual: { icon: "•", text: "Tú decides", tone: "text-muted-foreground" },
}
</script>

<template>
  <ul class="divide-y divide-dashed divide-white/10 text-sm">
    <li v-for="item in results" :key="item.commitment.id" class="flex items-start justify-between gap-3 py-2">
      <span class="min-w-0">
        <span class="block font-medium">{{ item.commitment.text }}</span>
        <span class="text-xs text-muted-foreground tabular-nums">{{ item.note }}</span>
      </span>
      <span class="shrink-0 text-xs font-medium" :class="LABEL[item.status].tone">
        <span aria-hidden="true">{{ LABEL[item.status].icon }}</span> {{ LABEL[item.status].text }}
      </span>
    </li>
  </ul>
</template>
