<template>
  <section
    v-if="playback"
    class="dn-card music-activity-card"
    :class="{ 'is-preview': isPreview, 'music-activity-card--compact': compact }"
  >
    <!-- Header Row -->
    <div class="card-header-row">
      <div class="header-left">
        <h3 v-if="compact" class="music-widget-title"><DuoNestIcon name="music" tile />Muzyka</h3>
        <slot v-else name="heading">
          <span class="section-badge">
            <DuoMusicLogo :service="currentService" size="xs" />
            <span>{{ isSelf ? 'TWOJA MUZYKA' : `MUZYKA · ${partnerDisplayName}` }}</span>
          </span>
        </slot>
        <h4 class="card-title">{{ titleText }}</h4>
      </div>

      <!-- Live / Idle Status Pill with Animated Equalizer -->
      <span v-if="playback.is_playing" class="music-status-tag is-live">
        <span class="live-eq" aria-hidden="true">
          <span class="eq-col col-1"></span>
          <span class="eq-col col-2"></span>
          <span class="eq-col col-3"></span>
        </span>
        <span>TERAZ GRA</span>
      </span>
      <span v-else class="music-status-tag is-idle">
        <ion-icon :icon="ioniconsTimeOutline" class="idle-icon" />
        <span>OSTATNIO</span>
      </span>
    </div>

    <!-- Inner Player Surface matching DuoNest design language -->
    <div class="music-player-surface">
      <!-- Main Track Row: Cover + Meta -->
      <div class="player-main-row">
        <!-- Album Cover -->
        <div class="music-cover-wrap">
          <img
            v-if="coverUrl && !hasCoverError"
            :src="coverUrl"
            :alt="playback.track_name || 'Okładka albumu'"
            class="music-cover-img"
            @error="hasCoverError = true"
          />
          <div v-else class="music-cover-fallback">
            <ion-icon :icon="ioniconsMusicalNotes" class="fallback-note-icon" />
          </div>

          <!-- Subtle animated playing badge overlay -->
          <div v-if="playback.is_playing" class="cover-playing-indicator" title="Odtwarzanie na żywo">
            <span class="playing-pulse-dot"></span>
          </div>
        </div>

        <!-- Track Metadata -->
        <div class="music-track-meta">
          <strong class="track-name" :title="playback.track_name">
            {{ playback.track_name || 'Nieznany utwór' }}
          </strong>

          <span class="artist-name" :title="playback.artist_name">
            {{ playback.artist_name || 'Nieznany wykonawca' }}
          </span>

          <span
            v-if="playback.album_name && playback.album_name !== playback.track_name"
            class="album-name"
            :title="playback.album_name"
          >
            {{ playback.album_name }}
          </span>
        </div>
      </div>

      <!-- Live Progress Bar -->
      <div v-if="playback.is_playing && (trackDurationMs !== null || currentProgress !== null || detectedElapsed !== null)" class="music-progress">
        <div
          v-if="trackDurationMs !== null"
          class="music-progress-track"
          :class="{ 'music-progress-track--minimum': currentProgress === null }"
          :aria-hidden="progressPercent === null ? true : undefined"
          :role="progressPercent !== null ? 'progressbar' : undefined"
          :aria-label="progressPercent === null ? undefined : currentProgress === null ? 'Minimalny postęp od wykrycia' : 'Szacowany postęp utworu'"
          :aria-valuenow="progressPercent !== null ? Math.round(progressPercent) : undefined"
        >
          <div
            v-if="progressPercent !== null"
            class="music-progress-fill"
            :style="{ width: `${progressPercent}%` }"
          ></div>
        </div>
        <div class="music-progress-times">
          <span v-if="currentProgress !== null" :aria-label="`Szacowany czas odtwarzania ${formatTime(currentProgress)}`">≈ {{ formatTime(currentProgress) }}</span>
          <span v-else-if="detectedElapsed !== null">Od wykrycia {{ formatTime(detectedElapsed) }}</span>
          <span class="music-progress-duration" :aria-label="trackDurationMs !== null ? `Długość utworu ${formatTime(trackDurationMs)}` : 'Długość utworu nieznana'">
            {{ trackDurationMs !== null ? formatTime(trackDurationMs) : '-' }}
          </span>
        </div>
      </div>

      <!-- Action Button to open in streaming service -->
      <div class="player-action-row">
        <a
          v-if="targetTrackUrl"
          :href="targetTrackUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="music-open-btn"
        >
          <DuoMusicLogo :service="currentService" size="xs" />
          <span>{{ serviceMeta.open }}</span>
          <ion-icon :icon="ioniconsOpenOutline" class="open-icon" />
        </a>
        <span v-else-if="isPreview && !compact" class="music-preview-pill">
          <ion-icon :icon="ioniconsEyeOutline" />
          <span>Podgląd aktywności dla {{ partnerDopelniacz.toLowerCase() }}</span>
        </span>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import type { MusicPlayback } from '~/composables/useMusic'
