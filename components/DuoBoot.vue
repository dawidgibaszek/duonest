<template>
  <div class="dn-boot">
    <!-- Match the pre-JavaScript version in spa-loading-template.html. -->
    <div class="dn-boot-brand" role="status" :aria-label="label">
      <div class="dn-boot-mark" aria-hidden="true">
        <img src="/logo.svg" alt="" width="128" height="128">
        <span class="dn-boot-heart"></span>
      </div>
      <span class="dn-boot-name">DuoNest</span>
      <span class="dn-boot-dots" aria-hidden="true"><i></i><i></i><i></i></span>
    </div>
    <slot />
  </div>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ label?: string }>(), { label: 'Ładowanie DuoNest' })
</script>
