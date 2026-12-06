<script setup lang="ts">
import { keyOutline, shieldCheckmarkOutline } from 'ionicons/icons'
import {
  approveRecovery, locationHistoryKeyAvailable, locationRecoveryStatus, prepareRecovery, requestRecovery,
  restoreRecovery, saveRecovery
} from '~/composables/useDuoLocationSharing'

const props = defineProps<{ uid: string; pid: string }>()
const emit = defineEmits<{ changed: [] }>()
const pair = () => ({ uid: props.uid, pid: props.pid })
const status = shallowRef<Awaited<ReturnType<typeof locationRecoveryStatus>>>()
const draft = shallowRef<Awaited<ReturnType<typeof prepareRecovery>>>()
const request = shallowRef<Awaited<ReturnType<typeof requestRecovery>>>()
const code = ref('')
const peerCode = ref('')
const hasKey = ref(false)
const busy = ref(false)
const feedback = ref('')
let active = true
const comparison = (id: string) => id.slice(0, 8).toUpperCase()

onBeforeUnmount(() => {
  active = false
  draft.value = undefined
  request.value = undefined
  code.value = ''
})

async function run(operation: () => Promise<void>, error = 'Nie udało się wykonać tej czynności. Spróbuj ponownie.') {
  if (busy.value) return
  busy.value = true
  feedback.value = ''
  try { await operation() } catch { if (active) feedback.value = error }
  finally { if (active) busy.value = false }
}

async function refresh() {
  const [next, available] = await Promise.all([locationRecoveryStatus(pair()), locationHistoryKeyAvailable(props.uid)])
  if (!active) return
  status.value = next
  hasKey.value = available
}

async function prepare() {
  const next = await prepareRecovery(pair())
  if (active) draft.value = next
}

async function save() {
  if (!draft.value) return
  await saveRecovery(pair(), draft.value)
  draft.value = undefined
  await refresh()
  if (active) feedback.value = 'Kopia klucza jest gotowa.'
}

async function start() {
  const next = await requestRecovery(pair())
  if (active) request.value = next
}

async function approve() {
  const incoming = status.value?.incoming
  if (!incoming || peerCode.value.trim().toUpperCase() !== comparison(incoming.id)) return
  await approveRecovery(pair(), incoming)
  peerCode.value = ''
  await refresh()
  if (active) {
    feedback.value = 'Prośba zatwierdzona. Właściciel może dokończyć odzyskiwanie na nowym telefonie.'
    emit('changed')
  }
}

async function restore() {
  if (!request.value) return
  const restored = await restoreRecovery(pair(), request.value, code.value.trim())
  if (!active) return
  if (!restored) {
    feedback.value = 'Prośba nadal oczekuje na zatwierdzenie.'
    return
  }
  request.value = undefined
  code.value = ''
  await refresh()
  if (active) feedback.value = 'Klucz odzyskany. Zsynchronizowane podróże możesz otworzyć w Historii.'
}

onMounted(() => void run(async () => {
  await refresh()
  if (active && status.value?.canConfigure && !status.value.configured) await prepare()
}))
</script>