import DuoMusicLogo from '~/components/DuoMusicLogo.vue'
import { useDuoState } from '~/composables/useDuoState'
import { conjugateVerbPast3rd } from '~/composables/duo/useGrammar'
import { httpUrl } from '~/functions/src/httpUrl'

const { partnerDopelniacz, partnerDisplayName, partnerGrammar, userGrammar, formatUserVerb } = useDuoState()

const props = withDefaults(
  defineProps<{
    playback?: MusicPlayback | null
    userName?: string
    isPreview?: boolean
    compact?: boolean
    service?: string | null
  }>(),
  {
    playback: null,
      isPreview: false,
    compact: false,
    service: null
  }
)

const currentService = computed(() => {
  return props.playback?.music_service || props.service || 'spotify'
})

const serviceMeta = computed(() => {
  const s = currentService.value
  if (s === 'apple_music') {
    return {
      badge: 'APPLE MUSIC',
      open: 'Posłuchaj w Apple Music'
    }
  }
  if (s === 'youtube_music') {
    return {
      badge: 'YT MUSIC',
      open: 'Posłuchaj w YouTube Music'
    }
  }
  if (s === 'tidal') {
    return {
      badge: 'TIDAL',
      open: 'Posłuchaj w Tidal'
    }
  }
  if (s === 'lastfm') {
    return {
      badge: 'LAST.FM',
      open: 'Zobacz w Last.fm'
    }
  }
  return {
    badge: 'SPOTIFY',
    open: 'Posłuchaj w Spotify'
  }
})

const coverUrl = computed(() => httpUrl(props.playback?.album_image_url))
const targetTrackUrl = computed(() => {
  const url = httpUrl(props.playback?.track_url)
  if (url) return url
  const track = props.playback?.track_name || ''
  const artist = props.playback?.artist_name || ''
  const query = encodeURIComponent(`${track} ${artist}`)
  const s = currentService.value
  if (s === 'apple_music') return `https://music.apple.com/search?term=${query}`
  if (s === 'youtube_music') return `https://music.youtube.com/search?q=${query}`
  if (s === 'tidal') return `https://listen.tidal.com/search?q=${query}`
  if (s === 'lastfm') return `https://www.last.fm/search?q=${query}`
  return `https://open.spotify.com/search/${query}`
})

const hasCoverError = ref(false)
const currentTimeMs = ref(0)
let clockTimer: ReturnType<typeof setInterval> | null = null

watch(() => props.playback?.album_image_url, () => { hasCoverError.value = false })

const isSelf = computed(() => {
  const name = props.userName?.trim().toLowerCase()
  return name === 'ty' || props.isPreview
})

const titleText = computed(() => {
  const isPlaying = props.playback?.is_playing
  if (!props.compact && isSelf.value) {
    return isPlaying ? 'Ty teraz słuchasz' : (userGrammar.value === 'impersonal' ? 'Ostatnio odtwarzane u Ciebie' : `Ty ostatnio ${formatUserVerb('słuchałeś')}`)
  }
  const name = props.userName || partnerDisplayName.value
  if (isPlaying) return `${name} teraz słucha`
  const grammar = props.isPreview ? userGrammar.value : partnerGrammar.value
  if (grammar === 'impersonal') return `${name} · ostatnio odtwarzane`
  return `${name} ostatnio ${conjugateVerbPast3rd('słuchał', grammar)}`
})

const trackDurationMs = computed(() => {
  const dur = props.playback?.duration_ms
  return typeof dur === 'number' && Number.isFinite(dur) && dur > 0 ? dur : null
})

const sampleAge = computed(() => {
  const playback = props.playback
  const receivedAt = playback?.received_at_ms
  if (!playback?.is_playing || typeof receivedAt !== 'number') return null
  const age = Math.max(0, currentTimeMs.value - receivedAt)
  return age <= 20_000 ? age : null
})

