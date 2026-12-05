<template>
  <v-container>
    <!-- row 1 - info -->
    <v-row>
      <v-col>
        <v-card>
          <v-card-text style="opacity: 1">
            <div class="text-white text-center text-h5">Simple save decompression and compression tools.</div>
            <div class="text-center d-flex flex-row justify-center align-center">
              Your save files should be in <span class="text-primary ml-2">{{ saveLocation }}</span>
              <div>
                <v-icon @click="copyPath" color="secondary" class="iconButton ml-3"> mdi-clipboard-outline </v-icon>
                <v-tooltip anchor="bottom" activator="parent">Copy path to clipboard</v-tooltip>
              </div>
            </div>
            <div class="text-center mt-2">
              <span class="text-orange">Warning:</span> This tool uses experimental File System API - it might not work
              correctly in some browsers.<br />It's also unable to access directories where some system files might be
              (this includes anything inside AppData directory - so you will need to copy the saves you want to
              decompress somewhere accessible).
            </div>
          </v-card-text>
        </v-card>
      </v-col>
    </v-row>
    <!-- row 2 - dir selector -->
    <v-row>
      <v-col>
        <v-card>
          <v-card-header class="text-h4 justify-center">Select working directory</v-card-header>
          <div class="d-flex justify-center align-center mb-4">
            <div
              class="mr-4 mb-0 text-white d-inline-flex text-h5 justify-center"
              style="
                min-width: 200px;
                border: 1px solid rgb(var(--v-theme-secondary));
                padding: 2px;
                border-radius: 5px;
              "
            >
              {{ workingDir.name || 'none' }}
            </div>
            <v-btn color="secondary" variant="outlined" type="icon" elevation="1" @click="selectWorkingDir">
              <v-icon size="large">mdi-folder-search-outline</v-icon>
              <v-tooltip anchor="bottom" activator="parent">Select working directory</v-tooltip>
            </v-btn>
            <v-btn
              class="ml-2"
              v-if="workingDir.handle"
              color="secondary"
              variant="outlined"
              type="icon"
              elevation="1"
              @click="scanWorkingDir"
            >
              <v-icon size="large">mdi-folder-sync-outline</v-icon>
              <v-tooltip anchor="bottom" activator="parent">Refresh directory</v-tooltip>
            </v-btn>
          </div>
        </v-card>
      </v-col>
    </v-row>
    <!-- row 3 - save list -->
    <v-row v-if="workingDir.handle">
      <v-col>
        <v-card>
          <v-card-header class="text-h5 justify-center">Detected saves</v-card-header>
          <div class="d-flex flex-column justify-start align-center mb-4">
            <div
              v-for="save of this.savesList"
              :key="save.name"
              style="width: 400px"
              class="d-flex flex-row justify-center align-center my-1"
            >
              <div style="font-size: 1.1em">{{ save.name }}</div>
              <v-spacer />
              <v-btn
                :color="save.compressed ? 'secondary' : 'grey'"
                :disabled="!save.compressed"
                class="mx-1"
                type="icon"
                elevation="1"
                variant="outlined"
                @click="decompress(save)"
              >
                <v-icon size="large">mdi-package-variant</v-icon>
                <v-tooltip anchor="bottom" activator="parent">Decompress save</v-tooltip>
              </v-btn>
              <v-btn
                :color="save.decompressed ? 'secondary' : 'grey'"
                :disabled="!save.decompressed"
                class="mx-1"
                type="icon"
                elevation="1"
                variant="outlined"
                @click="compress(save)"
              >
                <v-icon size="large">mdi-package-variant-closed</v-icon>
                <v-tooltip anchor="bottom" activator="parent">Compress save</v-tooltip>
              </v-btn>
            </div>
          </div>
        </v-card>
      </v-col>
    </v-row>
    <!-- row 4 - usage info -->
    <v-row>
      <v-col>
        <v-card class="d-flex align-center justify-center">
          <v-card-text style="opacity: 1">
            How to use:
            <ol class="pl-4 mb-2">
              <li>Select a directory in a location accessible by the API (Desktop, Documents, etc.)</li>
              <li>The tool will detect all compressed and decompressed saves directly in that selected directory</li>
              <li><v-icon color="secondary">mdi-package-variant</v-icon> button decompresses the save</li>
              <li><v-icon color="secondary">mdi-package-variant-closed</v-icon> button compresses the save</li>
              <li>
                You can use <v-icon color="secondary">mdi-folder-sync-outline</v-icon> to refresh the current directory
                or <v-icon color="secondary">mdi-folder-search-outline</v-icon> to select a different one.
              </li>
            </ol>
            If file / directory with a matching name exists when compressing/decompressing the save, it will be
            overwritten.
          </v-card-text>
        </v-card>
      </v-col>
    </v-row>
  </v-container>
