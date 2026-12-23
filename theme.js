"use strict";
// Apply the saved theme before styles render; storage can be blocked on private/file URLs.
const themeManager = (() => {
  const key = "4d-lab.theme";
  const valid = (value) => ["system", "light", "dark"].includes(value);
  let preference = "system";
  try {
    const saved = localStorage.getItem(key);
    if (valid(saved)) preference = saved;
  } catch {}
  const query =
    typeof matchMedia === "function"
      ? matchMedia("(prefers-color-scheme: dark)")
      : null;
  const listeners = new Set();
  function resolved() {
    return preference === "system"
      ? query?.matches === false
        ? "light"
        : "dark"
      : preference;
  }
  function apply() {
    const mode = resolved();
    document.documentElement.dataset.theme = mode;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta)
      meta.setAttribute("content", mode === "light" ? "#F1F4F8" : "#10141e");
    listeners.forEach((fn) => fn(mode, preference));
  }
  function set(value) {
    if (!valid(value)) return;
    preference = value;
    try {
      localStorage.setItem(key, value);
    } catch {}
    apply();
  }
  function onSystemChange() {
    if (preference === "system") apply();
  }
  if (query?.addEventListener) query.addEventListener("change", onSystemChange);
  else if (query?.addListener) query.addListener(onSystemChange);
  apply();
  return {
    get preference() {
      return preference;
    },
    get resolved() {
      return resolved();
    },
    set,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
})();
