<template>
  <v-card elevation="1" class="pb-2">
    <v-card-header class="flex-column align-center">
      <v-card-title> Cable Fixer </v-card-title>
    </v-card-header>
    <v-sheet class="mb-2 px-4 d-flex flex-column align-center">
      <div v-if="stats" class="mb-2 text-body-2">
        {{ stats.total }} wires: {{ stats.orphan }} orphaned ({{ stats.dead }} dead stubs),
        {{ stats.floatingItems }} floating wire items
      </div>
      <v-btn
        @click="analyze"
        variant="outlined"
        color="secondary"
        class="mx-2 mb-2"
        :disabled="!subLoaded"
      >
        Analyze
      </v-btn>
      <div class="d-flex flex-row flex-wrap justify-center">
        <v-checkbox
          v-model="removeDead"
          label="Remove dead stubs"
          hide-details
          density="compact"
          class="mx-2"
        ></v-checkbox>
        <v-checkbox
          v-model="removeOrphaned"
          label="Remove one-ended wires"
          hide-details
          density="compact"
          class="mx-2"
        ></v-checkbox>
        <v-checkbox
          v-model="removeUnlinked"
          label="Remove unconnected cable items"
          hide-details
          density="compact"
          class="mx-2"
        ></v-checkbox>
        <v-checkbox
          v-model="repositionItems"
          label="Reposition floating wire items"
          hide-details
          density="compact"
          class="mx-2"
        ></v-checkbox>
        <v-checkbox
          v-model="beautify"
          label="Beautify: bundle cables tight side-by-side"
          hide-details
          density="compact"
          class="mx-2"
        ></v-checkbox>
        <v-checkbox
          v-model="manhattan"
          label="Manhattan: 90-degree-only routing"
          hide-details
          density="compact"
          class="mx-2"
        ></v-checkbox>
      </div>
      <v-btn @click="applyFixes" variant="outlined" color="success" class="mt-2" :disabled="!subLoaded">
        Apply
      </v-btn>
      <div class="mt-2 text-caption text-medium-emphasis" style="max-width: 420px">
        Dead stubs: zero-length wires floating in the air. One-ended wires: cables
        whose other end hangs over nothing. Reposition: moves floating cable
        sprites (redwire/bluewire items) onto the devices they connect — their
        electrical links are preserved, only the sprite position changes.
      </div>
    </v-sheet>
  </v-card>
</template>

<script>
import { analyzeWires, fixOrphanedCables, repositionWireItems, removeUnlinkedWireItems, beautifyCables, routeCablesInsideHull } from '@/helpers/CableHelpers'

export default {
  data() {
    return {
      stats: null,
      removeDead: true,
      removeOrphaned: false,
      removeUnlinked: false,
      repositionItems: true,
      beautify: false,
      manhattan: false,
    }
  },
  computed: {
    sub() {
      return this.$store.getters.sub
    },
    subLoaded() {
      return this.$store.getters.subLoaded
    },
  },
  methods: {
    analyze() {
      const result = analyzeWires(this.sub)
      const { repositioned, skipped } = this.countFloatingItems()
      this.stats = { ...result.stats, floatingItems: repositioned }
      this.$store.dispatch('showAlert', {
        type: result.stats.orphan > 0 ? 'warning' : 'success',
        text: `Found ${result.stats.orphan} orphaned wires (${result.stats.dead} dead stubs), ${repositioned} floating wire items${skipped ? `, ${skipped} not repositionable` : ''}`,
      })
    },
    countFloatingItems() {
      // dry run: repositionWireItems mutates, so analyze via a fresh copy is
      // overkill here — just count wire items whose rect lands on nothing.
      const root = this.sub?.elements?.[0]
      let floating = 0
      let skipped = 0
      if (!root) return { repositioned: 0, skipped: 0 }
      const walk = (el) => {
        if (!el?.elements) return
        for (const child of el.elements) {
          if (
            child.name === 'Item' &&
            /wire$/.test(child.attributes?.identifier || '') &&
            child.attributes?.rect
          ) {
            const [x, y, w, h] = child.attributes.rect.split(',').map(Number)
            const lands = (px, py) => {
              for (const other of this.allRects()) {
                const [ox, oy, ow, oh] = other.split(',').map(Number)
                if (px >= ox - 1 && px <= ox + ow + 1 && py >= oy - 1 && py <= oy + oh + 1) return true
              }
              return false
            }
            if (!lands(x, y + h / 2) && !lands(x + w, y + h / 2)) floating++
          }
          walk(child)
        }
      }
      walk(root)
      return { repositioned: floating, skipped }
    },
    allRects() {
      const rects = []
      const root = this.sub?.elements?.[0]
      if (!root) return rects
      const walk = (el) => {
        if (!el?.elements) return
        for (const child of el.elements) {
          if (
            (child.name === 'Item' || child.name === 'Structure') &&
            child.attributes?.rect &&
            !/wire$/.test(child.attributes?.identifier || '')
          ) {
            rects.push(child.attributes.rect)
          }
          walk(child)
        }
      }
      walk(root)
      return rects
    },
    applyFixes() {
      const parts = []
      if (this.removeDead) {
        const n = fixOrphanedCables(this.sub, 'dead')
        parts.push(`removed ${n} dead stubs`)
      }
      if (this.removeOrphaned) {
        const n = fixOrphanedCables(this.sub, 'orphan')
        parts.push(`removed ${n} one-ended wires`)
      }
      if (this.removeUnlinked) {
        const n = removeUnlinkedWireItems(this.sub, 2)
        parts.push(`removed ${n} unconnected cable items`)
      }
      if (this.repositionItems) {
        const { repositioned, skipped } = repositionWireItems(this.sub)
        parts.push(`repositioned ${repositioned} wire items`)
        if (skipped) parts.push(`${skipped} skipped (fewer than 2 links)`)
      }
      if (this.manhattan) {
        const r = routeCablesInsideHull(this.sub)
        parts.push(`routed ${r.routed + r.astar} cables inside hull (${r.stubs} external stubs, ${r.failed} failed)`)
      }
      if (this.beautify) {
        const n = beautifyCables(this.sub)
        parts.push(`bundled ${n} cables into corridors`)
      }
      this.stats = null
      this.$store.dispatch('showAlert', {
        type: 'success',
        text: parts.length ? parts.join(', ') : 'Nothing to fix',
      })
    },
  },
}
</script>