</template>

<script>
import platform from 'platform-detect/os.mjs'
import { Buffer } from 'buffer'
import { xml2js } from 'xml-js'

import {
  DecompressSave,
  CompressSave,
  DecompressSub,
  desanitized_js2xml,
  gsHeader,
} from '@/helpers/CompressionHelpers.js'

export default {
  data() {
    return {
      workingDir: {
        name: null,
        handle: null,
      },
      savesList: [],
    }
  },
  computed: {
    /**@type {String} */
    saveLocation() {
      if (platform.windows) return 'C:\\Users\\%username%\\AppData\\Local\\Daedalic Entertainment GmbH\\Barotrauma'
      if (platform.linux) return '/home/$USER/.local/share/Daedalic Entertainment GmbH/'
      if (platform.macos) return '/$USER/Library/Application Support/Daedalic Entertainment GmbH/'
      return '(unrecognized os)'
    },
  },
  methods: {
    /** Promps with File System API and runs scanWorkingDir */
    async selectWorkingDir() {
      try {
        var dirHandle = await window.showDirectoryPicker({
          id: 'DecompressorWorkingDir',
          startIn: 'desktop',
        })
      } catch (err) {
        // window.showDirectoryPicker is not a function
        if (err instanceof TypeError) {
          return this.$store.dispatch('showAlert', {
            type: 'error',
            text: `Failed to use the File System API. It seems like it's not supported by your browser.`,
          })
        }
        // user canceled file selector - do nothing
        if (err instanceof DOMException) {
          return
        }
        console.log(`directory picker failed:`)
        console.error(err)
      }
      // most likely user canceled file selector - do nothing
      if (!dirHandle) return

      this.workingDir.name = dirHandle.name
      this.workingDir.handle = dirHandle

      this.scanWorkingDir()

      this.$store.dispatch('showAlert', {
        type: 'success',
        text: `Opened ${dirHandle.name} as the working directory.`,
      })
    },
    /** Scans working dir, detecting compressed and decompressed saves */
    async scanWorkingDir() {
      let tempList = []
      for await (const [name, handle] of this.workingDir.handle.entries()) {
        // files
        if (handle.kind === 'file') {
          if (name.endsWith('.save')) {
            let existing = tempList.find((el) => el.name == name.slice(0, -5))
            if (existing) {
              existing.compressed = handle
            } else tempList.push({ name: name.slice(0, -5), compressed: handle })
          }
        }
        // directory
        else {
          for await (const [subName, subHandle] of handle.entries()) {
            if (subHandle.kind === 'file' && subName == 'gamesession.xml') {
              let existing = tempList.find((el) => el.name == name)
              if (existing) {
                existing.decompressed = handle
              } else tempList.push({ name: name, decompressed: handle })
            }
          }
        }
      }
      this.savesList = tempList
    },
    /**
     * Keeps sub file names, submarine root names and gamesession references consistent
     * in a decompressed/compressed save object. Returns a new object with fixes applied
     * and reports what changed via alerts.
     * @param {Object} saveData object where keys are file names and values are Buffers
     * @returns {Object} fixed save object
     */
    fixSubReferences(saveData) {
      const result = { ...saveData }
      const alerts = []

      // parse gamesession if present
      let gamesession = null
      let hadHeader = false
      if (result['gamesession.xml']) {
        try {
          let str = result['gamesession.xml'].toString('utf-8')
          str = str.replace(/^\uFEFF/, '')
          // the game writes the declaration with \r\n, so match it generically
          // instead of comparing against gsHeader (which uses \n)
          const declMatch = str.match(/^<\?xml[^?]*\?>(\r\n|\n)/)
          if (declMatch) {
            str = str.substring(declMatch[0].length)
            hadHeader = true
          }
          gamesession = xml2js(str)
        } catch (err) {
          console.warn(`Failed to parse gamesession.xml for sub reference check:`, err)
        }
      }

      const root = gamesession?.elements?.[0]
      const ownedEl = root?.elements?.find((el) => el.name === 'ownedsubmarines')
      const ownedNames = ownedEl?.elements?.map((el) => el.attributes?.name).filter(Boolean) ?? []

      // 1. rename sub file keys to match the submarine root name inside them
      for (const [filename, content] of Object.entries({ ...result })) {
        if (!filename.endsWith('.sub')) continue
        let rootName = null
        try {
          rootName = xml2js(DecompressSub(content))?.elements?.[0]?.attributes?.name
        } catch (err) {
          console.warn(`Failed to parse ${filename} for sub reference check:`, err)
        }
        if (!rootName) continue
        const expected = rootName + '.sub'
        if (filename === expected) continue
        if (result[expected]) {
          delete result[filename]
          alerts.push({
            type: 'warning',
            text: `Both "${filename}" and "${expected}" were in the save - removed "${filename}" (submarine is named "${rootName}").`,
          })
        } else {
          result[expected] = result[filename]
          delete result[filename]
          alerts.push({
            type: 'success',
            text: `Renamed sub file "${filename}" to "${expected}" to match submarine name "${rootName}".`,
          })
        }
      }

      if (!root || !ownedEl) {
        for (const a of alerts) this.$store.dispatch('showAlert', a)
        return result
      }

      // 2. owned submarines without a file: treat as rename when there is exactly one
      // attached sub with a different name
      const attachedRootNames = Object.keys(result)
        .filter((f) => f.endsWith('.sub'))
        .map((f) => {
          try {
            return xml2js(DecompressSub(result[f]))?.elements?.[0]?.attributes?.name
          } catch (err) {
            return null
          }
        })
        .filter(Boolean)
      for (const name of [...ownedNames]) {
        const hasFile = attachedRootNames.includes(name)
        if (hasFile) continue
        if (attachedRootNames.length === 1 && attachedRootNames[0] !== name) {
          const newName = attachedRootNames[0]
          const el = ownedEl.elements.find((e) => e.attributes?.name === name)
          if (el) el.attributes.name = newName
          const idx = ownedNames.indexOf(name)
          if (idx !== -1) ownedNames[idx] = newName
          if (root.attributes?.submarine === name) root.attributes.submarine = newName
          alerts.push({
            type: 'success',
            text: `Submarine "${name}" was renamed to "${newName}" - updated owned submarines and current submarine reference.`,
          })
        } else {
          alerts.push({
            type: 'warning',
            text: `Owned submarine "${name}" has no .sub file in the save - add "${name}.sub" or remove it from owned submarines, otherwise the game may fail to load the save.`,
          })
        }
      }

      // 3. every attached sub must be listed in ownedsubmarines
      for (const rootName of attachedRootNames) {
        if (!ownedNames.includes(rootName)) {
          ownedEl.elements.push({ type: 'element', name: 'sub', attributes: { name: rootName } })
          ownedNames.push(rootName)
          alerts.push({
            type: 'success',
            text: `Added submarine "${rootName}" to owned submarines.`,
          })
        }
      }

      // 4. the current submarine attribute must point at an owned submarine
      const current = root.attributes?.submarine
      if (current && !ownedNames.includes(current)) {
        const fallback = ownedNames.find((name) => attachedRootNames.includes(name))
        if (fallback) {
          root.attributes.submarine = fallback
          alerts.push({
            type: 'success',
            text: `Current submarine "${current}" is not in owned submarines - switched to "${fallback}".`,
          })
        } else {
          alerts.push({
            type: 'error',
            text: `Current submarine "${current}" is not in owned submarines and no other sub has a file in the save.`,
          })
        }
      }

      // write the fixed gamesession back - reuse the original declaration when there
      // was one (the game writes it with \r\n), otherwise prepend the standard header
      if (gamesession) {
        const body = desanitized_js2xml(gamesession)
        let original = result['gamesession.xml'] ? result['gamesession.xml'].toString('utf-8') : ''
        original = original.replace(/^\uFEFF/, '')
        const declMatch = original.match(/^<\?xml[^?]*\?>(\r\n|\n)/)
        const prefix = hadHeader && declMatch ? declMatch[0] : gsHeader
        result['gamesession.xml'] = Buffer.from(prefix + body, 'utf-8')
      }

      for (const a of alerts) this.$store.dispatch('showAlert', a)
      return result
    },
    /** Copies save path to clipboard */
    async copyPath() {
      await navigator.clipboard.writeText(this.saveLocation)
      this.$store.dispatch('showAlert', {
        type: 'success',
        text: `Copied save path to system clipboard.`,
      })
    },

    async decompress(save) {
      /** @type {FileSystemFileHandle} */
      let saveFile = save.compressed
      if (!saveFile) return console.error(`no saveFile - decompress button should not be reachable`)

      // check and/or request write permission for working dir
      /** @type {FileSystemDirectoryHandle} */
      let workingDir = this.workingDir.handle
      if (!workingDir) return console.error(`no workingDir - decompress button should not be reachable`)
      if ((await workingDir.queryPermission({ mode: 'readwrite' })) !== 'granted')
        if ((await workingDir.requestPermission({ mode: 'readwrite' })) !== 'granted')
          return this.$store.dispatch('showAlert', {
            type: 'error',
            text: `Failed get file system permissions.`,
          })

      // read and decompress save file
      let fileContent = await saveFile.getFile()
      let buffer = Buffer.from(await fileContent.arrayBuffer())
      let saveData = DecompressSave(buffer)

      // keep sub file names and gamesession references consistent - the game looks for
      // <name>.sub inside the save, so a mismatch makes the campaign fail to load
      saveData = this.fixSubReferences(saveData)

      /** @type {FileSystemDirectoryHandle} */
      let saveDir = save.decompressed
      // create output dir if doesnt exist
      if (!saveDir) saveDir = await workingDir.getDirectoryHandle(save.name, { create: true })

      // clear output dir if exists
      for await (const [name, handle] of saveDir.entries()) {
        if (handle.kind === 'file') await saveDir.removeEntry(name)
      }

      // create files in saveDir
      for (let [file, content] of Object.entries(saveData)) {
        let handle = await saveDir.getFileHandle(file, { create: true })
        let writable = await handle.createWritable()
        let blob = new Blob([content])
        await writable.write(blob)
        await writable.close()
      }

      this.scanWorkingDir()

      this.$store.dispatch('showAlert', {
        type: 'success',
        text: `Decompressed ${saveFile.name}`,
      })
    },
    // compressor methods
    async compress(save) {
      /** @type {FileSystemDirectoryHandle} */
      let saveDir = save.decompressed
      if (!saveDir) return console.error(`no saveDir - decompress button should not be reachable`)

      // check and/or request write permission for working dir
      /** @type {FileSystemDirectoryHandle} */
      let workingDir = this.workingDir.handle
      if (!workingDir) return console.error(`no workingDir - decompress button should not be reachable`)
      if ((await workingDir.queryPermission({ mode: 'readwrite' })) !== 'granted')
        if ((await workingDir.requestPermission({ mode: 'readwrite' })) !== 'granted')
          return this.$store.dispatch('showAlert', {
            type: 'error',
            text: `Failed get file system permissions.`,
          })

      // read files from dir and add them to the save
      const saveObject = {}
      for await (const [name, handle] of saveDir.entries()) {
        if (handle.kind !== 'file') continue
        let file = await handle.getFile()
        let buffer = Buffer.from(await file.arrayBuffer())
        saveObject[name] = buffer
      }

      // keep sub file names and gamesession references consistent before compressing
      const fixedObject = this.fixSubReferences(saveObject)

      // compress save
      let compressed = CompressSave(fixedObject)
      let blob = new Blob([compressed.buffer], { type: 'application/gzip' })

      /** @type {FileSystemFileHandle} */
      let saveFile = save.compressed
      // create output dir if doesnt exist
      if (!saveFile) saveFile = await workingDir.getFileHandle(saveDir.name + '.save', { create: true })

      // open write stream and write compressed savefile
      let writable = await saveFile.createWritable()
      await writable.write(blob)
      await writable.close()

      this.scanWorkingDir()

      this.$store.dispatch('showAlert', {
        type: 'success',
        text: `Compressed ${save.name}`,
      })
    },
  },
}
</script>

<style scoped>
.iconButton {
  cursor: pointer;
}
</style>
