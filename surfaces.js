"use strict";
// Geometry of visible 3D surfaces, separate from the 4D transformations.
const v3sub = (a, b) => a.map((x, i) => x - b[i]);
const v3dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const v3cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const v3unit = (a) => {
  const n = Math.hypot(...a);
  return n > 1e-14 ? a.map((x) => x / n) : [0, 0, 1];
};

function convexHull2D(ids, points, u, v, origin, eps) {
  const q = ids.map((i) => {
    const d = v3sub(points[i], origin);
    return { i, x: v3dot(d, u), y: v3dot(d, v) };
  });
  q.sort((a, b) => a.x - b.x || a.y - b.y);
  const orient = (a, b, c) =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const half = (arr) => {
    const h = [];
    for (const p of arr) {
      while (h.length > 1 && orient(h[h.length - 2], h[h.length - 1], p) <= eps)
        h.pop();
      h.push(p);
    }
    return h;
  };
  const l = half(q),
    r = half([...q].reverse());
  return l
    .slice(0, -1)
    .concat(r.slice(0, -1))
    .map((p) => p.i);
}
// Supporting planes of convex projected polytopes. At most a few dozen points;
// merge coplanar supporting triples, extract the 2D boundary and triangulate it.
function convexSurface(input) {
  const points = [],
    eps = 1e-7 * Math.max(1, ...input.map((p) => Math.hypot(...p)));
  for (const p of input)
    if (!points.some((q) => Math.hypot(...v3sub(p, q)) <= eps)) points.push(p);
  const triangles = [],
    edges = [],
    edgeSet = new Set(),
    faces = new Set();
  const addEdge = (a, b) => {
    if (a === b) return;
    const k = a < b ? a + ":" + b : b + ":" + a;
    if (!edgeSet.has(k)) {
      edgeSet.add(k);
      edges.push([a, b]);
    }
  };
  for (let i = 0; i < points.length; i++)
    for (let j = i + 1; j < points.length; j++)
      for (let k = j + 1; k < points.length; k++) {
        const a = points[i],
          cross = v3cross(v3sub(points[j], a), v3sub(points[k], a));
        const len = Math.hypot(...cross);
        if (len <= eps * eps) continue;
        let n = cross.map((x) => x / len);
        const distances = points.map((p) => v3dot(v3sub(p, a), n));
        let pos = false,
          neg = false;
        for (const d of distances) {
          if (d > eps) pos = true;
          else if (d < -eps) neg = true;
          if (pos && neg) break;
        }
        if (pos && neg) continue;
        if (pos) n = n.map((x) => -x);
        const ids = distances
          .map((x, i) => (Math.abs(x) <= eps ? i : -1))
          .filter((i) => i >= 0);
        const key = ids.join(",");
        if (faces.has(key)) continue;
        faces.add(key);
        const u = v3unit(v3sub(points[j], a)),
          v = v3cross(n, u);
        const hull = convexHull2D(ids, points, u, v, a, eps * eps);
        if (hull.length < 3) continue;
        for (let t = 1; t + 1 < hull.length; t++)
          triangles.push([hull[0], hull[t], hull[t + 1]]);
        hull.forEach((id, t) => addEdge(id, hull[(t + 1) % hull.length]));
      }
  if (!triangles.length && points.length >= 2) {
    let best = -1,
      pair = [0, 1];
    for (let a = 0; a < points.length; a++)
      for (let b = a + 1; b < points.length; b++) {
        const d = Math.hypot(...v3sub(points[a], points[b]));
        if (d > best) {
          best = d;
          pair = [a, b];
        }
      }
    addEdge(...pair);
  }
  return { points, triangles, edges, smooth: false };
}
// UV sphere directions and consistently oriented triangles; poles are not duplicated.
function sphereSurface(map, lat = 20, lon = 36) {
  const points = [map([0, 1, 0])],
    triangles = [],
    edges = [],
    rings = [];
  for (let i = 1; i < lat; i++) {
    const ring = [],
      theta = (Math.PI * i) / lat;
    for (let j = 0; j < lon; j++) {
      const phi = (TAU * j) / lon;
      ring.push(points.length);
      points.push(
        map([
          Math.sin(theta) * Math.cos(phi),
          Math.cos(theta),
          Math.sin(theta) * Math.sin(phi),
        ]),
      );
    }
    rings.push(ring);
  }
  const south = points.length;
  points.push(map([0, -1, 0]));
  for (let i = 0; i < rings.length; i++)
    for (let j = 0; j < lon; j++) {
      const a = rings[i][j],
        b = rings[i][(j + 1) % lon];
      edges.push([a, b]);
      if (i === 0) {
        triangles.push([0, b, a]);
        edges.push([0, a]);
      }
      if (i + 1 < rings.length) {
        const c = rings[i + 1][j],
          d = rings[i + 1][(j + 1) % lon];
        triangles.push([a, b, c], [b, d, c]);
        edges.push([a, c]);
      } else {
        triangles.push([a, b, south]);
        edges.push([a, south]);
      }
    }
  return { points, triangles, edges, smooth: true };
}
function orthogonalBasis4(n) {
  const basis = [];
  for (let i = 0; i < 4; i++) {
    let u = Array.from(
      { length: 4 },
      (_, j) => (i === j ? 1 : 0) - n[i] * n[j],
    );
    for (const b of basis) {
      const d = v3dot(u, b);
      u = u.map((x, j) => x - d * b[j]);
    }
    const len = Math.hypot(...u);
    if (len > 1e-8) basis.push(u.map((x) => x / len));
    if (basis.length === 3) break;
  }
  return basis;
}
// S³ projects to a 3D region. Its visible boundary consists of rays tangent
// to the hypersphere. Sample the S² of tangent points, not its interior wire grid.
function hypersphereSurface(matrix, mode, d, w) {
  const center = matrix.slice(0, 4).map((row) => row[4]);
  const radius = SPHERE_RADIUS * Math.hypot(...matrix[0].slice(0, 4));
  if (mode === "slice") {
    const q = radius * radius - (w - center[3]) ** 2;
    if (q < -1e-8) return { points: [], triangles: [], edges: [] };
    if (q <= 1e-8)
      return { points: [center.slice(0, 3)], triangles: [], edges: [] };
    const r = Math.sqrt(q);
    return sphereSurface((u) => u.map((x, i) => center[i] + r * x));
  }
  if (mode === "orthographic")
    return sphereSurface((u) => u.map((x, i) => center[i] + radius * x));
  const eye = [0, 0, 0, d],
    delta = v3sub(eye, center),
    distance = Math.hypot(...delta);
  if (distance <= radius) return { points: [], triangles: [], edges: [] }; // not reachable with current sliders
  const n = delta.map((x) => x / distance),
    basis = orthogonalBasis4(n);
  const base = center.map((x, i) => x + (n[i] * radius * radius) / distance);
  const rr = radius * Math.sqrt(1 - (radius / distance) ** 2);
  return sphereSurface((u) =>
    project4(
      base.map(
        (x, i) => x + rr * basis.reduce((s, b, j) => s + u[j] * b[i], 0),
      ),
      mode,
      d,
    ),
  );
}
function torusSurface(xyz, originalEdges) {
  const n = Math.round(Math.sqrt(xyz.length)),
    triangles = [];
  if (n * n !== xyz.length)
    return { points: xyz, triangles, edges: originalEdges, smooth: true };
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const a = i * n + j,
        b = ((i + 1) % n) * n + j,
        c = ((i + 1) % n) * n + ((j + 1) % n),
        d = i * n + ((j + 1) % n);
      triangles.push([a, b, c], [a, c, d]);
    }
  return { points: xyz, triangles, edges: originalEdges, smooth: true };
}
function buildSurface(shape, mode, scene, matrix, d, w) {
  if (shape === "sphere") return hypersphereSurface(matrix, mode, d, w);
  if (shape === "torus")
    return mode === "slice"
      ? { points: scene.xyz, triangles: [], edges: scene.edges, smooth: false }
      : torusSurface(scene.xyz, scene.edges);
  return convexSurface(scene.xyz);
}
