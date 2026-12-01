"use client";

// Animated speed strip: a band of bold diagonal slashes sliding
// across the hero, the most visible motion on the landing page. Two
// identical halves loop seamlessly (translateX -50%). Paused entirely
// for prefers-reduced-motion by the global reduced-motion rules.

const BARS: { w: number; c: string }[] = [
  { w: 46, c: "#f97316" },
  { w: 12, c: "#111111" },
  { w: 26, c: "#06b6d4" },
  { w: 70, c: "#f97316" },
  { w: 10, c: "#06b6d4" },
  { w: 34, c: "#111111" },
  { w: 52, c: "#f97316" },
  { w: 14, c: "#06b6d4" },
  { w: 90, c: "#f97316" },
  { w: 12, c: "#111111" },
  { w: 30, c: "#06b6d4" },
  { w: 58, c: "#f97316" },
];

function Half() {
  return (
    <div className="flex shrink-0 items-center gap-3 pr-3" aria-hidden="true">
      {BARS.map((b, i) => (
        <span
          key={i}
          style={{ width: b.w, background: b.c }}
          className="inline-block h-[22px] -skew-x-[18deg]"
        />
      ))}
    </div>
  );
}

export default function SpeedStrip() {
  return (
    <div className="pointer-events-none relative overflow-hidden py-1" aria-hidden="true">
      <div className="speed-strip-track">
        <Half />
        <Half />
      </div>
    </div>
  );
}
