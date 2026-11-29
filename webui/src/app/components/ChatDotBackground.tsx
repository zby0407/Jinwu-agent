"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { TILE_DATA, TILE_SIZE } from "@/lib/chatDotTile";

const pitch = 4.2;
const angle = -22 * Math.PI / 180;
const cos = Math.cos(angle);
const sin = Math.sin(angle);
const radius = 72;
const maxOffset = 12;
const spring = 0.025;
const damping = 0.88;
const frameMs = 1000 / 60;
const ambientFrameMs = 100;
const tau = 2 * Math.PI;
type Theme = "light" | "dark";
const palettes = {
  light: ["rgba(100, 116, 139, 0.20)", "rgba(71, 85, 105, 0.36)"],
  dark: ["rgba(100, 116, 139, 0.18)", "rgba(148, 163, 184, 0.34)"],
};

const themeAt = (hour: number): Theme => hour >= 7 && hour < 21 ? "light" : "dark";

function useChatDaylight() {
  const [theme, setTheme] = useState(() => themeAt(new Date().getHours()));
  useEffect(() => {
    let timer: number;
    function update() {
      window.clearTimeout(timer);
      const now = new Date();
      const hour = now.getHours();
      setTheme(themeAt(hour));
      const boundary = new Date(now);
      boundary.setHours(themeAt(hour) === "light" ? 21 : 7, 0, 0, 0);
      if (hour >= 21) boundary.setDate(boundary.getDate() + 1);
      // Recheck occasionally in case the device clock or time zone changes.
      timer = window.setTimeout(update, Math.min(60_000, +boundary - +now));
    }
    update();
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return theme;
}

interface Dot {
  kind: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  vx: number;
  vy: number;
  waveSin: number;
  waveCos: number;
}

interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const wrapped = (value: number) => ((value % TILE_SIZE) + TILE_SIZE) % TILE_SIZE;

function buildDots(width: number, height: number) {
  const padding = maxOffset + 2;
  const columns = Math.ceil((width * cos - height * sin + 4 * padding) / (2 * pitch));
  const rows = Math.ceil((height * cos - width * sin + 4 * padding) / (2 * pitch));
  const groups: [Dot[], Dot[]] = [[], []];
  const grid = new Map<number, Dot[]>();
  const stride = Math.ceil(width / radius) + 4;

  for (let row = -rows; row <= rows; row++) {
    const offset = wrapped(row) * TILE_SIZE;
    for (let column = -columns; column <= columns; column++) {
      const kind = TILE_DATA[offset + wrapped(column)];
      if (!kind) continue;

      const x = width / 2 + (column * cos - row * sin) * pitch;
      const y = height / 2 + (column * sin + row * cos) * pitch;
      if (x < -padding || y < -padding || x > width + padding || y > height + padding) continue;

      const phase = column * 0.09 + row * 0.14;
      const dot: Dot = {
        kind, x, y, dx: 0, dy: 0, vx: 0, vy: 0,
        waveSin: Math.sin(phase), waveCos: Math.cos(phase),
      };
      groups[kind - 1].push(dot);
      const cell = Math.floor(y / radius) * stride + Math.floor(x / radius);
      const dots = grid.get(cell);
      if (dots) dots.push(dot);
      else grid.set(cell, [dot]);
    }
  }
  return { groups, grid, stride };
}

function affectedBounds(active: Set<Dot>): Bounds | null {
  if (!active.size) return null;
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  const padding = maxOffset + 3;
  for (const { x, y } of active) {
    bounds.left = Math.min(bounds.left, Math.floor(x - padding));
    bounds.top = Math.min(bounds.top, Math.floor(y - padding));
    bounds.right = Math.max(bounds.right, Math.ceil(x + padding));
    bounds.bottom = Math.max(bounds.bottom, Math.ceil(y + padding));
  }
  return bounds;
}

function mergeBounds(a: Bounds | null, b: Bounds | null) {
  return a && b ? {
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
  } : a ?? b;
}

function ChatDotBackground({ enabled, theme }: { enabled: boolean; theme: Theme }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const redrawRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const element = canvasRef.current;
    const context = element?.getContext("2d");
    const surface = element?.closest(".chat-surface");
    if (!element || !context || !surface || !enabled) return;
    const canvas = element;
    const ctx = context;
    const chat = surface;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const active = new Set<Dot>();
    let dots = buildDots(0, 0);
    let width = 0;
    let height = 0;
    let canvasTop = 0;
    let pixelRatio = 0;
    let frame = 0;
    let lastFrame = 0;
    let elapsed = 0;
    let accumulate = 0;
    let lastFullPaint = -ambientFrameMs;
    let previousBounds: Bounds | null = null;
    let pointer: { x: number; y: number } | null = null;
    let palette = palettes[canvas.dataset.palette as Theme];

    function paint(time: number, animate: boolean, bounds?: Bounds) {
      const waveSin = animate ? Math.sin(time * 0.0014) : 0;
      const waveCos = animate ? Math.cos(time * 0.0014) : 0;
      let groups = dots.groups;
      if (bounds) {
        const { left, top, right, bottom } = bounds;
        const padding = maxOffset + 3;
        groups = [[], []];
        for (let row = Math.floor((top - padding) / radius); row <= Math.floor((bottom + padding) / radius); row++) {
          for (let column = Math.floor((left - padding) / radius); column <= Math.floor((right + padding) / radius); column++) {
            const cell = dots.grid.get(row * dots.stride + column);
            if (!cell) continue;
            for (const dot of cell) groups[dot.kind - 1].push(dot);
          }
        }
        ctx.save();
        ctx.beginPath();
        ctx.rect(left, top, right - left, bottom - top);
        ctx.clip();
        ctx.clearRect(left, top, right - left, bottom - top);
      } else {
        ctx.clearRect(0, 0, width, height);
        lastFullPaint = time;
      }
      groups.forEach((group, index) => {
        const size = pitch * (index === 0 ? 0.28 : 0.39);
        ctx.fillStyle = palette[index];
        ctx.beginPath();
        for (const dot of group) {
          const float = 0.45 * (waveSin * dot.waveCos + waveCos * dot.waveSin);
          const x = dot.x + dot.dx + 0.32 * float;
          const y = dot.y + dot.dy + 0.94 * float;
          ctx.moveTo(x + size, y);
          ctx.arc(x, y, size, 0, tau);
        }
        ctx.fill();
      });
      if (bounds) ctx.restore();
    }

    function step() {
      if (pointer) {
        const column = Math.floor(pointer.x / radius);
        const row = Math.floor(pointer.y / radius);
        for (let y = row - 1; y <= row + 1; y++) {
          for (let x = column - 1; x <= column + 1; x++) {
            const cell = dots.grid.get(y * dots.stride + x);
            if (!cell) continue;
            for (const dot of cell) {
              const dx = dot.x - pointer.x;
              const dy = dot.y - pointer.y;
              const distanceSquared = dx * dx + dy * dy;
              if (distanceSquared >= radius * radius) continue;
              const distance = Math.sqrt(distanceSquared);
              const force = 0.42 * (1 - distance / radius) ** 2;
              dot.vx += distance ? dx / distance * force : force;
              dot.vy += distance ? dy / distance * force : 0;
              active.add(dot);
            }
          }
        }
      }

      for (const dot of active) {
        dot.vx = (dot.vx - spring * dot.dx) * damping;
        dot.vy = (dot.vy - spring * dot.dy) * damping;
        dot.dx += dot.vx;
        dot.dy += dot.vy;
        const distanceSquared = dot.dx * dot.dx + dot.dy * dot.dy;
        if (distanceSquared > maxOffset * maxOffset) {
          const scale = maxOffset / Math.sqrt(distanceSquared);
          dot.dx *= scale;
          dot.dy *= scale;
          dot.vx = dot.vy = 0;
        } else if (distanceSquared < 0.0025 && dot.vx * dot.vx + dot.vy * dot.vy < 0.0001) {
          dot.dx = dot.dy = dot.vx = dot.vy = 0;
          active.delete(dot);
        }
      }
    }

    function animate(now: number) {
      const delta = lastFrame ? Math.min(now - lastFrame, 50) : frameMs;
      lastFrame = now;
      elapsed += delta;
      accumulate += delta;
      if (accumulate >= frameMs - 0.5) {
        while (accumulate >= frameMs - 0.5) {
          step();
          accumulate -= frameMs;
        }
        const currentBounds = affectedBounds(active);
        const dirty = mergeBounds(previousBounds, currentBounds);
        // The very slow subpixel drift only needs a periodic full redraw.
        // Repaint the moving particles and their neighbors on physics frames.
        if (elapsed - lastFullPaint >= ambientFrameMs) paint(elapsed, true);
        else if (dirty) paint(elapsed, true, dirty);
        previousBounds = currentBounds;
      }
      frame = window.requestAnimationFrame(animate);
    }

    function syncAnimation() {
      window.cancelAnimationFrame(frame);
      frame = lastFrame = accumulate = 0;
      pointer = null;
      if (document.hidden) return;
      if (motion.matches) {
        for (const dot of active) dot.dx = dot.dy = dot.vx = dot.vy = 0;
        active.clear();
        previousBounds = null;
        paint(0, false);
      } else {
        frame = window.requestAnimationFrame(animate);
      }
    }

    function resize() {
      const rect = canvas.getBoundingClientRect();
      canvasTop = rect.top;
      const nextRatio = Math.min(window.devicePixelRatio || 1, 1.5);
      if (width === rect.width && height === rect.height && pixelRatio === nextRatio) return;
      width = rect.width;
      height = rect.height;
      pixelRatio = nextRatio;
      canvas.width = Math.round(width * pixelRatio);
      canvas.height = Math.round(height * pixelRatio);
      ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      dots = buildDots(width, height);
      active.clear();
      previousBounds = null;
      pointer = null;
      if (!document.hidden) paint(elapsed, !motion.matches);
    }

    function move(event: PointerEvent) {
      const y = event.clientY - canvasTop;
      pointer = !motion.matches && !document.hidden && event.pointerType === "mouse" &&
        y >= 0 && y <= height && event.target instanceof Element && chat.contains(event.target)
        ? { x: event.clientX, y }
        : null;
    }

    function clearPointer() {
      pointer = null;
    }

    function leaveWindow(event: PointerEvent) {
      if (!event.relatedTarget) clearPointer();
    }

    redrawRef.current = () => {
      palette = palettes[canvas.dataset.palette as Theme];
      if (!document.hidden) paint(elapsed, !motion.matches);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();
    syncAnimation();
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("pointerout", leaveWindow);
    window.addEventListener("pointercancel", clearPointer);
    window.addEventListener("blur", clearPointer);
    document.addEventListener("visibilitychange", syncAnimation);
    motion.addEventListener("change", syncAnimation);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerout", leaveWindow);
      window.removeEventListener("pointercancel", clearPointer);
      window.removeEventListener("blur", clearPointer);
      document.removeEventListener("visibilitychange", syncAnimation);
      motion.removeEventListener("change", syncAnimation);
      redrawRef.current = null;
    };
  }, [enabled]);

  useEffect(() => { redrawRef.current?.(); }, [theme]);

  return (
    <div className="chat-background-clip" aria-hidden="true">
      <div className="chat-workspace-background">
        <canvas ref={canvasRef} data-palette={theme} />
      </div>
    </div>
  );
}

export function ChatSurface({ visible, children }: { visible: boolean; children: ReactNode }) {
  const theme = useChatDaylight();
  return (
    <div
      className={`chat-surface relative isolate h-full min-h-0 flex-1 flex-col ${visible ? "flex" : "hidden"}`}
      data-chat-theme={theme}
    >
      <ChatDotBackground enabled={visible} theme={theme} />
      <div className="relative z-[1] flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
