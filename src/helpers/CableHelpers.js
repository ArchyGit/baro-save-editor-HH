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