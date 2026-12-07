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
  const turretWires = sub.__turretWireIds || new Set()
  const wireItems = new Map()
  const walkWire = (el) => {
    if (!el?.elements) return
    for (const c of el.elements) {
      if (c.name === 'Item' && /wire$/.test(c.attributes?.identifier || '')) {
        if (turretWires.has(c.attributes.ID)) continue // turret cables stay put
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

// Offset interior points along the axis perpendicular to the local run, so
// horizontal segments shift in Y and vertical segments shift in X. Keeps the
// path Manhattan (axis-aligned). Endpoints are preserved.
function orthOffset(pts, amount) {
  const out = [pts[0]]
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]
    const prev = pts[i - 1]
    const nxt = pts[i + 1]
    const dx = nxt[0] - prev[0]
    const dy = nxt[1] - prev[1]
    if (Math.abs(dx) >= Math.abs(dy)) out.push([p[0], p[1] + amount])
    else out.push([p[0] + amount, p[1]])
  }
  out.push(pts[pts.length - 1])
  return out
}

// Convert any diagonal segment into an L-bend so every segment is axis-aligned
// (strict 90-degree turns only).
function reorthogonalize(pts) {
  const out = [pts[0]]
  for (let i = 1; i < pts.length; i++) {
    const prev = out[out.length - 1]
    const cur = pts[i]
    if (Math.abs(cur[0] - prev[0]) > 0.5 && Math.abs(cur[1] - prev[1]) > 0.5) {
      out.push([cur[0], prev[1]])
    }
    out.push(cur)
  }
  return out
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

  const turretWires = sub.__turretWireIds || new Set()
  const wireItems = new Map()
  const walkWire = (el) => {
    if (!el?.elements) return
    for (const c of el.elements) {
      if (c.name === 'Item' && /wire$/.test(c.attributes?.identifier || '')) {
        if (turretWires.has(c.attributes.ID)) continue // turret cables stay put
        wireItems.set(c.attributes.ID, c)
      }
      walkWire(c)
    }
  }
  walkWire(root)

  // Collect parsed wire paths
  const parsed = new Map() // wid -> { wc, pts }
  for (const [wid, el] of wireItems) {
    const wn = wireNodes(el)
    if (wn) parsed.set(wid, wn)
  }
  const wids = [...parsed.keys()]
  if (wids.length < 2) return 0

  // Sample each path into points for corridor detection
  const samplePath = (pts, step = 10) => {
    const out = []
    for (let i = 0; i < pts.length - 1; i++) {
      const d = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
      const n = Math.max(1, Math.round(d / step))
      for (let j = 0; j < n; j++) {
        const t = j / n
        out.push([
          pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t,
          pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t,
        ])
      }
    }
    if (pts.length) out.push(pts[pts.length - 1])
    return out
  }
  const samples = new Map()
  for (const wid of wids) samples.set(wid, samplePath(parsed.get(wid).pts))

  // Spatial grid for fast neighbor queries
  const CELL = 20
  const buildGrid = (pts) => {
    const grid = new Map()
    pts.forEach((p, idx) => {
      const key = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`
      if (!grid.has(key)) grid.set(key, [])
      grid.get(key).push([idx, p])
    })
    return grid
  }
  const grids = new Map()
  for (const wid of wids) grids.set(wid, buildGrid(samples.get(wid)))

  // Fraction of s1 sample points that have a neighbor in grid2 within threshold
  const sharedFraction = (s1, grid2, threshold = 12) => {
    let cnt = 0
    for (const p of s1) {
      const gx = Math.floor(p[0] / CELL)
      const gy = Math.floor(p[1] / CELL)
      let found = false
      for (let dx = -1; dx <= 1 && !found; dx++) {
        for (let dy = -1; dy <= 1 && !found; dy++) {
          const cell = grid2.get(`${gx + dx},${gy + dy}`)
          if (!cell) continue
          for (const [, q] of cell) {
            if (Math.hypot(p[0] - q[0], p[1] - q[1]) < threshold) {
              found = true
              break
            }
          }
        }
      }
      if (found) cnt++
    }
    return s1.length ? cnt / s1.length : 0
  }

  // Union-find over corridor-sharing wires
  const parent = new Map(wids.map((w) => [w, w]))
  const find = (x) => {
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)))
      x = parent.get(x)
    }
    return x
  }
  const union = (a, b) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent.set(ra, rb)
  }
  for (let i = 0; i < wids.length; i++) {
    for (let j = i + 1; j < wids.length; j++) {
      const w1 = wids[i]
      const w2 = wids[j]
      const f1 = sharedFraction(samples.get(w1), grids.get(w2))
      const f2 = sharedFraction(samples.get(w2), grids.get(w1))
      if (Math.min(f1, f2) > 0.5) union(w1, w2)
    }
  }

  // Group into corridors
  const components = new Map()
  for (const w of wids) {
    const r = find(w)
    if (!components.has(r)) components.set(r, [])
    components.get(r).push(w)
  }

  let bundled = 0
  for (const comp of components.values()) {
    if (comp.length < 2) continue
    // stable order by first point
    comp.sort((a, b) => {
      const pa = parsed.get(a).pts[0]
      const pb = parsed.get(b).pts[0]
      return pa[0] - pb[0] || pa[1] - pb[1]
    })
    const n = comp.length
    comp.forEach((wid, idx) => {
      const { wc, pts } = parsed.get(wid)
      const amount = (idx - (n - 1) / 2) * spacing
      // axis-aligned offset keeps the path Manhattan, then re-orthogonalize
      // any skewed segment into a 90-degree bend
      setWireNodes(wc, reorthogonalize(orthOffset(pts, amount)))
      bundled++
    })
  }
  return bundled
}

/**
 * Manhattan-route every wire so cables only run horizontally/vertically and
 * turn at strict 90-degree angles. For each wire with >=2 device links, the
 * path is rebuilt as an L (one bend) or Z (two bends), choosing the variant
 * with fewest segments that stay over the hull. Endpoints land on the device
 * positions (game formula: x + w/2, y - h/2). Returns number of wires routed.
 */
export function manhattanRouteCables(sub) {
  const root = sub?.elements?.[0]
  if (!root) return 0

  // collect rects for "over hull" checks
  const structRects = []
  const allRects = []
  const walkRects = (el) => {
    if (!el?.elements) return
    for (const c of el.elements) {
      if ((c.name === 'Item' || c.name === 'Structure') && c.attributes?.rect) {
        const [x, y, w, h] = rectOf(c.attributes.rect)
        allRects.push([x, y, w, h])
        if (c.name === 'Structure') structRects.push([x, y, w, h])
      }
      walkRects(c)
    }
  }
  walkRects(root)
  const over = (x, y) =>
    allRects.some(([px, py, w, h]) => x - 2 <= px && px <= x + w + 2 && y - 2 <= py && py <= y + h + 2)
  const segClear = (p1, p2, steps = 24) => {
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      if (!over(p1[0] + (p2[0] - p1[0]) * t, p1[1] + (p2[1] - p1[1]) * t)) return false
    }
    return true
  }

  const turretWires = sub.__turretWireIds || new Set()
  const wireItems = new Map()
  const walkWire = (el) => {
    if (!el?.elements) return
    for (const c of el.elements) {
      if (c.name === 'Item' && /wire$/.test(c.attributes?.identifier || '')) {
        if (turretWires.has(c.attributes.ID)) continue // turret cables stay put
        wireItems.set(c.attributes.ID, c)
      }
      walkWire(c)
    }
  }
  walkWire(root)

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

  // hull bounding box for bounds-preference
  const hx0 = Math.min(...structRects.map((s) => s[0]))
  const hy0 = Math.min(...structRects.map((s) => s[1]))
  const hx1 = Math.max(...structRects.map((s) => s[0] + s[2]))
  const hy1 = Math.max(...structRects.map((s) => s[1] + s[3]))
  const MARGIN = 2
  const inBounds = (x, y) =>
    x >= hx0 - MARGIN && x <= hx1 + MARGIN && y >= hy0 - MARGIN && y <= hy1 + MARGIN
  const outsideCount = (p) => {
    let cnt = 0
    for (let i = 0; i < p.length - 1; i++) {
      for (let t = 0; t <= 10; t++) {
        const tt = t / 10
        if (!inBounds(p[i][0] + (p[i + 1][0] - p[i][0]) * tt, p[i][1] + (p[i + 1][1] - p[i][1]) * tt)) {
          cnt++
          break
        }
      }
    }
    return cnt
  }

  const TURRET_PAT = ['turrethardpoint', 'chaingun', 'coilgun', 'stungun', 'shotgun', 'howitzer', 'mortar', 'rocketlauncher', 'torpedolauncher']
  const isTurret = (item) => {
    const ident = (item.attributes?.identifier || '').toLowerCase()
    return TURRET_PAT.some((t) => ident.includes(t))
  }

  // hull corridor helper: find a y-line that is mostly over hull between two x values
  const corridorScore = (y, xStart, xEnd) => {
    const steps = 50
    let overCount = 0
    for (let i = 0; i <= steps; i++) {
      const x = xStart + ((xEnd - xStart) * i) / steps
      if (over(x, y)) overCount++
    }
    return overCount / (steps + 1)
  }

  const manhattan = (c1, c2) => {
    const [x1, y1] = c1
    const [x2, y2] = c2
    const mx = (x1 + x2) / 2
    const my = (y1 + y2) / 2
    const candidates = [
      [c1, [x2, y1], c2],
      [c1, [x1, y2], c2],
      [c1, [mx, y1], [mx, y2], c2],
      [c1, [x1, my], [x2, my], c2],
    ]
    // for long spans, add a corridor-based route that travels along a hull row
    const dist = Math.hypot(x2 - x1, y2 - y1)
    if (dist > 200) {
      const xLo = Math.min(x1, x2)
      const xHi = Math.max(x1, x2)
      const yCandidates = [y1, y2, (y1 + y2) / 2, y1 + (y2 - y1) * 0.3, y1 + (y2 - y1) * 0.7]
      let bestY = y1
      let bestScore = -1
      for (const cy of yCandidates) {
        const s = corridorScore(cy, xLo, xHi)
        if (s > bestScore) {
          bestScore = s
          bestY = cy
        }
      }
      if (bestScore > 0.5) {
        candidates.push([c1, [x1, bestY], [x2, bestY], c2])
      }
    }
    const air = (p) => {
      let ac = 0
      for (let i = 0; i < p.length - 1; i++) if (!segClear(p[i], p[i + 1])) ac++
      return ac
    }
    // prefer paths that stay inside hull bounds, then fewest segments, then least air
    candidates.sort(
      (a, b) => outsideCount(a) - outsideCount(b) || a.length - b.length || air(a) - air(b)
    )
    return candidates[0]
  }

  let routed = 0
  const turretWireIds = new Set()
  for (const [wid, wireEl] of wireItems) {
    const devs = links.get(wid) || []
    if (devs.length < 2) continue
    const wn = wireNodes(wireEl)
    if (!wn) continue
    const p1 = itemPosition(devs[0].attributes.rect)
    const p2 = itemPosition(devs[1].attributes.rect)
    setWireNodes(wn.wc, manhattan(p1, p2))
    if (devs.some(isTurret)) turretWireIds.add(wid)
    routed++
  }
  // stash turret wire ids so beautifyCables can skip them
  sub.__turretWireIds = turretWireIds
  return routed
}