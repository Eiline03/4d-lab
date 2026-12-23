"use strict";
// ----- App state -----
const $ = (id) => document.getElementById(id);
const initialCamera = () => ({
  yaw: -0.58,
  pitch: 0.38,
  zoom: 1,
  target: [0, 0, 0],
});
const W_PLANES = [3, 4, 5];
const COMBINED_W = planeNames.length;
const BASE_ROTATION_SPEED = 35;
const DEFAULT_W_SPEEDS = [1, 1, 1];
const state = {
  renderMode: "wire",
  opacity: 1,
  linkW: false,
  wSpeeds: [...DEFAULT_W_SPEEDS],
  shape: "tesseract",
  radii: [...DEFAULT_RADII],
  angles: [0, 0, 0, 0, 0, 0],
  translation: [0, 0, 0, 0],
  scale: 1,
  distance: 8,
  slice: 0,
  mode: "perspective",
  camera: initialCamera(),
  playing: false,
  plane: 3,
  showVertices: true,
  showLabels: false,
  showGrid: true,
  selected: null,
};
const canvas = $("canvas"),
  ctx = canvas.getContext("2d");
const gridCanvas = $("gridCanvas"),
  gridCtx = gridCanvas.getContext("2d");
const surfaceRenderer = new SurfaceRenderer(
  $("surfaceCanvas"),
  $("surfaceFallbackCanvas"),
  invalidate,
);
let viewport = { w: 1, h: 1, dpr: 1 },
  matrix = identity5(),
  sceneData = null,
  screenPoints = [],
  needsDraw = true,
  prevTime = null;
