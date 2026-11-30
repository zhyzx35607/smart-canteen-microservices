const MODE_KEY = "canteen-demo-mode";

export function demoMode() {
  return localStorage.getItem(MODE_KEY) === "on"
    || (localStorage.getItem(MODE_KEY) === null && import.meta.env.VITE_DEMO_DEFAULT === "true");
}

export function setDemoMode(enabled) {
  localStorage.setItem(MODE_KEY, enabled ? "on" : "off");
}
