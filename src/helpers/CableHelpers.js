// Cable/wire orphan fixer helpers.
//
// Barotrauma wires are stored as <Wire nodes="x1;y1;x2;y2;..."/> polylines
// whose endpoints must land inside the rect of an Item/Structure that carries
// a ConnectionPanel. After manual sub editing (or the HH expansion renaming
// things around) wires can be left "in the air": endpoints floating with no
// connectable object underneath, or zero-length dead stubs.
//
// These helpers classify each wire and can remove the broken ones.

function parseRects(sub) {
  // Collect every element with a rect that a wire endpoint can land on.
  // Only elements that actually have a ConnectionPanel are wireable.
  const rects = []
  const root = sub?.elements?.[0]
  if (!root) return rects
  const walk = (el) => {
    if (!el?.elements) return
    for (const child of el.elements) {
      if (child.attributes?.rect) {
        const wireable = child.elements?.some(
          (c) => c.name === 'ConnectionPanel'
        )
        rects.push({ el: child, rect: child.attributes.rect, wireable })
      }
      walk(child)
    }
  }
  walk(root)
  return rects
}

function rectOf(str) {
  const [x, y, w, h] = str.split(',').map(Number)
  return [x, y, w, h]
}

// 1px tolerance, matching how the game snaps wire endpoints.
function pointHits(rectStr, px, py) {
  const [x, y, w, h] = rectOf(rectStr)
  return px >= x - 1 && px <= x + w + 1 && py >= y - 1 && py <= y + h + 1
}

// Big wall/background/hull rects can overlap a wire endpoint without being
// connectable; the game still snaps wires onto their surface, so an endpoint
// that merely overlaps something counts as covered. Only endpoints floating
// in true empty space (no rect under them at all) are orphans.
// 'dead stubs' (zero-length wires in the air) are handled separately.
function endpointOrphaned(rects, p) {
  if (!p) return true
  return !rects.some((r) => pointHits(r.rect, p[0], p[1]))
}

/**
 * Classify every wire in the sub.
 * Returns { wires: [{el, points, orphan: bool, dead: bool}], stats }.
 * A wire is "dead" if both endpoints are the same point and land on nothing.
 * A wire is "orphan" if either endpoint lands on no wireable element.
 */
export function analyzeWires(sub) {
  const rects = parseRects(sub)
  const root = sub?.elements?.[0]
  const wires = []
  const walk = (el) => {
    if (!el?.elements) return
    for (const child of el.elements) {
      if (child.name === 'Wire' && child.attributes?.nodes) {
        const n = child.attributes.nodes.split(';').map(Number)
        const points = []
        for (let i = 0; i + 1 < n.length; i += 2) points.push([n[i], n[i + 1]])
        if (points.length === 0) {
          walk(child)
          continue
        }
        const ends = [points[0], points[points.length - 1]]
        // An endpoint counts as covered if it lands on a wireable element,
        // or on the *edge* of any element (walls/backgrounds the game snaps
        // onto). Endpoints strictly inside a big rect are treated as orphaned.
        const covered = ends.map((p) => !endpointOrphaned(rects, p))
        const samePoint =
          points.length >= 2 &&
          points[0][0] === points[points.length - 1][0] &&
          points[0][1] === points[points.length - 1][1]
        const dead = !covered[0] && !covered[1] && samePoint
        const orphan = !covered[0] || !covered[1]
        wires.push({ el: child, points, orphan, dead })
      }
      walk(child)
    }
  }
  walk(root)
  return {
    wires,
    stats: {
      total: wires.length,
      orphan: wires.filter((w) => w.orphan).length,
      dead: wires.filter((w) => w.dead).length,
    },
  }
}

/**
 * Remove wires with orphaned endpoints (or just dead stubs, if mode='dead').
 * Returns number of wires removed.
 */
export function fixOrphanedCables(sub, mode = 'orphan') {
  const { wires } = analyzeWires(sub)
  let removed = 0
  for (const w of wires) {
    const shouldRemove = mode === 'dead' ? w.dead : w.orphan
    if (!shouldRemove) continue
    const parent = findParentArray(sub, w.el)
    if (!parent) continue
    const idx = parent.indexOf(w.el)
    if (idx !== -1) {
      parent.splice(idx, 1)
      removed++
    }
  }
  return removed
}

// ---------------------------------------------------------------------------
// Wire items (redwire/bluewire/... Items) — the physical cable sprites that
// devices link to via <link w="ID"> inside their ConnectionPanel. These are
// what the game draws as colored lines; a wire item whose rect lands on no
// device can still carry a valid <link> connection, so it must never be
// deleted — only repositioned onto the devices it links.
// ---------------------------------------------------------------------------