const ranges = {};
// CSS is the single source of truth for both DOM controls and the Canvas palette.
const axisVarNames = ["x", "y", "z", "w"];
const canvasTheme = {};
function refreshCanvasTheme() {
  const css = getComputedStyle(document.documentElement);
  const read = (name) => css.getPropertyValue("--" + name).trim();
  axisVarNames.forEach((name, i) => {
    colors[i] = read(name);
  });
  canvasTheme.axisText = axisVarNames.map((name) => read(name + "-text"));
  for (const key of [
    "grid",
    "origin",
    "point",
    "selected",
    "label",
    "label-halo",
    "empty",
    "empty-sub",
  ])
    canvasTheme[key] = read("canvas-" + key);
  canvasTheme.light = themeManager.resolved === "light";
  canvasTheme.materials = {};
  for (const name of ["tesseract", "cell24", "sphere", "torus"])
    canvasTheme.materials[name] = {
      fill: read("material-" + name),
      edge: read("material-edge"),
    };
  invalidate();
}
$("themeSelect").value = themeManager.preference;
$("themeSelect").addEventListener("change", (e) =>
  themeManager.set(e.target.value),
);
themeManager.subscribe((_mode, preference) => {
  $("themeSelect").value = preference;
  refreshCanvasTheme();
});
refreshCanvasTheme();
function format(v, digits = 2) {
  return (Math.abs(v) < 0.00005 ? 0 : v).toFixed(digits);
}
function range(
  parent,
  key,
  label,
  min,
  max,
  step,
  get,
  set,
  formatter,
  axis = null,
) {
  const box = document.createElement("div");
  box.className = "range";
  const line = document.createElement("div");
  line.className = "range-line";
  const lab = document.createElement("label");
  lab.htmlFor = key;
  lab.textContent = label;
  if (axis !== null) lab.style.color = "var(--" + axisVarNames[axis] + "-text)";
  const out = document.createElement("output");
  out.htmlFor = key;
  const input = document.createElement("input");
  input.id = key;
  input.type = "range";
  input.min = min;
  input.max = max;
  input.step = step;
  if (axis !== null) {
    const color = "var(--" + axisVarNames[axis] + ")";
    input.style.accentColor = color;
    input.style.setProperty("--range-color", color);
  }
  line.append(lab, out);
  box.append(line, input);
  parent.append(box);
  const sync = () => {
    input.value = get();
    out.textContent = formatter(get());
    // Read the actual range value so the fill follows the browser's snapped thumb.
    const progress = clamp(
      ((Number(input.value) - min) / (max - min)) * 100,
      0,
      100,
    );
    input.style.setProperty("--range-progress", progress + "%");
  };
  input.addEventListener("input", () => {
    set(+input.value);
    if (state.mode === "slice" && key !== "zoom") state.selected = null;
    sync();
    invalidate();
  });
  ranges[key] = { sync };
  sync();
  return box;
}
function setRotationAngle(index, value) {
  state.angles[index] = value;
  if (state.linkW && W_PLANES.includes(index)) {
    for (const i of W_PLANES) {
      state.angles[i] = value;
      ranges["rot" + planeNames[i]].sync();
    }
  }
}
range(
  $("opacityControls"),
  "opacity",
  "Непрозрачность",
  0,
  100,
  1,
  () => state.opacity * 100,
  (v) => (state.opacity = v / 100),
  (v) => Math.round(v) + "%",
);
function setRenderMode(value) {
  if (!["wire", "solid", "solidEdges"].includes(value)) return;
  state.renderMode = value;
  state.selected = null;
  $("renderSelect").value = value;
  $("surfaceControls").classList.toggle("hidden", value === "wire");
  invalidate();
}
$("renderSelect").addEventListener("change", (e) =>
  setRenderMode(e.target.value),
);
setRenderMode(state.renderMode);
planeNames.forEach((name, i) =>
  range(
    $("rotationControls"),
    "rot" + name,
    name,
    -180,
    180,
    1,
    () => state.angles[i],
    (v) => setRotationAngle(i, v),
    (v) => Math.round(v) + "°",
    i >= 3 ? 3 : null,
  ),
);
$("linkWAngles").checked = state.linkW;
$("linkWAngles").addEventListener("change", (e) => {
  state.linkW = e.target.checked;
});
axisNames.forEach((name, i) =>
  range(
    $("translationControls"),
    "move" + name,
    name,
    -3,
    3,
    0.05,
    () => state.translation[i],
    (v) => (state.translation[i] = v),
    (v) => format(v),
    i,
  ),
);
range(
  $("scaleControls"),
  "scale",
  "Размер",
  0.3,
  1.8,
  0.01,
  () => state.scale,
  (v) => (state.scale = v),
  (v) => format(v) + "×",
);
range(
  $("cameraControls"),
  "zoom",
  "Приближение",
  0.08,
  3,
  0.01,
  () => state.camera.zoom,
  (v) => (state.camera.zoom = v),
  (v) => format(v) + "×",
);
range(
  $("distanceControls"),
  "distance",
  "Расстояние d",
  7,
  14,
  0.1,
  () => state.distance,
  (v) => (state.distance = v),
  (v) => format(v, 1),
);
range(
  $("torusControls"),
  "radiusXY",
  "Радиус XY",
  0.35,
  1.35,
  0.01,
  () => state.radii[0],
  (v) => {
    state.radii[0] = v;
    state.selected = null;
  },
  (v) => format(v),
  0,
);
range(
  $("torusControls"),
  "radiusZW",
  "Радиус ZW",
  0.35,
  1.35,
  0.01,
  () => state.radii[1],
  (v) => {
    state.radii[1] = v;
    state.selected = null;
  },
  (v) => format(v),
  3,
);
range(
  $("sliceControls"),
  "sectionW",
  "Плоскость W",
  -7,
  7,
  0.05,
  () => state.slice,
  (v) => {
    state.slice = v;
    state.selected = null;
  },
  (v) => format(v),
  3,
);
planeNames.forEach((name, i) => {
  let o = document.createElement("option");
  o.value = i;
  o.textContent = "Плоскость " + name;
  $("animationPlane").append(o);
});
const combinedOption = document.createElement("option");
combinedOption.value = COMBINED_W;
combinedOption.textContent = "XW + YW + ZW";
$("animationPlane").append(combinedOption);
W_PLANES.forEach((index, i) =>
  range(
    $("combinedSpeedControls"),
    "speed" + planeNames[index],
    planeNames[index],
    -3,
    3,
    0.1,
    () => state.wSpeeds[i],
    (v) => (state.wSpeeds[i] = v),
    (v) => (v > 0 ? "+" : "") + format(v, 1) + "×",
    3,
  ),
);
function setAnimationMode(value) {
  state.plane = value;
  $("animationPlane").value = value;
  $("combinedControls").classList.toggle("hidden", value !== COMBINED_W);
  prevTime = null;
  invalidate();
}
$("animationPlane").addEventListener("change", (e) =>
  setAnimationMode(+e.target.value),
);
setAnimationMode(state.plane);
function invalidate() {
  needsDraw = true;
}
function syncRanges() {
  Object.values(ranges).forEach((x) => x.sync());
}
function setPlaying(v) {
  state.playing = v;
  $("play").textContent = v ? "Ⅱ Пауза" : "▶ Запустить";
  $("play").setAttribute("aria-pressed", String(v));
  prevTime = null;
  invalidate();
}
$("play").addEventListener("click", () => setPlaying(!state.playing));
function updateShapeUI() {
  const shape = shapes[state.shape];
  $("shapeName").textContent = shape.name;
  $("shapeKind").textContent = shape.kind;
  $("shapeDescription").textContent = shape.description;
  $("shapeSelect").value = state.shape;
  $("torusControls").classList.toggle("hidden", state.shape !== "torus");
  $("radiusNote").classList.toggle("hidden", state.shape !== "torus");
  $("pointsLabel").textContent = shape.smooth ? "Узлы сетки" : "Вершины";
  const legend = $("projectLegend");
  legend.replaceChildren();
  for (const [label, col] of shape.legend) {
    const span = document.createElement("span"),
      dot = document.createElement("span");
    dot.className = "dot";
    dot.style.color = "var(--" + axisVarNames[col] + ")";
    span.append(dot, document.createTextNode(label));
    legend.append(span);
  }
  if (state.shape === "tesseract") {
    const desc = document.createElement("span");
    desc.className = "legend-description";
    desc.textContent = "Направления исходных рёбер";
    legend.append(desc);
  }
}
function setShape(id) {
  if (!shapes[id]) return;
  state.shape = id;
  state.selected = null;
  updateShapeUI();
  setMode(state.mode);
}
$("shapeSelect").addEventListener("change", (e) => setShape(e.target.value));
function setMode(mode) {
  state.mode = mode;
  state.selected = null;
  document
    .querySelectorAll("[data-mode]")
    .forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.mode === mode)),
    );
  const section = mode === "slice",
    perspective = mode === "perspective";
  $("viewTitle").textContent =
    (section ? "Сечение " : "Проекция ") + shapes[state.shape].genitive;
  $("viewSubtitle").textContent = section
    ? "Объект ∩ (W = const) → 3D → экран"
    : "4D → 3D → экран";
  const sliceType =
    state.shape === "sphere"
      ? "Сферическое сечение"
      : state.shape === "torus"
        ? "Кривые сечения"
        : "Рёбра сечения";
  $("sliceLegendLabel").textContent = sliceType + " W = const";
  $("projectionTitle").textContent = section
    ? "Гиперплоскость сечения"
    : "4D-камера";
  $("projectionDetail").textContent = section
    ? "W = const"
    : perspective
      ? "Перспектива"
      : "Ортография";
  $("distanceControls").classList.toggle("hidden", !perspective);
  $("sliceControls").classList.toggle("hidden", !section);
  $("projectLegend").classList.toggle("hidden", section);
  $("sliceLegend").classList.toggle("hidden", !section);
  $("projectionNote").textContent = section
    ? state.shape === "sphere"
      ? "Сечение гиперсферы вычисляется аналитически. Сдвигайте W, чтобы увидеть появление, рост и исчезновение сферы."
      : state.shape === "torus"
        ? "Сечение тора — одна или несколько кривых, отдельные точки или пустое множество. Оно вычисляется по уравнению поверхности."
        : "Сечение показывает каркас пересечения тела гиперплоскостью W = const. Сдвигайте плоскость или сам объект по W."
    : perspective
      ? "Координата W влияет на размер проекции: множитель d / (d − W). При увеличении W объект кажется ближе."
      : "При проекции W отбрасывается. Сдвиг по W не меняет изображение, потому что перенос выполняется после вращения. Вращения XW, YW, ZW изменяют видимые координаты вершин.";
  invalidate();
}
document
  .querySelectorAll("[data-mode]")
  .forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
