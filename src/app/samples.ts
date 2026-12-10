/**
 * Procedurally generated sample images — no network, deterministic. Each is a small abstract
 * "reference" study so the board feels real on first run.
 */
interface Sample {
  name: string;
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SAMPLES: Sample[] = [
  {
    name: 'Ridge at dusk.png',
    width: 1440,
    height: 900,
    draw(ctx, w, h) {
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#1d2340');
      sky.addColorStop(0.55, '#c76b5a');
      sky.addColorStop(1, '#f3c58a');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(255, 236, 200, 0.9)';
      ctx.beginPath();
      ctx.arc(w * 0.68, h * 0.52, h * 0.07, 0, Math.PI * 2);
      ctx.fill();
      const layers = ['#6a4a5c', '#4a3550', '#2e2440', '#1a1529'];
      const r = rng(7);
      layers.forEach((col, i) => {
        ctx.fillStyle = col;
        ctx.beginPath();
        const base = h * (0.55 + i * 0.12);
        ctx.moveTo(0, h);
        for (let x = 0; x <= w; x += w / 24) {
          ctx.lineTo(x, base - r() * h * (0.18 - i * 0.03));
        }
        ctx.lineTo(w, h);
        ctx.closePath();
        ctx.fill();
      });
    },
  },
  {
    name: 'Colour field.png',
    width: 900,
    height: 1200,
    draw(ctx, w, h) {
      ctx.fillStyle = '#e8e1d3';
      ctx.fillRect(0, 0, w, h);
      const blocks: [string, number, number, number, number][] = [
        ['#c2492f', 0.08, 0.06, 0.84, 0.38],
        ['#e6a23c', 0.08, 0.47, 0.84, 0.12],
        ['#27445c', 0.08, 0.62, 0.84, 0.32],
      ];
      for (const [c, x, y, bw, bh] of blocks) {
        ctx.fillStyle = c;
        ctx.globalAlpha = 0.92;
        ctx.fillRect(x * w, y * h, bw * w, bh * h);
      }
      ctx.globalAlpha = 1;
    },
  },
  {
    name: 'Orbits.png',
    width: 1000,
    height: 1000,
    draw(ctx, w, h) {
      ctx.fillStyle = '#0f1a1c';
      ctx.fillRect(0, 0, w, h);
      const r = rng(21);
      for (let i = 0; i < 26; i++) {
        ctx.strokeStyle = `hsla(${170 + r() * 50}, 60%, ${50 + r() * 25}%, ${0.35 + r() * 0.5})`;
        ctx.lineWidth = 1 + r() * 6;
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, 30 + i * 17, r() * Math.PI * 2, r() * Math.PI * 2 + Math.PI * (0.4 + r()));
        ctx.stroke();
      }
      ctx.fillStyle = '#f2c14e';
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, 22, 0, Math.PI * 2);
      ctx.fill();
    },
  },
  {
    name: 'Tide lines.png',
    width: 1600,
    height: 900,
    draw(ctx, w, h) {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#0b3954');
      g.addColorStop(1, '#087e8b');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 40; i++) {
        ctx.strokeStyle = `rgba(220, 245, 240, ${0.05 + (i % 5) * 0.04})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let x = 0; x <= w; x += 8) {
          const y = h * 0.1 + i * (h / 44) + Math.sin(x / 90 + i * 0.6) * 18 + Math.sin(x / 31 + i) * 4;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    },
  },
  {
    name: 'Palette study.png',
    width: 800,
    height: 800,
    draw(ctx, w, h) {
      ctx.fillStyle = '#f5f1ea';
      ctx.fillRect(0, 0, w, h);
      const cols = ['#264653', '#2a9d8f', '#e9c46a', '#f4a261', '#e76f51', '#8d6a9f', '#5c7457', '#d8c99b', '#a44a3f'];
      const n = 3;
      const pad = w * 0.06;
      const cell = (w - pad * (n + 1)) / n;
      cols.forEach((c, i) => {
        const x = pad + (i % n) * (cell + pad);
        const y = pad + Math.floor(i / n) * (cell + pad);
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.roundRect(x, y, cell, cell, cell * 0.08);
        ctx.fill();
      });
    },
  },
  {
    name: 'Figure gesture.png',
    width: 820,
    height: 1100,
    draw(ctx, w, h) {
      ctx.fillStyle = '#efe8dc';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#3a3026';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const r = rng(3);
      // Loose gesture-drawing strokes: a mannequin-like pose from simple curves.
      const strokes: [number, number][][] = [
        [[0.5, 0.12], [0.52, 0.2], [0.5, 0.42], [0.46, 0.58]],
        [[0.5, 0.22], [0.36, 0.3], [0.28, 0.42]],
        [[0.5, 0.22], [0.64, 0.28], [0.74, 0.18]],
        [[0.46, 0.58], [0.38, 0.74], [0.34, 0.9]],
        [[0.46, 0.58], [0.58, 0.72], [0.66, 0.88]],
      ];
      for (let pass = 0; pass < 3; pass++) {
        ctx.lineWidth = 2 + pass * 1.5;
        ctx.globalAlpha = 0.35 + pass * 0.2;
        for (const s of strokes) {
          ctx.beginPath();
          s.forEach(([x, y], i) => {
            const jx = (r() - 0.5) * 8;
            const jy = (r() - 0.5) * 8;
            if (i === 0) ctx.moveTo(x * w + jx, y * h + jy);
            else ctx.lineTo(x * w + jx, y * h + jy);
          });
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.ellipse(0.5 * w, 0.085 * h, w * 0.05, h * 0.045, 0.1, 0, Math.PI * 2);
      ctx.stroke();
    },
  },
];

/** Renders all samples to PNG blobs. */
export async function generateSampleImages(): Promise<{ blob: Blob; name: string }[]> {
  const out: { blob: Blob; name: string }[] = [];
  for (const s of SAMPLES) {
    const canvas = document.createElement('canvas');
    canvas.width = s.width;
    canvas.height = s.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable');
    s.draw(ctx, s.width, s.height);
    const { promise, resolve, reject } = Promise.withResolvers<Blob>();
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))), 'image/png');
    out.push({ blob: await promise, name: s.name });
  }
  return out;
}