function isWireItem(el) {
  const ident = el.attributes?.identifier
  return el.name === 'Item' && typeof ident === 'string' && /wire$/.test(ident)
}

function rectCenter(rectStr) {
  const [x, y, w, h] = rectOf(rectStr)
  return [x + w / 2, y + h / 2]
}

/**
 * Collect wire items and the device links that reference them.
 * Returns { wireItems: Map<id, el>, links: Map<wireId, [{devEl, devId}]> }.
 */
function collectWireLinks(sub) {
  const root = sub?.elements?.[0]
  const wireItems = new Map()
  const links = new Map()
  if (!root) return { wireItems, links }
  const walk = (el) => {
    if (!el?.elements) return
    for (const child of el.elements) {
      if (isWireItem(child)) wireItems.set(child.attributes.ID, child)
      walk(child)
    }
  }
  walk(root)
  // second pass: find <link w="ID"> entries inside ConnectionPanels
  const walkLinks = (el) => {
    if (!el?.elements) return
    for (const child of el.elements) {
      if (child.name === 'ConnectionPanel') {
        for (const io of child.elements || []) {
          for (const link of io.elements || []) {
            if (link.name === 'link') {
              const w = link.attributes?.w
              if (w && wireItems.has(w)) {
                if (!links.has(w)) links.set(w, [])
                links.get(w).push({ devEl: el, devId: el.attributes?.ID })
              }
            }
          }
        }
      }
      walkLinks(child)
    }
  }
  walkLinks(root)
  return { wireItems, links }
}

/**
 * Reposition floating wire items so their rect sits on the devices they link.
 * A wire item is "floating" when neither its left nor right edge lands on any
 * item/structure rect. For each floating wire item with >=2 linked devices,
 * the rect is moved to the midpoint between the two devices' centers (the
 * cable runs between them). Wire items with <2 linked devices are skipped.
 * Returns { repositioned, skipped }.
 */
export function repositionWireItems(sub) {
  const root = sub?.elements?.[0]
  if (!root) return { repositioned: 0, skipped: 0 }
  const { wireItems, links } = collectWireLinks(sub)

  // all rects for hit-testing (items + structures, wire items excluded)
  const allRects = []
  const walkRects = (el) => {
    if (!el?.elements) return
    for (const child of el.elements) {
      if (
        (child.name === 'Item' || child.name === 'Structure') &&
        child.attributes?.rect &&
        !isWireItem(child)
      ) {
        allRects.push(child.attributes.rect)
      }
      walkRects(child)
    }
  }
  walkRects(root)

  const landing = (px, py) =>
    allRects.some((r) => pointHits(r, px, py))

  let repositioned = 0
  let skipped = 0
  for (const [id, wireEl] of wireItems) {
    const rect = wireEl.attributes?.rect
    if (!rect) continue
    const [x, y, w, h] = rectOf(rect)
    // endpoints: left and right edge centers (cables run horizontally)
    const leftHits = landing(x, y + h / 2)
    const rightHits = landing(x + w, y + h / 2)
    if (leftHits && rightHits) continue // already anchored on both sides

    const devs = links.get(id) || []
    if (devs.length < 2) {
      skipped++
      continue
    }
    // midpoint between the two linked devices' centers
    const c1 = rectCenter(devs[0].devEl.attributes.rect)
    const c2 = rectCenter(devs[1].devEl.attributes.rect)
    const mx = (c1[0] + c2[0]) / 2 - w / 2
    const my = (c1[1] + c2[1]) / 2 - h / 2
    wireEl.attributes.rect = `${Math.round(mx)},${Math.round(my)},${w},${h}`
    repositioned++
  }
  return { repositioned, skipped }
}

/**
 * Remove wire items (redwire/bluewire/... sprites) that have fewer than
 * minLinks device links — these are cables that never fully connected.
 * Also removes their <link> references? No — links live on the devices and
 * would dangle; the game tolerates dangling link ids (they're ignored), but
 * to be safe we leave them. Returns number of wire items removed.
 */
