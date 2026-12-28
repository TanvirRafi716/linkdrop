import React, { useEffect, useRef } from "react";

export function Sky({ light }) {
  const ref = useRef();
  useEffect(() => {
    const canvas = ref.current,
      ctx = canvas.getContext("2d");
    function paint() {
      const w = canvas.clientWidth,
        h = canvas.clientHeight,
        d = Math.min(devicePixelRatio, 2);
      canvas.width = w * d;
      canvas.height = h * d;
      ctx.scale(d, d);
      let seed = 981;
      const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const color = (k) =>
        getComputedStyle(canvas)
          .getPropertyValue("--" + k)
          .trim();
      const horizon = h * 0.875;
      const fill = (x, y, width, height) => ctx.fillRect(x, y, width, height);
      const star = color("star");
      ctx.fillStyle = star;
      for (let i = 0; i < (w * h) / 2050; i++) {
        let x = rand() * w,
          y = rand() * h * 0.82,
          r = rand() ** 4 * 1.4 + 0.35;
        if (Math.abs(x - w / 2) < w * 0.24 && y < h * 0.68) continue;
        ctx.globalAlpha = 0.12 + rand() * 0.65;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, 7);
        ctx.fill();
        if (i % 24 === 0) {
          fill(x - 0.45, y - 4, 0.9, 8);
          fill(x - 3.5, y - 0.45, 7, 0.9);
        }
      }
      for (const [x, y, l] of [
        [w<700?0.03:0.21, w<700?0.37:0.27, w<700?40:98],
        [0.87, 0.19, 65],
        [0.77, 0.56, 44],
      ]) {
        const g = ctx.createLinearGradient(
          w * x,
          h * y,
          w * x + l,
          h * y - l * 0.45,
        );
        g.addColorStop(0, star);
        g.addColorStop(1, "transparent");
        ctx.fillStyle = g;
        ctx.globalAlpha = 0.62;
        ctx.beginPath();
        ctx.moveTo(w * x, h * y);
        ctx.lineTo(w * x + l, h * y - l * 0.45);
        ctx.lineTo(w * x, h * y + 1.5);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      const lake = ctx.createLinearGradient(0, horizon, 0, h);
      lake.addColorStop(0, color("water"));
      lake.addColorStop(1, color("near"));
      ctx.fillStyle = lake;
      fill(0, horizon, w, h);
      ctx.fillStyle = star;
      for (let i = 0; i < 950; i++) {
        const depth = rand();
        ctx.globalAlpha = rand() * 0.26 * (1 - depth);
        fill(
          rand() * w,
          horizon + depth * (h - horizon),
          rand() * w * 0.06,
          0.45 + rand(),
        );
      }
      const profiles = [
        [
          65, 68, 63, 71, 69, 75, 76, 80, 78, 83, 86, 82, 79, 81, 73, 75, 68,
          64, 69, 61, 63,
        ],
        [
          68, 70, 74, 72, 77, 80, 79, 82, 85, 83, 87, 85, 84, 81, 82, 76, 75,
          71, 73, 68, 67,
        ],
        [
          71, 76, 75, 79, 81, 84, 83, 86, 87, 88, 89, 88, 86, 85, 82, 83, 78,
          76, 74, 73, 72,
        ],
        [
          77, 78, 81, 84, 86, 87, 88, 89, 91, 93, 94, 93, 91, 89, 88, 86, 84,
          82, 81, 78, 76,
        ],
        [
          81, 84, 86, 88, 90, 92, 93, 95, 99, 102, 106, 103, 99, 96, 94, 92, 89,
          87, 85, 83, 80,
        ],
        [
          87, 90, 91, 94, 95, 98, 100, 103, 108, 111, 112, 110, 107, 104, 102,
          99, 96, 94, 91, 89, 86,
        ],
      ];
      profiles.forEach((profile, j) => {
        ctx.globalAlpha = 1;
        ctx.fillStyle = color("ridge" + j);
        const noise = Array.from({ length: 6 }, (_, k) =>
          Array.from({ length: 2 + Math.ceil(w / 2 ** k) }, () => rand() - 0.5),
        );
        const edge = (x) => {
          const p = (x / w) * 20,
            i = Math.floor(p),
            t = p - i;
          let y = ((profile[i] * (1 - t) + profile[i + 1] * t) * h) / 100;
          noise.forEach((arr, k) => {
            const p = x / 2 ** k,
              i = Math.floor(p),
              t = p - i;
            y += (arr[i] * (1 - t) + arr[i + 1] * t) * 2 ** (k * 0.68);
          });
          return y;
        };
        const bottom = j < 4 ? horizon + Math.max(0, j - 1) * h * 0.009 : h;
        for (let x = 0; x < w; x++) {
          const y = edge(x);
          if (y >= bottom) continue;
          fill(x, y, 1.2, bottom - y + 0.5);
          if (j < 2 || rand() > 0.46) continue;
          const size =
            (j === 5 ? 95 : j === 4 ? 39 : j === 3 ? 18 : 8) *
            (0.2 + rand()) *
            (0.2 + Math.abs(x / w - 0.5) * 1.65) *
            Math.min(1, w / 750 + 0.25);
          fill(x, y - size, Math.max(0.5, size * 0.022), size + 2);
          for (let a = 0; a < 13; a++) {
            const v = (a + 1) / 14,
              base = y - size * (1 - v),
              r = size * (0.025 + 0.14 * v) * (0.6 + rand() * 0.5);
            ctx.beginPath();
            ctx.moveTo(x, base - size * 0.22);
            ctx.lineTo(x - r, base);
            ctx.lineTo(x, base - size * 0.05);
            ctx.lineTo(x + r, base + rand());
            ctx.fill();
          }
        }
      });
    }
    const obs = new ResizeObserver(paint);
    obs.observe(canvas);
    return () => obs.disconnect();
  }, [light]);
  return <canvas ref={ref} aria-hidden="true" />;
}