<template>
  <section class="recovery" :aria-busy="busy">
    <header class="recovery-intro">
      <span class="recovery-badge"><ion-icon :icon="keyOutline" aria-hidden="true" /></span>
      <div>
        <h3>Kopia klucza historii</h3>
        <p>Po utracie telefonu potrzebujesz zapisanego kodu oraz zgody sparowanej osoby.</p>
      </div>
    </header>
    <p v-if="feedback" class="recovery-feedback" role="status">{{ feedback }}</p>
    <section v-if="draft" class="recovery-step">
      <h3>Zapisz kod odzyskiwania</h3>
      <p>Zapisz go w bezpiecznym miejscu poza tym telefonem. Po zatwierdzeniu kod zniknie i aplikacja nie wyświetli go ponownie.</p>
      <code class="recovery-code">{{ draft.code }}</code>
      <button type="button" class="dn-button-primary" :disabled="busy" @click="run(save)">Mam zapisany kod</button>
    </section>
    <template v-else-if="status">
      <section v-if="status.configured && hasKey" class="recovery-step">
        <h3>Odzyskiwanie skonfigurowane</h3>
        <p>Na nowym telefonie potrzebujesz tego samego konta, zapisanego kodu i zgody obecnej sparowanej osoby.</p>
      </section>
      <template v-else-if="status.configured">
        <button v-if="!request" type="button" class="dn-button-primary" :disabled="busy" @click="run(start)">Poproś o zgodę na odzyskanie</button>
        <form v-else class="recovery-step" @submit.prevent="run(restore, 'Sprawdź kod odzyskiwania. Jeśli prośba wygasła, wyślij nową.')">
          <h3>Prośba wysłana</h3>
          <p>Podaj drugiej osobie kod prośby. Jest ważny przez 15 minut.</p>
          <code class="recovery-code recovery-code-short">{{ comparison(request.id) }}</code>
          <label>Kod odzyskiwania
            <input v-model="code" type="password" maxlength="43" autocomplete="off" spellcheck="false">
          </label>
          <button type="submit" class="dn-button-primary" :disabled="busy || code.trim().length !== 43">Odzyskaj klucz</button>
          <button type="button" class="dn-button-secondary" :disabled="busy" @click="request = undefined; code = ''">Wróć do prośby</button>
        </form>
      </template>
      <button v-else-if="status.canConfigure" type="button" class="dn-button-primary" :disabled="busy" @click="run(prepare)">Przygotuj kod</button>
      <p v-else>Aby przygotować kopię klucza, najpierw potwierdź kod udostępniania z drugą osobą w ustawieniach szyfrowania.</p>
      <form v-if="status.incoming" class="recovery-step recovery-approval" @submit.prevent="run(approve)">
        <h3><ion-icon :icon="shieldCheckmarkOutline" aria-hidden="true" /> Prośba od drugiej osoby</h3>
        <p>Wpisz kod z ekranu nowego telefonu osoby, która odzyskuje swoją historię.</p>
        <label>Kod prośby
          <input v-model="peerCode" maxlength="8" autocomplete="off" spellcheck="false">
        </label>
        <button type="submit" class="dn-button-primary" :disabled="busy || peerCode.trim().toUpperCase() !== comparison(status.incoming.id)">
          Zatwierdź odzyskiwanie
        </button>
      </form>
    </template>
    <button v-if="!draft" type="button" class="dn-button-secondary" :disabled="busy" @click="run(refresh)">Sprawdź stan</button>
  </section>
</template>

<style scoped>
.recovery { display: grid; justify-items: start; gap: 14px; color: var(--dn-ink); }
.recovery-intro { display: flex; width: 100%; align-items: center; gap: 14px; padding: 16px; border: 1px solid var(--dn-line); border-radius: 22px; background: var(--dn-canvas); }
.recovery-badge { display: grid; flex: 0 0 44px; height: 44px; place-items: center; border-radius: 50%; background: var(--dn-ink); color: var(--dn-bg); font-size: 20px; }
.recovery h3 { margin: 0 0 4px; font: 600 1.2rem/1.2 var(--dn-serif); }
.recovery p { margin: 0; color: var(--dn-muted); font-size: .88rem; line-height: 1.45; }
.recovery-step { display: grid; justify-items: start; gap: 10px; width: 100%; padding: 14px; border: 1px solid var(--dn-line); border-radius: 17px; }
.recovery-code { display: block; width: 100%; padding: 1rem; border-radius: 12px; background: var(--dn-cream); color: var(--dn-cream-ink); font-family: monospace; overflow-wrap: anywhere; user-select: all; }
.recovery-code-short { width: auto; font-size: 1.15rem; letter-spacing: .12em; }
.recovery form { display: grid; justify-items: start; gap: .75rem; width: 100%; }
.recovery label { display: grid; gap: .25rem; width: 100%; }
.recovery input { width: min(100%, 24rem); min-height: 44px; padding: .5rem; border: 1px solid var(--dn-line); border-radius: 8px; color: var(--dn-ink); background: var(--dn-canvas); }
.recovery button { min-height: 44px; }
.recovery-approval h3 { display: flex; align-items: center; gap: 8px; }
.recovery .recovery-feedback { width: 100%; padding: 10px 12px; border-radius: 12px; background: var(--dn-canvas); }
.recovery .dn-button-primary { --dn-button-surface: var(--dn-ink); --dn-button-ink: var(--dn-bg); }
.recovery .dn-button-secondary { --dn-button-surface: var(--dn-bg); border: 1px solid var(--dn-line); }
</style>
