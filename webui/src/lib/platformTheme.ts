export type PlatformTheme = "light" | "dark";

export const dayStart = 7;
export const nightStart = 21;

// Apply the browser's local time before the first paint.
export const themeBootstrap = `(() => {
  const hour = new Date().getHours();
  document.documentElement.classList.toggle("dark", hour < ${dayStart} || hour >= ${nightStart});
})();`;
