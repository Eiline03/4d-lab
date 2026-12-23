"use strict";
// 4D geometry. Points are column vectors [x, y, z, w, 1] in homogeneous coordinates.
const planes = [
  [0, 1],
  [0, 2],
  [1, 2],
  [0, 3],
  [1, 3],
  [2, 3],
];
const planeNames = ["XY", "XZ", "YZ", "XW", "YW", "ZW"];
const axisNames = ["X", "Y", "Z", "W"];
const colors = ["#65dfcf", "#aeb0ff", "#6daeff", "#ffb36b"];
const TAU = 2 * Math.PI;
const SPHERE_RADIUS = 1.65;
const DEFAULT_RADII = [1.15, 1.15];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const shapes = {
  tesseract: {
    name: "Тессеракт",
    genitive: "тессеракта",
    kind: "4D-тело",
    description:
      "Правильный гиперкуб: 16 вершин, 32 ребра, 24 квадрата и 8 кубических ячеек.",
    legend: [
      ["X", 0],
      ["Y", 1],
      ["Z", 2],
      ["W", 3],
    ],
    smooth: false,
  },
  cell24: {
    name: "24-ячейник",
    genitive: "24-ячейника",
    kind: "4D-тело",
    description:
      "Правильный многогранник с 24 вершинами, 96 рёбрами, 96 треугольными гранями и 24 октаэдрическими ячейками. Не имеет прямого аналога среди правильных многогранников в 3D.",
    legend: [["Рёбра", 0]],
    smooth: false,
  },
  sphere: {
    name: "Гиперсфера",
    genitive: "гиперсферы",
    kind: "3D-поверхность в 4D",
    description:
      "Поверхность 4D-шара: x² + y² + z² + w² = R². Вращение меняет сетку, но не форму идеальной гиперсферы. Сечение W = const — обычная сфера, точка или пустое множество.",
    legend: [
      ["Долгота", 0],
      ["Широта", 1],
      ["W-меридианы", 3],
    ],
    smooth: true,
  },
  torus: {
    name: "Тор Клиффорда",
    genitive: "тора Клиффорда",
    kind: "2D-поверхность в 4D",
    description:
      "Произведение двух окружностей в независимых плоскостях XY и ZW. Можно независимо менять их радиусы. При равных радиусах это классический симметричный тор Клиффорда.",
    legend: [
      ["XY-окружности", 0],
      ["ZW-окружности", 3],
    ],
    smooth: true,
  },
};
function identity5() {
  return Array.from({ length: 5 }, (_, i) =>
    Array.from({ length: 5 }, (_, j) => (i === j ? 1 : 0)),
  );
}
function multiply5(a, b) {
  return a.map((row) =>
    b[0].map((_, j) => row.reduce((sum, v, k) => sum + v * b[k][j], 0)),
  );
}
function rotation5(a, b, deg) {
  const m = identity5(),
    r = (deg * Math.PI) / 180,
    c = Math.cos(r),
    s = Math.sin(r);
  m[a][a] = c;
  m[a][b] = -s;
  m[b][a] = s;
  m[b][b] = c;
  return m;
}
function transformMatrix(scale, angles, translation) {
  const s = identity5();
  for (let i = 0; i < 4; i++) s[i][i] = scale;
  let m = s;
  planes.forEach(([a, b], i) => {
    m = multiply5(rotation5(a, b, angles[i]), m);
  });
  const t = identity5();
  translation.forEach((v, i) => {
    t[i][4] = v;
  });
  return multiply5(t, m);
}
function applyMatrix(m, v) {
  return m
    .slice(0, 4)
    .map(
      (row) =>
        row[0] * v[0] + row[1] * v[1] + row[2] * v[2] + row[3] * v[3] + row[4],
    );
}
function project4(v, mode, d) {
  if (mode === "orthographic") return v.slice(0, 3);
  const f = d / (d - v[3]);
  return v.slice(0, 3).map((x) => x * f);
}
function tesseractGeometry() {
  const vertices = Array.from({ length: 16 }, (_, i) =>
      Array.from({ length: 4 }, (_, j) => (i & (1 << j) ? 1 : -1)),
    ),
    edges = [],
    faces = [];
  for (let i = 0; i < 16; i++)
    for (let j = 0; j < 4; j++)
      if (!(i & (1 << j))) edges.push([i, i | (1 << j), j]);
  for (let a = 0; a < 4; a++)
    for (let b = a + 1; b < 4; b++)
      for (let i = 0; i < 16; i++)
        if (!(i & (1 << a)) && !(i & (1 << b)))
          faces.push([i, i | (1 << a), i | (1 << a) | (1 << b), i | (1 << b)]);
  return { vertices, edges, faces };
}
function cell24Geometry() {
  // D4 roots: all permutations of (±sqrt(2), ±sqrt(2), 0, 0). Circumradius = 2.
  const vertices = [],
    edges = [],
    faces = [],
    r = Math.SQRT2;
  for (let a = 0; a < 4; a++)
    for (let b = a + 1; b < 4; b++)
      for (const p of [-r, r])
        for (const q of [-r, r]) {
          const v = [0, 0, 0, 0];
          v[a] = p;
          v[b] = q;
          vertices.push(v);
        }
  const adjacent = vertices.map(() => Array(vertices.length).fill(false));
  for (let i = 0; i < vertices.length; i++)
    for (let j = i + 1; j < vertices.length; j++) {
      const d2 = vertices[i].reduce(
        (s, x, k) => s + (x - vertices[j][k]) ** 2,
        0,
      );
      if (Math.abs(d2 - 4) < 1e-8) {
        edges.push([i, j, 0]);
        adjacent[i][j] = adjacent[j][i] = true;
      }
    }
  // Its 2-faces are exactly the triangles of mutually adjacent vertices.
  for (let i = 0; i < vertices.length; i++)
    for (let j = i + 1; j < vertices.length; j++)
      if (adjacent[i][j])
        for (let k = j + 1; k < vertices.length; k++)
          if (adjacent[i][k] && adjacent[j][k]) faces.push([i, j, k]);
  return { vertices, edges, faces };
}
function unitSphereMesh(lat = 8, lon = 18) {
  const vertices = [[0, 1, 0]],
    edges = [],
    rings = [];
  for (let i = 1; i < lat; i++) {
    const ring = [],
      theta = (Math.PI * i) / lat;
    for (let j = 0; j < lon; j++) {
      const phi = (TAU * j) / lon;
      ring.push(vertices.length);
      vertices.push([
        Math.sin(theta) * Math.cos(phi),
        Math.cos(theta),
        Math.sin(theta) * Math.sin(phi),
      ]);
    }
    rings.push(ring);
  }
  const south = vertices.length;
  vertices.push([0, -1, 0]);
  rings.forEach((ring, i) =>
    ring.forEach((id, j) => {
      edges.push([id, ring[(j + 1) % lon], 0]);
      edges.push([id, i === 0 ? 0 : rings[i - 1][j], 1]);
      if (i === rings.length - 1) edges.push([id, south, 1]);
    }),
  );
  return { vertices, edges };
}
function hypersphereGeometry(radius = SPHERE_RADIUS) {
  // Parametrisation: (R sin χ * unit sphere in R³, R cos χ).
  // Every sampled point lies on S³; the wireframe approximates its coordinate curves.
  const unit = unitSphereMesh(6, 14),
    vertices = [[0, 0, 0, radius]],
    edges = [],
    rings = [],
    nW = 8;
  for (let k = 1; k < nW; k++) {
    const chi = (Math.PI * k) / nW,
      ring = [],
      rho = radius * Math.sin(chi),
      w = radius * Math.cos(chi);
    for (const p of unit.vertices) {
      ring.push(vertices.length);
      vertices.push([p[0] * rho, p[1] * rho, p[2] * rho, w]);
    }
    for (const [a, b, col] of unit.edges) edges.push([ring[a], ring[b], col]);
    ring.forEach((id, j) => edges.push([id, k === 1 ? 0 : rings[k - 2][j], 3]));
    rings.push(ring);
  }
  const last = vertices.length;
  vertices.push([0, 0, 0, -radius]);
  rings.at(-1).forEach((id) => edges.push([id, last, 3]));
  return { vertices, edges, faces: [] };
}
function torusPoint(u, v, r1, r2) {
  return [
    r1 * Math.cos(u),
    r1 * Math.sin(u),
    r2 * Math.cos(v),
    r2 * Math.sin(v),
  ];
}
function torusGeometry(r1, r2, n = 28) {
  const vertices = [],
    edges = [];
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      vertices.push(torusPoint((TAU * i) / n, (TAU * j) / n, r1, r2));
      const a = i * n + j;
      edges.push([a, ((i + 1) % n) * n + j, 0], [a, i * n + ((j + 1) % n), 3]);
    }
  return { vertices, edges, faces: [] };
}
const fixedGeometry = {
  tesseract: tesseractGeometry(),
  cell24: cell24Geometry(),
  sphere: hypersphereGeometry(),
};
let torusCache = { key: null, geometry: null };
function getGeometry(shape, radii = DEFAULT_RADII) {
  if (shape !== "torus") return fixedGeometry[shape];
  const key = radii.join(":");
  if (torusCache.key !== key)
    torusCache = { key, geometry: torusGeometry(...radii) };
  return torusCache.geometry;
}
// Deduplicated graph for intersections. Only points and segments, no filled faces.
function sectionGraph(eps = 1e-7) {
  const vertices = [],
    edges = [],
    unique = new Set();
  return {
    vertices,
    edges,
    add(p) {
      let idx = vertices.findIndex((q) =>
        q.every((x, j) => Math.abs(x - p[j]) <= eps),
      );
      if (idx < 0) {
        idx = vertices.length;
        vertices.push(p);
      }
      return idx;
    },
    connect(a, b, col = 0) {
      if (a === b) return;
      const k = a < b ? a + ":" + b : b + ":" + a;
      if (!unique.has(k)) {
        unique.add(k);
        edges.push([a, b, col]);
      }
    },
  };
}
// Exact polyhedral section from intersections with every 2-face (triangles or squares).
function sectionGeometry(vertices, w, faces) {
  const eps = 1e-7,
    g = sectionGraph(eps);
  for (const face of faces) {
    const pv = face.map((i) => vertices[i]);
    if (pv.every((v) => Math.abs(v[3] - w) <= eps)) {
      const ids = pv.map((v) => g.add([v[0], v[1], v[2], w]));
      ids.forEach((id, j) => g.connect(id, ids[(j + 1) % ids.length]));
      continue;
    }
    const ids = [];
    for (let i = 0; i < pv.length; i++) {
      const a = pv[i],
        b = pv[(i + 1) % pv.length],
        da = a[3] - w,
        db = b[3] - w;
      if (Math.abs(da) <= eps) {
        const id = g.add([a[0], a[1], a[2], w]);
        if (!ids.includes(id)) ids.push(id);
      }
      if ((da > eps && db < -eps) || (da < -eps && db > eps)) {
        const t = da / (da - db);
        const id = g.add([
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t,
          a[2] + (b[2] - a[2]) * t,
          w,
        ]);
        if (!ids.includes(id)) ids.push(id);
      }
    }
    if (ids.length === 2) g.connect(ids[0], ids[1]);
    if (ids.length > 2) {
      let best = -1,
        pair = [];
      for (let i = 0; i < ids.length; i++)
        for (let j = i + 1; j < ids.length; j++) {
          const d = g.vertices[ids[i]].reduce(
            (s, x, k) => s + (x - g.vertices[ids[j]][k]) ** 2,
            0,
          );
          if (d > best) {
            best = d;
            pair = [ids[i], ids[j]];
          }
        }
      g.connect(pair[0], pair[1]);
    }
  }
  return { vertices: g.vertices, edges: g.edges };
}
function sphereSection(matrix, w, radius = SPHERE_RADIUS) {
  const center = matrix.slice(0, 4).map((row) => row[4]);
  const r = radius * Math.hypot(...matrix[0].slice(0, 4)),
    delta = w - center[3],
    r2 = r * r - delta * delta;
  if (r2 < -1e-8) return { vertices: [], edges: [] };
  if (r2 <= 1e-8) return { vertices: [[...center.slice(0, 3), w]], edges: [] };
  const radius3 = Math.sqrt(r2),
    mesh = unitSphereMesh(10, 24);
  return {
    vertices: mesh.vertices.map((p) => [
      center[0] + radius3 * p[0],
      center[1] + radius3 * p[1],
      center[2] + radius3 * p[2],
      w,
    ]),
    edges: mesh.edges.map(([a, b]) => [a, b, 0]),
  };
}
// Analytic torus slice. Solve A cos(p) + B cos(q) = w - centerW;
// sample both solution branches over exactly the allowed intervals, including tangencies.
function torusSection(matrix, w, r1, r2) {
  const row = matrix[3],
    phi = Math.atan2(row[1], row[0]),
    psi = Math.atan2(row[3], row[2]);
  const Au = r1 * Math.hypot(row[0], row[1]),
    Av = r2 * Math.hypot(row[2], row[3]);
  const swapped = Au > Av,
    A = swapped ? Av : Au,
    B = swapped ? Au : Av,
    k = w - row[4],
    eps = 1e-8;
  const g = sectionGraph(2e-6);
  if (Math.abs(k) > A + B + eps || B < eps) return { vertices: [], edges: [] };
  let intervals;
  if (A < eps) intervals = [[0, TAU]];
  else {
    const lo = (k - B) / A,
      hi = (k + B) / A;
    if (lo > 1 + eps || hi < -1 - eps) return { vertices: [], edges: [] };
    const a = Math.acos(clamp(hi, -1, 1)),
      b = Math.acos(clamp(lo, -1, 1));
    intervals = [
      [a, b],
      [TAU - b, TAU - a],
    ];
  }
  for (const [a, b] of intervals) {
    const n = b - a < eps ? 0 : Math.max(1, Math.ceil((128 * (b - a)) / TAU));
    for (const sign of [-1, 1]) {
      let previous = null;
      for (let i = 0; i <= n; i++) {
        const p = n === 0 ? a : a + ((b - a) * i) / n;
        let cosq = clamp((k - A * Math.cos(p)) / B, -1, 1);
        if (Math.abs(Math.abs(cosq) - 1) < 1e-12) cosq = Math.sign(cosq);
        const q = sign * Math.acos(cosq);
        const u = (swapped ? q : p) + phi,
          v = (swapped ? p : q) + psi;
        const v4 = applyMatrix(matrix, torusPoint(u, v, r1, r2));
        v4[3] = w;
        const id = g.add(v4);
        if (previous !== null) g.connect(previous, id);
        previous = id;
      }
    }
  }
  return { vertices: g.vertices, edges: g.edges };
}
function getSection(shape, g, transformed, matrix, w, radii) {
  if (shape === "sphere") return sphereSection(matrix, w);
  if (shape === "torus") return torusSection(matrix, w, ...radii);
  return sectionGeometry(transformed, w, g.faces);
}
function getWBounds(shape, transformed, matrix, radii) {
  const row = matrix[3],
    center = row[4];
  let extent;
  if (shape === "sphere")
    extent = SPHERE_RADIUS * Math.hypot(...row.slice(0, 4));
  else if (shape === "torus")
    extent =
      radii[0] * Math.hypot(row[0], row[1]) +
      radii[1] * Math.hypot(row[2], row[3]);
  else {
    const ws = transformed.map((p) => p[3]);
    return [Math.min(...ws), Math.max(...ws)];
  }
  return [center - extent, center + extent];
}
