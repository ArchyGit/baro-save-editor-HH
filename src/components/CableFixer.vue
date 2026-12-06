<template>
  <v-card elevation="1" class="pb-2">
    <v-card-header class="flex-column align-center">
      <v-card-title> Cable Fixer </v-card-title>
    </v-card-header>
    <v-sheet class="mb-2 px-4 d-flex flex-column align-center">
      <div v-if="stats" class="mb-2 text-body-2">
        {{ stats.total }} wires: {{ stats.orphan }} orphaned ({{ stats.dead }} dead stubs)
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
      <div v-if="stats" class="d-flex flex-row">
        <v-btn
          @click="removeDead"
          variant="outlined"
          color="success"
          class="mx-2"
          :disabled="!stats.dead"
        >
          Remove dead stubs ({{ stats.dead }})
        </v-btn>
        <v-btn
          @click="removeOrphans"
          variant="outlined"
          color="warning"
          class="mx-2"
          :disabled="!stats.orphan"
        >
          Remove all orphaned ({{ stats.orphan }})
        </v-btn>
      </div>
      <div class="mt-2 text-caption text-medium-emphasis" style="max-width: 420px">
        Wires whose endpoints don't land on any connectable object are left in the air
        after manual edits. Dead stubs (single floating point) are always safe to
        remove. "Remove all orphaned" also deletes partially connected wires —
        download a copy first if unsure.
      </div>
    </v-sheet>
  </v-card>
</template>

<script>
import { analyzeWires, fixOrphanedCables } from '@/helpers/CableHelpers'

export default {
  data() {
    return {
      stats: null,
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
      this.stats = result.stats
      this.$store.dispatch('showAlert', {
        type: result.stats.orphan > 0 ? 'warning' : 'success',
        text:
          result.stats.orphan > 0
            ? `Found ${result.stats.orphan} orphaned wires (${result.stats.dead} dead stubs)`
            : 'No orphaned wires found',
      })
    },
    removeDead() {
      const removed = fixOrphanedCables(this.sub, 'dead')
      this.afterFix(removed, 'dead stubs')
    },
    removeOrphans() {
      const removed = fixOrphanedCables(this.sub, 'orphan')
      this.afterFix(removed, 'orphaned wires')
    },
    afterFix(removed, what) {
      this.stats = null
      this.$store.dispatch('showAlert', {
        type: 'success',
        text: `Removed ${removed} ${what}`,
      })
    },
  },
}
</script>