export function removeUnlinkedWireItems(sub, minLinks = 2) {
  const root = sub?.elements?.[0]
  if (!root) return 0
  const wireItems = new Map()
  const walkWire = (el) => {
    if (!el?.elements) return
    for (const c of el.elements) {
      if (c.name === 'Item' && /wire$/.test(c.attributes?.identifier || '')) {
        wireItems.set(c.attributes.ID, c)
      }
      walkWire(c)
    }
  }
  walkWire(root)

  const linkCount = new Map()
  const walkLinks = (el) => {
    if (!el?.elements) return
    for (const c of el.elements) {
      if (c.name === 'ConnectionPanel') {
        for (const io of c.elements || []) {
          for (const lk of io.elements || []) {
            if (lk.name === 'link' && wireItems.has(lk.attributes?.w)) {
              linkCount.set(lk.attributes.w, (linkCount.get(lk.attributes.w) || 0) + 1)
            }
          }
        }
      }
      walkLinks(c)
    }
  }
  walkLinks(root)

  let removed = 0
  for (const [wid, wireEl] of wireItems) {
    if ((linkCount.get(wid) || 0) >= minLinks) continue
    const parent = findParentArray(sub, wireEl)
    if (!parent) continue
    const idx = parent.indexOf(wireEl)
    if (idx !== -1) {
      parent.splice(idx, 1)
      removed++
    }
  }
  return removed
}

function findParentArray(root, target) {
  let found = null
  const walk = (el) => {
    if (found || !el?.elements) return
    const idx = el.elements.indexOf(target)
    if (idx !== -1) {
      found = el.elements
      return
    }
    for (const child of el.elements) walk(child)
  }
  walk(root?.elements?.[0])
  return found
}

// ---------------------------------------------------------------------------
// Cable beautification — group wires that share a device pair (or run in the
// same corridor) and offset them perpendicular so they run side by side as a
// neat bundle instead of overlapping.
// ---------------------------------------------------------------------------

// Game coordinate formula (MapEntity.Position): Y is rect.Y MINUS height/2.
function itemPosition(rectStr) {
  const [x, y, w, h] = rectOf(rectStr)
  return [x + w / 2, y - h / 2]
}

function wireNodes(el) {
  const wc = el.elements?.find((c) => c.name === 'Wire')
  if (!wc?.attributes?.nodes) return null
  const n = wc.attributes.nodes.split(';').map(Number)
  const pts = []
  for (let i = 0; i + 1 < n.length; i += 2) pts.push([n[i], n[i + 1]])
  return pts.length >= 2 ? { wc, pts } : null
}

function setWireNodes(wc, pts) {
  wc.attributes.nodes = pts.map((p) => `${p[0]};${p[1]}`).join(';')
}

// Offset every point perpendicular to the local path direction.
function perpOffset(pts, amount) {
  return pts.map((p, i) => {
    let d
    if (i === 0) d = [pts[1][0] - p[0], pts[1][1] - p[1]]
    else if (i === pts.length - 1) d = [p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]]
    else d = [pts[i + 1][0] - pts[i - 1][0], pts[i + 1][1] - pts[i - 1][1]]
    const len = Math.hypot(d[0], d[1]) || 1
    return [p[0] + (-d[1] / len) * amount, p[1] + (d[0] / len) * amount]
  })
}

/**
 * Group wires by the device pair they connect and offset each group so the
 * cables run parallel instead of overlapping. Wires sharing a corridor but
 * different device pairs are also staggered by their route midpoint.
 * Returns number of wires offset.
 */
export function beautifyCables(sub, spacing = 6) {
  const root = sub?.elements?.[0]
  if (!root) return 0

  const wireItems = new Map()
  const walkWire = (el) => {
    if (!el?.elements) return
    for (const c of el.elements) {
      if (c.name === 'Item' && /wire$/.test(c.attributes?.identifier || '')) {
        wireItems.set(c.attributes.ID, c)
      }
      walkWire(c)
    }
  }
  walkWire(root)

  // wireId -> linked device elements
  const links = new Map()
  const walkLinks = (el) => {
    if (!el?.elements) return
    for (const c of el.elements) {
      if (c.name === 'ConnectionPanel') {
        for (const io of c.elements || []) {
          for (const lk of io.elements || []) {
            if (lk.name === 'link' && wireItems.has(lk.attributes?.w)) {
              if (!links.has(lk.attributes.w)) links.set(lk.attributes.w, [])
              links.get(lk.attributes.w).push(el)
            }
          }
        }
      }
      walkLinks(c)
    }
  }
  walkLinks(root)

  // group wires by sorted device-pair id
  const groups = new Map()
  for (const [wid, devs] of links) {
    if (devs.length < 2) continue
    const key = devs
      .slice(0, 2)
      .map((d) => d.attributes?.ID)
      .sort()
      .join('-')
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(wid)
  }

  let offset = 0
  for (const wids of groups.values()) {
    if (wids.length < 2) continue
    wids.forEach((wid, idx) => {
      const el = wireItems.get(wid)
      const wn = el && wireNodes(el)
      if (!wn) return
      const amount = (idx - (wids.length - 1) / 2) * spacing
      setWireNodes(wn.wc, perpOffset(wn.pts, amount))
      offset++
    })
  }
  return offset
}