const currentProgress = computed(() => {
  const progress = props.playback?.progress_ms
  const age = sampleAge.value
  if (!props.playback?.progress_estimated || typeof progress !== 'number' || age === null) return null
  const elapsed = progress + age
  const duration = trackDurationMs.value
  return Number.isFinite(elapsed) && elapsed >= 0 ? Math.min(elapsed, duration ?? Infinity) : null
})

const detectedElapsed = computed(() => {
  const elapsed = props.playback?.detected_elapsed_ms
  const age = sampleAge.value
  return typeof elapsed === 'number' && Number.isFinite(elapsed) && elapsed >= 0 && age !== null ? elapsed + age : null
})

const progressPercent = computed(() => {
  const duration = trackDurationMs.value
  const elapsed = currentProgress.value ?? detectedElapsed.value
  return duration !== null && elapsed !== null ? Math.min(100, (elapsed / duration) * 100) : null
})

const formatTime = (milliseconds?: number | null) => {
  if (milliseconds === null || milliseconds === undefined || isNaN(milliseconds)) {
    return '0:00'
  }
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = String(totalSeconds % 60).padStart(2, '0')
  return `${minutes}:${seconds}`
}

onMounted(() => {
  currentTimeMs.value = performance.now()
  clockTimer = setInterval(() => {
    if (props.playback?.is_playing) currentTimeMs.value = performance.now()
  }, 250)
})

onUnmounted(() => {
  if (clockTimer) clearInterval(clockTimer)
})
</script>

<style scoped>
.music-activity-card {
  background: #ffffff;
  border-radius: 18px;
  border: 1px solid var(--dn-line);
  box-shadow: none;
  padding: 16px;
  margin: 10px 16px;
  min-width: 0;
  box-sizing: border-box;
  transition: transform 0.2s ease, box-shadow 0.2s ease;
}

.music-activity-card.is-preview {
  margin: 0;
  box-shadow: none;
  border-radius: 16px;
}

.card-header-row {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 12px;
  gap: 12px;
}

.header-left {
  min-width: 0;
  flex: 1;
}

.section-badge {
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.07em;
  color: #1c1b19;
  text-transform: uppercase;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-bottom: 3px;
}

.card-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: #1c1b19;
  line-height: 1.3;
}

/* Status tags */
.music-status-tag {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 9999px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.03em;
  flex-shrink: 0;
  transition: all 0.2s ease;
}

.music-status-tag.is-live {
  background: var(--dn-accent);
  color: var(--dn-accent-ink);
  border: 1px solid var(--dn-accent-deep);
}

.music-status-tag.is-idle {
  background: #f2f3f5;
  color: #737373;
  border: 1px solid #e5e6e8;
}

/* Animated Equalizer */
.live-eq {
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  height: 12px;
  flex-shrink: 0;
}

.eq-col {
  width: 2.5px;
  background: currentColor;
  border-radius: 1px;
  animation: eqAnim 1s ease-in-out infinite alternate;
}

.col-1 {
  height: 5px;
  animation-delay: 0.1s;
}

.col-2 {
  height: 11px;
  animation-delay: 0.35s;
}

.col-3 {
  height: 7px;
  animation-delay: 0.2s;
}

@keyframes eqAnim {
  0% {
    height: 3px;
  }
  100% {
    height: 12px;
  }
}

.idle-icon {
  font-size: 13px;
  color: var(--dn-muted);
}

