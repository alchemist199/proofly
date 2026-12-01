"use client";

// Sakuga VFX layer — the Proofly anime visual.
// One canvas fixed behind the content, drawing sakuga-style effects:
// diagonal speed lines, energy slashes, drifting ember particles, and
// an occasional impact burst. Every colour is a --sk-* CSS variable
// (overridable from globals.css). Animation switches OFF entirely for
// prefers-reduced-motion, and pauses when the tab is hidden.
// Reference language: https://sakuga-vfx.vercel.app/gallery/

import { useEffect, useRef } from "react";

type Particle = { x: number; y: number; r: number; vy: number; vx: number; color: string; alpha: number };
type SpeedLine = { x: number; y: number; len: number; speed: number; width: number; color: string; alpha: number };
type Burst = { x: number; y: number; t: number; max: number; color: string };

const FALLBACK = { orange: "#f97316", cyan: "#06b6d4", ink: "#111111" };

function readVars(): typeof FALLBACK {
  try {
    const cs = getComputedStyle(document.documentElement);
    const pick = (name: string, fb: string) => (cs.getPropertyValue(name) || "").trim() || fb;
    return {
      orange: pick("--sk-orange", FALLBACK.orange),
      cyan: pick("--sk-cyan", FALLBACK.cyan),
      ink: pick("--sk-ink", FALLBACK.ink),
    };
  } catch {
    return FALLBACK;
  }
}

export default function SakugaCanvas() {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Reduced motion: draw nothing, leave the static cream background.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const colors = readVars();
    let w = 0;
    let h = 0;
    let raf = 0;
    let running = true;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const rand = (a: number, b: number) => a + Math.random() * (b - a);
    // Orange is the hero accent; cyan only a rare secondary spark.
    const pickColor = () => (Math.random() < 0.8 ? colors.orange : colors.cyan);

    const particles: Particle[] = Array.from({ length: 90 }, () => ({
      x: rand(0, w),
      y: rand(0, h),
      r: rand(2.5, 5.5),
      vy: rand(-0.25, -0.08),
      vx: rand(-0.12, 0.12),
      color: pickColor(),
      alpha: rand(0.7, 1),
    }));

    const lines: SpeedLine[] = Array.from({ length: 55 }, () => ({
      x: rand(-100, w + 100),
      y: rand(0, h),
      len: rand(120, 380),
      speed: rand(5, 12),
      width: rand(3, 5),
      color: pickColor(),
      alpha: rand(0.55, 0.9),
    }));

    const bursts: Burst[] = [];
    let nextBurst = performance.now() + 2500;

    const draw = (now: number) => {
      if (!running) return;
      ctx.clearRect(0, 0, w, h);

      // Speed lines: diagonal streaks, top-right to bottom-left.
      for (const l of lines) {
        l.x -= l.speed;
        l.y += l.speed * 0.55;
        if (l.x < -260) {
          l.x = w + rand(0, 200);
          l.y = rand(-80, h * 0.6);
          l.len = rand(120, 380);
        }
        ctx.globalAlpha = l.alpha;
        ctx.strokeStyle = l.color;
        ctx.lineWidth = l.width;
        ctx.beginPath();
        ctx.moveTo(l.x, l.y);
        ctx.lineTo(l.x + l.len, l.y - l.len * 0.55);
        ctx.stroke();
      }

      // Ember particles drifting up.
      for (const p of particles) {
        p.y += p.vy;
        p.x += p.vx + Math.sin(now / 1400 + p.y / 90) * 0.15;
        if (p.y < -6) {
          p.y = h + 6;
          p.x = rand(0, w);
        }
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Impact burst: radial flash of short slashes, every ~3s.
      if (now >= nextBurst) {
        bursts.push({ x: rand(w * 0.15, w * 0.85), y: rand(h * 0.15, h * 0.6), t: 0, max: 42, color: pickColor() });
        nextBurst = now + rand(2500, 4500);
      }
      for (let i = bursts.length - 1; i >= 0; i--) {
        const b = bursts[i];
        b.t += 1;
        const prog = b.t / b.max;
        if (prog >= 1) {
          bursts.splice(i, 1);
          continue;
        }
        const rays = 20;
        ctx.globalAlpha = (1 - prog) * 0.95;
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 5;
        for (let r = 0; r < rays; r++) {
          const a = (r / rays) * Math.PI * 2 + prog * 0.4;
          const r0 = 12 + prog * 90;
          const r1 = r0 + 26 + (1 - prog) * 30;
          ctx.beginPath();
          ctx.moveTo(b.x + Math.cos(a) * r0, b.y + Math.sin(a) * r0);
          ctx.lineTo(b.x + Math.cos(a) * r1, b.y + Math.sin(a) * r1);
          ctx.stroke();
        }
        // Core flash.
        ctx.globalAlpha = (1 - prog) * 0.75;
        ctx.fillStyle = b.color;
        ctx.beginPath();
        ctx.arc(b.x, b.y, 10 + prog * 46, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(draw);
    };

    const onVis = () => {
      if (document.hidden) {
        running = false;
        cancelAnimationFrame(raf);
      } else if (!running) {
        running = true;
        raf = requestAnimationFrame(draw);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    raf = requestAnimationFrame(draw);

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return <canvas ref={ref} aria-hidden="true" className="pointer-events-none fixed inset-0 z-0" />;
}
