<template>
  <header class="dn-auth-intro">
    <DuoNestIcon :name="icon" tile />
    <div>
      <h1>{{ title }}</h1>
      <p v-if="description">{{ description }}</p>
    </div>
  </header>
</template>

<script setup lang="ts">
defineProps<{ title: string; description?: string; icon: string }>()
</script>