["showVertices", "showLabels", "showGrid"].forEach((id) =>
  $(id).addEventListener("change", (e) => {
    state[id] = e.target.checked;
    invalidate();
  }),
);
function resetView() {
  state.camera = initialCamera();
  ranges.zoom.sync();
  invalidate();
}
$("resetView").addEventListener("click", resetView);
$("resetAll").addEventListener("click", () => {
  setPlaying(false);
  state.angles.fill(0);
  state.translation.fill(0);
  state.radii = [...DEFAULT_RADII];
  state.scale = 1;
  state.opacity = 1;
  state.distance = 8;
  state.slice = 0;
  state.wSpeeds = [...DEFAULT_W_SPEEDS];
  state.linkW = false;
  state.selected = null;
  state.showVertices = true;
  state.showLabels = false;
  state.showGrid = true;
  ["showVertices", "showLabels", "showGrid"].forEach(
    (id) => ($(id).checked = state[id]),
  );
  $("linkWAngles").checked = false;
  setAnimationMode(3);
  resetView();
  updateShapeUI();
  setMode("perspective");
  syncRanges();
  invalidate();
});
function createScene() {
  matrix = transformMatrix(state.scale, state.angles, state.translation);
  const model = getGeometry(state.shape, state.radii);
  const transformed = model.vertices.map((v) => applyMatrix(matrix, v));
  const section = state.mode === "slice";
  const g = section
    ? getSection(
        state.shape,
        model,
        transformed,
        matrix,
        state.slice,
        state.radii,
      )
    : { vertices: transformed, edges: model.edges };
  const xyz = g.vertices.map((v) =>
    section ? v.slice(0, 3) : project4(v, state.mode, state.distance),
  );
  const wBounds = getWBounds(state.shape, transformed, matrix, state.radii);
  return { transformed, vertices: g.vertices, edges: g.edges, xyz, wBounds };
}
function cameraRotate(p) {
  const c = state.camera;
  const x = p[0] - c.target[0],
    y = p[1] - c.target[1],
    z = p[2] - c.target[2];
  const cy = Math.cos(c.yaw),
    sy = Math.sin(c.yaw),
    cx = Math.cos(c.pitch),
    sx = Math.sin(c.pitch);
  const x1 = cy * x + sy * z,
    z1 = -sy * x + cy * z;
  return [x1, cx * y - sx * z1, sx * y + cx * z1];
}
function cameraScale() {
  return Math.min(viewport.w, viewport.h) * 0.165 * state.camera.zoom;
}
function screen(p) {
  const q = cameraRotate(p),
    s = cameraScale();
  return {
    x: viewport.w / 2 + q[0] * s,
    y: viewport.h / 2 - q[1] * s,
    z: q[2],
  };
}
function fitView() {
  const g = createScene();
  if (!g.xyz.length) return;
  state.camera.target = [0, 1, 2].map(
    (j) =>
      (Math.min(...g.xyz.map((p) => p[j])) +
        Math.max(...g.xyz.map((p) => p[j]))) /
      2,
  );
  const maxRadius = Math.max(
    0.001,
    ...g.xyz.map((p) =>
      Math.hypot(...p.map((x, j) => x - state.camera.target[j])),
    ),
  );
  state.camera.zoom = Math.max(0.08, Math.min(3, 2.4 / maxRadius));
  ranges.zoom.sync();
  invalidate();
}
$("fitView").addEventListener("click", fitView);
// ----- Canvas rendering -----
function resize() {
  const r = canvas.getBoundingClientRect(),
    dpr = Math.min(window.devicePixelRatio || 1, 2);
  viewport = { w: r.width, h: r.height, dpr };
  canvas.width = Math.max(1, Math.round(r.width * dpr));
  canvas.height = Math.max(1, Math.round(r.height * dpr));
  gridCanvas.width = canvas.width;
  gridCanvas.height = canvas.height;
  surfaceRenderer.resize(r.width, r.height, dpr);
  invalidate();
}
new ResizeObserver(resize).observe(canvas);
window.addEventListener("resize", resize);
resize();
function drawLine(a, b, color, width = 1, alpha = 1, target = ctx) {
  target.strokeStyle = color;
  target.lineWidth = width;
  target.globalAlpha = alpha;
  target.beginPath();
  target.moveTo(a.x, a.y);
  target.lineTo(b.x, b.y);
  target.stroke();
  target.globalAlpha = 1;
}
function drawGrid() {
  for (let i = -5; i <= 5; i++) {
    drawLine(
      screen([i, -1.7, -5]),
      screen([i, -1.7, 5]),
      canvasTheme.grid,
      0.7,
      canvasTheme.light ? 0.75 : 0.45,
      gridCtx,
    );
    drawLine(
      screen([-5, -1.7, i]),
      screen([5, -1.7, i]),
      canvasTheme.grid,
      0.7,
      canvasTheme.light ? 0.75 : 0.45,
      gridCtx,
    );
  }
  drawLine(
    screen([-5, -1.7, 0]),
    screen([5, -1.7, 0]),
    colors[0],
    1,
    0.2,
    gridCtx,
  );
  drawLine(
    screen([0, -1.7, -5]),
    screen([0, -1.7, 5]),
    colors[2],
    1,
    0.2,
    gridCtx,
  );
}
function drawAxes() {
  const ox = viewport.w - 47,
    oy = viewport.h - 45,
    len = 29;
  const base = cameraRotate(state.camera.target);
  for (let i = 0; i < 3; i++) {
    const p = state.camera.target.map((x, j) => x + (i === j ? 1 : 0)),
      q = cameraRotate(p);
    const ex = ox + (q[0] - base[0]) * len,
      ey = oy - (q[1] - base[1]) * len;
    drawLine({ x: ox, y: oy }, { x: ex, y: ey }, colors[i], 1.6, 0.9);
    ctx.font = "11px system-ui";
    ctx.fillStyle = canvasTheme.axisText[i];
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      axisNames[i],
      ex + Math.sign(ex - ox) * 7,
      ey + Math.sign(ey - oy) * 7,
    );
  }
  ctx.fillStyle = canvasTheme.origin;
  ctx.beginPath();
  ctx.arc(ox, oy, 2.5, 0, Math.PI * 2);
  ctx.fill();
}
function updateMatrix() {
  const root = $("matrixGrid");
  if (!root.children.length)
    for (let i = 0; i < 25; i++) {
      const el = document.createElement("div");
      el.className =
        "cell" +
        (i % 5 === 4 && i < 20 ? " trans" : "") +
        (i >= 20 ? " last" : "");
      root.append(el);
    }
  matrix.flat().forEach((value, i) => {
    root.children[i].textContent = format(value, 3);
  });
}
function updateInfo(hasSurface = false) {
  const smooth = shapes[state.shape].smooth;
  $("statsVertices").textContent = sceneData.vertices.length;
  $("statsEdges").textContent = sceneData.edges.length;
  $("vertexUnit").textContent = smooth ? "узлов" : "вершин";
  $("edgeUnit").textContent = smooth ? "сегм." : "рёбер";
  $("wInterval").textContent = sceneData.wBounds
    .map((x) => format(x, 2))
    .join(" … ");
  if (state.selected !== null && sceneData.vertices[state.selected]) {
    const v = sceneData.vertices[state.selected];
    $("vertexInfo").textContent =
      (smooth ? "Точка " : "Вершина ") +
      (state.selected + 1) +
      "  ·  " +
      v.map((x, i) => axisNames[i] + " = " + format(x, 3)).join("   ·   ");
  } else if (
    state.renderMode !== "wire" &&
    sceneData.vertices.length &&
    !hasSurface
  ) {
    $("vertexInfo").textContent =
      state.shape === "torus" && state.mode === "slice"
        ? "Сечение тора — кривая или точка, поэтому заполненной поверхности здесь нет."
        : "Вырожденное сечение: видимая поверхность отсутствует.";
  } else {
    $("vertexInfo").textContent =
      state.mode === "slice" && !sceneData.vertices.length
        ? "Пустое сечение: выбранная плоскость W не пересекает объект."
        : smooth
          ? "Нажмите на узел сетки, чтобы узнать его координаты X, Y, Z, W."
          : "Нажмите на вершину, чтобы узнать её координаты X, Y, Z, W.";
  }
}
// Draw dense meshes in batches by depth and colour to keep mobile animation responsive.
function drawDenseEdges(depth, minZ) {
  const layers = Array.from({ length: 6 }, () =>
    Array.from({ length: 4 }, () => []),
  );
  for (const [a, b, col] of sceneData.edges) {
    const u = screenPoints[a],
      v = screenPoints[b],
      level = clamp(Math.floor((6 * ((u.z + v.z) / 2 - minZ)) / depth), 0, 5);
    layers[level][col].push([u, v]);
  }
  for (let i = 0; i < 6; i++)
    for (let col = 0; col < 4; col++) {
      if (!layers[i][col].length) continue;
      ctx.beginPath();
      ctx.strokeStyle = colors[col];
      ctx.lineWidth = col === 3 ? 1.15 : 1.0;
      ctx.globalAlpha = canvasTheme.light ? 0.26 + 0.09 * i : 0.14 + 0.075 * i;
      for (const [u, v] of layers[i][col]) {
        ctx.moveTo(u.x, u.y);
        ctx.lineTo(v.x, v.y);
      }
      ctx.stroke();
    }
  ctx.globalAlpha = 1;
}
function draw() {
  if (!ctx) return;
  const { w, h, dpr } = viewport;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  gridCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  gridCtx.clearRect(0, 0, w, h);
  sceneData = createScene();
  screenPoints = sceneData.xyz.map(screen);
  if (state.showGrid) drawGrid();
  let hasSurface = false;
  if (state.renderMode !== "wire") {
    const mesh = buildSurface(
      state.shape,
      state.mode,
      sceneData,
      matrix,
      state.distance,
      state.slice,
    );
    hasSurface = mesh.triangles.length > 0;
    if (hasSurface) {
      const withEdges = state.renderMode === "solidEdges",
        extra = [];
      // Keep genuine projected polytope edges; with transparent hyperspheres, expose the inner W grid.
      const showOriginal =
        state.shape === "tesseract" ||
        state.shape === "cell24" ||
        (state.shape === "sphere" &&
          state.mode !== "slice" &&
          state.opacity < 0.999);
      if (withEdges && showOriginal)
        for (const [a, b, col] of sceneData.edges)
          extra.push([screenPoints[a], screenPoints[b], rgbHex(colors[col])]);
      surfaceRenderer.draw(
        mesh,
        cameraRotate,
        cameraScale(),
        w,
        h,
        canvasTheme.materials[state.shape],
        state.opacity,
        withEdges,
        extra,
      );
    } else surfaceRenderer.clear();
    $("renderBackend").textContent = surfaceRenderer.backend;
    $("surfaceNote").textContent = hasSurface
      ? "100% — непрозрачная поверхность. Уменьшите непрозрачность, чтобы увидеть внутреннюю структуру."
      : "Для этого сечения нет двумерной поверхности: показываются линии или точки.";
  } else surfaceRenderer.clear();
  const zs = screenPoints.map((p) => p.z),
    minZ = Math.min(...zs),
    maxZ = Math.max(...zs),
    depth = Math.max(0.01, maxZ - minZ);
  const dense = sceneData.edges.length > 180;
  if (!hasSurface && dense) drawDenseEdges(depth, minZ);
  else if (!hasSurface) {
    const drawEdges = sceneData.edges
      .slice()
      .sort(
        (a, b) =>
          screenPoints[a[0]].z +
          screenPoints[a[1]].z -
          (screenPoints[b[0]].z + screenPoints[b[1]].z),
      );
    for (const [a, b, axis] of drawEdges) {
      const u = screenPoints[a],
        v = screenPoints[b],
        opacity = 0.48 + (0.48 * ((u.z + v.z) / 2 - minZ)) / depth;
      const color = colors[axis];
      drawLine(u, v, color, 5, opacity * (canvasTheme.light ? 0.035 : 0.075));
      drawLine(u, v, color, axis === 3 ? 2.1 : 1.55, opacity);
    }
  }
  const inds = screenPoints
    .map((_, i) => i)
    .sort((a, b) => screenPoints[a].z - screenPoints[b].z);
  for (const i of inds) {
    const p = screenPoints[i],
      selected = state.selected === i;
    if (hasSurface && !surfaceRenderer.isVisible(p)) continue;
    const showDetails = !hasSurface || state.renderMode === "solidEdges";
    if (
      (showDetails && state.showVertices) ||
      selected ||
      screenPoints.length === 1
    ) {
      ctx.globalAlpha = selected
        ? 1
        : dense
          ? 0.25 + (0.35 * (p.z - minZ)) / depth
          : 0.7 + (0.28 * (p.z - minZ)) / depth;
      ctx.fillStyle = selected ? canvasTheme.selected : canvasTheme.point;
      ctx.beginPath();
      ctx.arc(p.x, p.y, selected ? 5.4 : dense ? 1.05 : 2.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      if (selected) {
        ctx.strokeStyle = colors[3];
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (
      (showDetails &&
        state.showLabels &&
        (!dense ||
          i % Math.max(1, Math.ceil(screenPoints.length / 110)) === 0)) ||
      selected
    ) {
      ctx.font = "11px ui-monospace, monospace";
      ctx.textAlign = "left";
      ctx.textBaseline = "bottom";
      ctx.shadowColor = canvasTheme["label-halo"];
      ctx.shadowBlur = 5;
      ctx.fillStyle = selected ? canvasTheme.selected : canvasTheme.label;
      ctx.fillText(String(i + 1), p.x + 7, p.y - 4);
      ctx.shadowBlur = 0;
    }
  }
  if (!screenPoints.length) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = canvasTheme.empty;
    ctx.font = "15px system-ui";
    ctx.fillText("Нет пересечения", w / 2, h / 2);
    ctx.font = "12px system-ui";
    ctx.fillStyle = canvasTheme["empty-sub"];
    ctx.fillText("Измените W сечения или переноса", w / 2, h / 2 + 22);
  }
  drawAxes();
  updateMatrix();
  updateInfo(hasSurface);
}
// ----- Mouse / touch interaction with the 3D viewing camera -----
const pointers = new Map();
let gesture = null;
function pos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}
function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function zoomTo(value) {
  state.camera.zoom = Math.max(0.08, Math.min(3, value));
  ranges.zoom.sync();
  invalidate();
}
canvas.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  canvas.setPointerCapture(e.pointerId);
  const p = pos(e);
  pointers.set(e.pointerId, p);
  if (pointers.size === 1)
    gesture = { start: p, last: p, moved: false, pinch: false };
  else if (pointers.size === 2) {
    const [a, b] = pointers.values();
    gesture = {
      pinch: true,
      moved: true,
      distance: dist(a, b),
      zoom: state.camera.zoom,
    };
  }
});
canvas.addEventListener("pointermove", (e) => {
  if (!pointers.has(e.pointerId)) return;
  const p = pos(e);
  pointers.set(e.pointerId, p);
  if (pointers.size >= 2 && gesture?.pinch) {
    const [a, b] = pointers.values();
    if (gesture.distance > 1)
      zoomTo((gesture.zoom * dist(a, b)) / gesture.distance);
    return;
  }
  if (pointers.size === 1 && gesture && !gesture.pinch) {
    if (dist(gesture.start, p) > 4) gesture.moved = true;
    if (gesture.moved) {
      state.camera.yaw += (p.x - gesture.last.x) * 0.008;
      state.camera.pitch = Math.max(
        -Math.PI / 2 + 0.03,
        Math.min(
          Math.PI / 2 - 0.03,
          state.camera.pitch + (p.y - gesture.last.y) * 0.008,
        ),
      );
      invalidate();
    }
    gesture.last = p;
  }
});
function selectVertex(p) {
  let best = null,
    dd = 16;
  screenPoints.forEach((v, i) => {
    if (!surfaceRenderer.isVisible(v)) return;
    const d = dist(v, p);
    if (d < dd || (d === dd && best !== null && v.z > screenPoints[best].z)) {
      best = i;
      dd = d;
    }
  });
  state.selected = best;
  invalidate();
}
function pointerEnd(e, cancel = false) {
  if (!pointers.has(e.pointerId)) return;
  if (
    !cancel &&
    pointers.size === 1 &&
    gesture &&
    !gesture.pinch &&
    !gesture.moved
  )
    selectVertex(pos(e));
  pointers.delete(e.pointerId);
  if (!pointers.size) gesture = null;
  else if (pointers.size === 1) {
    const p = [...pointers.values()][0];
    gesture = { start: p, last: p, moved: true, pinch: false };
  } else {
    const [a, b] = pointers.values();
    gesture = {
      pinch: true,
      moved: true,
      distance: dist(a, b),
      zoom: state.camera.zoom,
    };
  }
}
canvas.addEventListener("pointerup", (e) => pointerEnd(e));
canvas.addEventListener("pointercancel", (e) => pointerEnd(e, true));
canvas.addEventListener("lostpointercapture", (e) => pointerEnd(e, true));
canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    zoomTo(state.camera.zoom * Math.exp(-e.deltaY * 0.0015));
  },
  { passive: false },
);
$("copyMatrix").addEventListener("click", async () => {
  const text = matrix
    .map((row) => row.map((x) => format(x, 6)).join("\t"))
    .join("\n");
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.append(ta);
    ta.select();
    try {
      ok = document.execCommand("copy");
    } catch {}
    ta.remove();
  }
  $("copyMatrix").textContent = ok ? "Скопировано" : "Не удалось скопировать";
  setTimeout(() => ($("copyMatrix").textContent = "Копировать"), 1600);
});
function wrapAngle(degrees) {
  return ((((degrees + 180) % 360) + 360) % 360) - 180;
}
function advanceRotation(dt) {
  const indices = state.plane === COMBINED_W ? W_PLANES : [state.plane];
  let changed = false;
  for (const index of indices) {
    const speed = state.plane === COMBINED_W ? state.wSpeeds[index - 3] : 1;
    if (speed === 0) continue;
    state.angles[index] = wrapAngle(
      state.angles[index] + BASE_ROTATION_SPEED * speed * dt,
    );
    ranges["rot" + planeNames[index]].sync();
    changed = true;
  }
  if (changed) {
    if (state.mode === "slice") state.selected = null;
    invalidate();
  }
}
function frame(t) {
  if (state.playing) {
    if (prevTime !== null) {
      const dt = Math.max(0, Math.min(0.05, (t - prevTime) / 1000));
      advanceRotation(dt);
    }
    prevTime = t;
  }
  if (needsDraw) {
    needsDraw = false;
    draw();
  }
  requestAnimationFrame(frame);
}
updateShapeUI();
setMode("perspective");
requestAnimationFrame(frame);