/* Inner Player Surface (Matching DuoNest Widget Design) */
.music-player-surface {
  background: var(--dn-soft);
  border-radius: 16px;
  padding: 14px;
  border: 1px solid var(--dn-line);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* Player main track row */
.player-main-row {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

/* Album Cover */
.music-cover-wrap {
  width: 68px;
  height: 68px;
  flex: 0 0 68px;
  border-radius: 14px;
  overflow: hidden;
  border: 1px solid rgba(229, 230, 232, 0.9);
  background: #f2f3f5;
  box-shadow: none;
  position: relative;
}

.music-cover-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.music-cover-fallback {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, #1c1b19 0%, #1c1b19 100%);
  color: #ffffff;
}

.fallback-note-icon {
  font-size: 26px;
}

.cover-playing-indicator {
  position: absolute;
  top: 5px;
  right: 5px;
  width: 10px;
  height: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.playing-pulse-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #8e8e8e;
  border: 1.5px solid #ffffff;
  box-shadow: none;
  animation: pulseDot 2s ease-in-out infinite;
}

@keyframes pulseDot {
  0%, 100% {
    transform: scale(1);
    opacity: 1;
  }
  50% {
    transform: scale(1.2);
    opacity: 0.8;
  }
}

/* Track Metadata */
.music-track-meta {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
}

.track-name {
  color: #1c1b19;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding-bottom: 2px;
}

.artist-name {
  color: #545454;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-top: 1px;
  padding-bottom: 1px;
}

.album-name {
  color: #a2a2a2;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-top: 1px;
  padding-bottom: 1px;
}

/* Progress bar */
.music-progress {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.music-progress-track {
  width: 100%;
  height: 6px;
  border-radius: 9999px;
  background: color-mix(in srgb, var(--dn-bg) 65%, var(--dn-icon-lilac));
  overflow: hidden;
}

.music-progress-fill {
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--dn-accent-press), var(--dn-icon-rose));
}

.music-progress-track--minimum .music-progress-fill {
  background: var(--dn-icon-lilac);
}

@media (prefers-reduced-motion: no-preference) {
  .music-progress-fill { transition: width 250ms linear; }
}

.music-progress-times {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  color: var(--dn-muted);
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.music-progress-duration { margin-inline-start: auto; }

/* Action button */
.player-action-row {
  display: flex;
  align-items: center;
  margin-top: 2px;
}

.music-open-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  width: 100%;
  padding: 8px 16px;
  border-radius: 12px;
  background: linear-gradient(135deg, #1c1b19 0%, #1c1b19 100%);
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
  text-decoration: none;
  cursor: pointer;
  box-shadow: none;
  transition: transform 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
  touch-action: manipulation;
}

.music-open-btn:active {
  transform: scale(0.98);
  background: #1c1b19;
  box-shadow: none;
}

.open-icon {
  font-size: 13px;
}

.music-preview-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: 100%;
  padding: 6px 12px;
  border-radius: 10px;
  background: #ffffff;
  border: 1px solid #e5e6e8;
  color: #737373;
  font-size: 11.5px;
  font-weight: 600;
}

@media (max-width: 430px) {
  .music-player-surface {
    padding: 12px;
    gap: 10px;
  }

  .player-main-row {
    gap: 12px;
  }

  .music-cover-wrap {
    width: 60px;
    height: 60px;
    flex: 0 0 60px;
    border-radius: 12px;
  }

  .track-name {
    font-size: 14.5px;
  }

  .artist-name {
    font-size: 12.5px;
  }
}

.music-activity-card--compact,
.music-activity-card--compact.is-preview {
  margin: 0;
  padding: 12px;
  border: 0;
  border-radius: 28px;
  background: var(--dn-bg);
  box-shadow: inset 0 0 0 1px #2822200c;
}
.music-widget-title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  margin: 0;
  color: var(--dn-ink);
  font: 700 15px/1.18 var(--ion-font-family);
  letter-spacing: -.025em;
}
.music-widget-title .nest-icon { font-size: 16px; }
.music-activity-card--compact .card-header-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px;
  margin-bottom: 8px;
}
.music-activity-card--compact .header-left { display: contents; }
.music-activity-card--compact .card-title { grid-area: 2 / 1 / 3 / -1; font-size: 12px; color: var(--dn-muted); }
.music-activity-card--compact .music-status-tag {
  position: relative;
  padding: 5px;
  border: 0;
  background: var(--dn-soft);
}
.music-activity-card--compact .music-status-tag > span:last-child {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.music-activity-card--compact .music-player-surface { border: 0; gap: 8px; padding: 8px; border-radius: 18px; }
.music-activity-card--compact .player-main-row { align-items: stretch; gap: 8px; }
.music-activity-card--compact .music-cover-wrap {
  width: auto;
  height: auto;
  flex: 0 0 clamp(37px, 26%, 52px);
  border: 0;
  border-radius: 11px;
}
.music-activity-card--compact :is(.music-cover-img, .music-cover-fallback) { position: absolute; inset: 0; }
.music-activity-card--compact .music-cover-fallback { background: var(--dn-bg); color: var(--dn-icon-lilac); }
.music-activity-card--compact .fallback-note-icon { font-size: 20px; }
.music-activity-card--compact .track-name { font-size: 12px; }
.music-activity-card--compact .artist-name { font-size: 11px; }
.music-activity-card--compact .album-name { color: var(--dn-muted); font-size: 11px; }
.music-activity-card--compact .player-action-row:empty { display: none; }
.music-activity-card--compact .music-open-btn { min-height: 40px; padding: 5px; gap: 4px; font-size: 11px; }
.music-activity-card--compact .music-open-btn > span { min-width: 0; text-align: center; overflow-wrap: anywhere; }
</style>
