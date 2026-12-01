<template>
  <svg class="mood-face" :data-mood="mood" viewBox="0 0 32 32" aria-hidden="true" focusable="false"
    fill="none" stroke="var(--dn-ink-soft)" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    <path class="mood-face-base" d="M16 3C24 3 29.5 9.5 29.5 18S24 29 16 29 2.5 25.5 2.5 18 8 3 16 3Z" />
    <g fill="var(--dn-icon-coral)" opacity=".55" stroke="none">
      <ellipse cx="8" cy="18.5" rx="2.7" ry="1.6" />
      <ellipse cx="24" cy="18.5" rx="2.7" ry="1.6" />
    </g>
    <g v-if="mood === 'happy'">
      <path d="M7.5 14q2.5-5 5 0m7 0q2.5-5 5 0" />
      <path d="M11 18.5q5 7 10 0" />
    </g>
    <g v-else-if="mood === 'calm'">
      <path d="M7.5 14q3 3.5 6 0m5 0q3 3.5 6 0M12 21q4 3 8 0" />
    </g>
    <g v-else-if="mood === 'excited'">
      <path d="m10.5 7 .9 2.8 2.9.9-2.9 1-.9 2.8-1-2.8-2.8-1 2.8-.9Zm11 0 .9 2.8 2.9.9-2.9 1-.9 2.8-1-2.8-2.8-1 2.8-.9Z" fill="var(--dn-bg)" />
      <path d="M11.5 18.5h9c-.5 7-8.5 7-9 0Z" fill="var(--dn-icon-peach)" />
    </g>
    <g v-else-if="mood === 'tender'">
      <path d="M11 16.5 7.5 13C4.8 10.1 8.3 7.2 11 10c2.7-2.8 6.2.1 3.5 3Zm10 0L17.5 13C14.8 10.1 18.3 7.2 21 10c2.7-2.8 6.2.1 3.5 3Z" fill="var(--dn-icon-rose)" />
      <path d="M11 20q5 6 10 0" />
    </g>
    <g v-else-if="mood === 'sad'">
      <path d="M7.5 14q3 0 5-3m7 0q2 3 5 3M11.5 23q4.5-5 9 0" />
      <path d="M8.5 16q-4 5 0 5 4 0 0-5Z" fill="var(--dn-icon-sky)" stroke-width="1.2" />
    </g>
    <g v-else-if="mood === 'angry'">
      <path d="M7.5 11q3 0 5.5 2.5m6 0q2.5-2.5 5.5-2.5M12 22q4-4 8 0" />
      <path d="M11 14.5v1m10-1v1" stroke-width="3" />
    </g>
    <g v-else-if="mood === 'afraid'">
      <path d="M7.5 9.5q2-3 5-2m7 0q3-1 5 2" />
      <path d="M10.5 13.5v2m11-2v2" stroke-width="2.8" />
      <ellipse cx="16" cy="21" rx="2" ry="2.6" fill="var(--dn-bg)" />
    </g>
    <g v-else-if="mood === 'ashamed'">
      <path d="M7.5 13q2.5 2 5 1m7 0q2.5 1 5-1m-13 2v1m11-1v1M14 23q2-1 4 0" />
      <path d="m6.8 19 1-1.7m1.1 2.1 1-1.7m12.2 1.7 1-1.7m1.1 2.1 1-1.7" stroke="var(--dn-accent-ink)" stroke-width="1" />
    </g>
  </svg>
</template>

<script setup lang="ts">
import type { MoodId } from '~/functions/src/moods'
defineProps<{ mood: MoodId }>()
</script>

<style scoped>
.mood-face { display: block; width: 1.4rem; height: 1.4rem; flex: none; }
.mood-face[data-mood="happy"] { --face-tone: var(--dn-icon-honey); }
.mood-face[data-mood="calm"] { --face-tone: var(--dn-icon-mint); }
.mood-face[data-mood="excited"] { --face-tone: var(--dn-icon-peach); }
.mood-face[data-mood="tender"] { --face-tone: var(--dn-icon-rose); }
.mood-face[data-mood="sad"] { --face-tone: var(--dn-icon-sky); }
.mood-face[data-mood="angry"] { --face-tone: var(--dn-icon-coral); }
.mood-face[data-mood="afraid"] { --face-tone: var(--dn-icon-periwinkle); }
.mood-face[data-mood="ashamed"] { --face-tone: var(--dn-icon-lilac); }
.mood-face-base {
  fill: color-mix(in srgb, var(--face-tone) 32%, var(--dn-bg));
  stroke: color-mix(in srgb, var(--face-tone) 75%, var(--dn-ink-soft));
  stroke-width: 1.2;
}
</style>
