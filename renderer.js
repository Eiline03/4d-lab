"use strict";
// Render the projected surface in a separate canvas. WebGL uses a depth buffer
// for opaque geometry; Canvas fallback uses a software depth buffer.
const lightVector = v3unit([-0.38, 0.58, 0.82]);
function rgbHex(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}
function prepareSurface(mesh, camera, scale, w, h) {
  const view = mesh.points.map(camera);
  const points = view.map((p) => ({
    x: w / 2 + p[0] * scale,
    y: h / 2 - p[1] * scale,
    z: p[2],
  }));
  const normals = view.map(() => [0, 0, 0]),
    triangles = [];
  for (const ids of mesh.triangles) {
    const [a, b, c] = ids.map((i) => view[i]),
      cross = v3cross(v3sub(b, a), v3sub(c, a)),
      len = Math.hypot(...cross);
    if (len < 1e-12) continue;
    const normal = cross.map((x) => x / len);
    triangles.push({ ids, normal, z: (a[2] + b[2] + c[2]) / 3 });
    if (mesh.smooth)
      for (const id of ids)
        normals[id] = normals[id].map((x, i) => x + cross[i]);
  }
  const shadeNormals = normals.map(v3unit);
  return { mesh, view, points, triangles, shadeNormals, scale, w, h };
}
function triangleDepth(p, a, b, c) {
  const denom = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
  if (Math.abs(denom) < 1e-10) return -Infinity;
  const u = ((b.y - c.y) * (p.x - c.x) + (c.x - b.x) * (p.y - c.y)) / denom;
  const v = ((c.y - a.y) * (p.x - c.x) + (a.x - c.x) * (p.y - c.y)) / denom;
  const t = 1 - u - v;
  if (u < -1e-5 || v < -1e-5 || t < -1e-5) return -Infinity;
  return u * a.z + v * b.z + t * c.z;
}
class SurfaceVisibility {
  constructor(prep) {
    this.prep = prep;
    this.tile = 32;
    this.cells = new Map();
    const nx = Math.ceil(prep.w / this.tile),
      ny = Math.ceil(prep.h / this.tile);
    for (const t of prep.triangles) {
      const ps = t.ids.map((i) => prep.points[i]);
      const xmin = Math.max(
          0,
          Math.floor(Math.min(...ps.map((p) => p.x)) / this.tile),
        ),
        xmax = Math.min(
          nx - 1,
          Math.floor(Math.max(...ps.map((p) => p.x)) / this.tile),
        );
      const ymin = Math.max(
          0,
          Math.floor(Math.min(...ps.map((p) => p.y)) / this.tile),
        ),
        ymax = Math.min(
          ny - 1,
          Math.floor(Math.max(...ps.map((p) => p.y)) / this.tile),
        );
      for (let x = xmin; x <= xmax; x++)
        for (let y = ymin; y <= ymax; y++) {
          const key = x + ":" + y;
          if (!this.cells.has(key)) this.cells.set(key, []);
          this.cells.get(key).push(ps);
        }
    }
    const zs = prep.points.map((p) => p.z);
    this.tolerance = Math.max(
      0.006,
      (Math.max(...zs) - Math.min(...zs)) * 0.002,
    );
  }
  depth(p) {
    const key = Math.floor(p.x / this.tile) + ":" + Math.floor(p.y / this.tile);
    let z = -Infinity;
    for (const [a, b, c] of this.cells.get(key) || [])
      z = Math.max(z, triangleDepth(p, a, b, c));
    return z;
  }
  visible(p) {
    return p.z + this.tolerance >= this.depth(p);
  }
}
function rgbaColor(color, normal) {
  let n = normal;
  if (n[2] < 0) n = n.map((x) => -x);
  const shade = 0.37 + 0.63 * Math.max(0, v3dot(n, lightVector));
  return color.map((x) => Math.round(clamp(x * shade + 0.025, 0, 1) * 255));
}
class SurfaceRenderer {
  constructor(glCanvas, fallbackCanvas, onInvalidate) {
    this.canvas = glCanvas;
    this.fallback = fallbackCanvas;
    this.onInvalidate = onInvalidate;
    this.w = 1;
    this.h = 1;
    this.dpr = 1;
    this.gl = null;
    this.visibility = null;
    try {
      this.gl = glCanvas.getContext("webgl", {
        alpha: true,
        antialias: true,
        premultipliedAlpha: true,
        depth: true,
      });
      if (this.gl) this.initGL();
    } catch (error) {
      console.warn("WebGL surface renderer unavailable:", error);
      this.gl = null;
    }
    if (!this.gl) this.fallbackCtx = fallbackCanvas.getContext("2d");
    glCanvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.gl = null;
      this.fallbackCtx = fallbackCanvas.getContext("2d");
      this.resize(this.w, this.h, this.dpr);
      this.onInvalidate();
    });
    this.resize(1, 1, 1);
  }
  get backend() {
    return this.gl ? "WebGL" : "Canvas";
  }
  initGL() {
    const gl = this.gl;
    const vert = `
      attribute vec3 a_position;
      attribute vec3 a_normal;
      varying vec3 v_normal;
      void main(){gl_Position=vec4(a_position,1.0); v_normal=a_normal;}
    `;
    const frag = `
      precision mediump float;
      varying vec3 v_normal;
      uniform vec3 u_color;
      uniform float u_alpha;
      uniform float u_lit;
      void main(){
        float shade=1.0;
        if(u_lit>0.5){
          vec3 n=normalize(v_normal);
          if(n.z<0.0)n=-n;
          shade=0.37+0.63*max(0.0,dot(n,normalize(vec3(-0.38,0.58,0.82))));
        }
        vec3 col=clamp(u_color*shade+vec3(u_lit*0.025),0.0,1.0);
        gl_FragColor=vec4(col*u_alpha,u_alpha);
      }
    `;
    const shader = (type, source) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
        throw Error(gl.getShaderInfoLog(s));
      return s;
    };
    const vs = shader(gl.VERTEX_SHADER, vert),
      fs = shader(gl.FRAGMENT_SHADER, frag),
      program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw Error(gl.getProgramInfoLog(program));
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    this.program = program;
    this.buffer = gl.createBuffer();
    this.aPosition = gl.getAttribLocation(program, "a_position");
    this.aNormal = gl.getAttribLocation(program, "a_normal");
    this.uColor = gl.getUniformLocation(program, "u_color");
    this.uAlpha = gl.getUniformLocation(program, "u_alpha");
    this.uLit = gl.getUniformLocation(program, "u_lit");
  }
  resize(w, h, dpr) {
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    if (this.gl) {
      this.canvas.width = Math.max(1, Math.round(w * dpr));
      this.canvas.height = Math.max(1, Math.round(h * dpr));
    }
    // Reserve a separate software canvas for environments without a WebGL context.
    this.fallback.width = Math.max(1, Math.round(w));
    this.fallback.height = Math.max(1, Math.round(h));
  }
  clear() {
    this.visibility = null;
    this.canvas.style.display = "none";
    this.fallback.style.display = "none";
    if (this.gl) {
      const gl = this.gl;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    } else if (this.fallbackCtx)
      this.fallbackCtx.clearRect(
        0,
        0,
        this.fallback.width,
        this.fallback.height,
      );
  }
  isVisible(p) {
    return !this.visibility || this.visibility.visible(p);
  }
  draw(mesh, camera, scale, w, h, material, alpha, withEdges, extraEdges = []) {
    const prep = prepareSurface(mesh, camera, scale, w, h);
    const color = rgbHex(material.fill),
      lineColor = rgbHex(material.edge);
    this.visibility =
      alpha >= 0.999 && prep.triangles.length
        ? new SurfaceVisibility(prep)
        : null;
    const lines = withEdges
      ? mesh.edges
          .map(([a, b]) => [prep.points[a], prep.points[b], lineColor])
          .concat(extraEdges)
      : [];
    if (this.gl) {
      this.canvas.style.display = "block";
      this.fallback.style.display = "none";
      this.drawGL(prep, lines, color, alpha);
    } else if (this.fallbackCtx) {
      this.canvas.style.display = "none";
      this.fallback.style.display = "block";
      this.drawCPU(prep, lines, color, alpha);
    }
    return prep;
  }
  drawGL(prep, lines, color, alpha) {
    const gl = this.gl,
      w = prep.w || 1,
      h = prep.h || 1;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.enableVertexAttribArray(this.aPosition);
    gl.enableVertexAttribArray(this.aNormal);
    gl.vertexAttribPointer(this.aPosition, 3, gl.FLOAT, false, 24, 0);
    gl.vertexAttribPointer(this.aNormal, 3, gl.FLOAT, false, 24, 12);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const zs = prep.points.map((p) => p.z);
    for (const [a, b] of lines) zs.push(a.z, b.z);
    const minZ = Math.min(...zs),
      maxZ = Math.max(...zs),
      mid = (minZ + maxZ) / 2,
      range = Math.max(0.01, (maxZ - minZ) / 2);
    const clip = (p) => [
      (2 * p.x) / w - 1,
      1 - (2 * p.y) / h,
      (-0.92 * (p.z - mid)) / range,
    ];
    const opaque = alpha >= 0.999;
    if (opaque) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1, 1);
    } else {
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
    }
    if (alpha > 0 && prep.triangles.length) {
      const tris = opaque
        ? prep.triangles
        : prep.triangles.slice().sort((a, b) => a.z - b.z);
      const data = [];
      for (const t of tris)
        for (const id of t.ids)
          data.push(
            ...clip(prep.points[id]),
            ...(prep.mesh.smooth ? prep.shadeNormals[id] : t.normal),
          );
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
      gl.uniform3fv(this.uColor, color);
      gl.uniform1f(this.uAlpha, alpha);
      gl.uniform1f(this.uLit, 1);
      gl.drawArrays(gl.TRIANGLES, 0, data.length / 6);
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.depthMask(false);
    if (opaque) gl.enable(gl.DEPTH_TEST);
    else gl.disable(gl.DEPTH_TEST);
    const batches = new Map();
    for (const [a, b, c] of lines) {
      const key = c.join(",");
      if (!batches.has(key)) batches.set(key, { color: c, data: [] });
      batches.get(key).data.push(...clip(a), 0, 0, 1, ...clip(b), 0, 0, 1);
    }
    for (const b of batches.values()) {
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(b.data), gl.DYNAMIC_DRAW);
      gl.uniform3fv(this.uColor, b.color);
      gl.uniform1f(this.uAlpha, opaque ? 0.92 : 0.76);
      gl.uniform1f(this.uLit, 0);
      gl.drawArrays(gl.LINES, 0, b.data.length / 6);
    }
    gl.depthMask(true);
  }
  drawCPU(prep, lines, color, alpha) {
    const ctx = this.fallbackCtx,
      W = this.fallback.width,
      H = this.fallback.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // Software Z-buffer. Render at CSS-pixel size to bound mobile memory usage.
    if (alpha >= 0.999 && prep.triangles.length) {
      const image = ctx.createImageData(W, H),
        pix = image.data,
        depth = new Float32Array(W * H);
      depth.fill(-Infinity);
      for (const t of prep.triangles) {
        const [a, b, c] = t.ids.map((i) => prep.points[i]);
        const xmin = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x))),
          xmax = Math.min(W - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
        const ymin = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y))),
          ymax = Math.min(H - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
        const denom = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
        if (Math.abs(denom) < 1e-10) continue;
        const col = rgbaColor(color, t.normal);
        for (let y = ymin; y <= ymax; y++)
          for (let x = xmin; x <= xmax; x++) {
            const px = x + 0.5,
              py = y + 0.5,
              u = ((b.y - c.y) * (px - c.x) + (c.x - b.x) * (py - c.y)) / denom;
            const v =
                ((c.y - a.y) * (px - c.x) + (a.x - c.x) * (py - c.y)) / denom,
              t0 = 1 - u - v;
            if (u < 0 || v < 0 || t0 < 0) continue;
            const z = u * a.z + v * b.z + t0 * c.z,
              off = y * W + x;
            if (z <= depth[off]) continue;
            depth[off] = z;
            const i = off * 4;
            pix[i] = col[0];
            pix[i + 1] = col[1];
            pix[i + 2] = col[2];
            pix[i + 3] = 255;
          }
      }
      ctx.putImageData(image, 0, 0);
    } else if (alpha > 0) {
      ctx.globalAlpha = alpha;
      for (const t of prep.triangles.slice().sort((a, b) => a.z - b.z)) {
        const [a, b, c] = t.ids.map((i) => prep.points[i]),
          col = rgbaColor(color, t.normal);
        ctx.fillStyle = "rgb(" + col.join(",") + ")";
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.lineTo(c.x, c.y);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    ctx.lineWidth = 1;
    ctx.globalAlpha = alpha >= 0.999 ? 0.92 : 0.76;
    for (const [a, b, c] of lines) {
      ctx.strokeStyle =
        "rgb(" + c.map((x) => Math.round(x * 255)).join(",") + ")";
      const n = this.visibility
        ? Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2))
        : 1;
      ctx.beginPath();
      let pen = false;
      for (let i = 0; i <= n; i++) {
        const t = i / n,
          p = {
            x: a.x + (b.x - a.x) * t,
            y: a.y + (b.y - a.y) * t,
            z: a.z + (b.z - a.z) * t,
          };
        if (!this.isVisible(p)) {
          pen = false;
          continue;
        }
        if (!pen) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
        pen = true;
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
}
