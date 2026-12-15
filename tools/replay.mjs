// Teil von tools/replay.py: führt die Erkennung auf Vorher/Nachher-Bildern aus.
import { readFileSync } from 'node:fs';
import {
  calibrate, applyH, boardMask, toPlanar, blurPlanes, DartDetector, dartDirectionModel, scoreAt,
} from '../vision.js';
import { dartLabel } from '../logic.js';

const jobs = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const extra = JSON.parse(process.argv[3] || '{}');
let exact = 0, field = 0, n = 0, errSum = 0;
for (const { sample: s, before, after } of jobs) {
  const r = s.replay;
  const { w, h, crop, scale } = r;
  const toProc = (p) => ({ x: (p.x - crop.x0) * scale, y: (p.y - crop.y0) * scale });
  const cal = calibrate(s.calib.map(toProc));
  const model = dartDirectionModel(cal.toImage, (s.video.w / 2 - crop.x0) * scale, (s.video.h / 2 - crop.y0) * scale);
  const direction = model ? (x, y) => { const b = applyH(cal.toBoard, x, y); return model(b.x, b.y); } : null;
  const det = new DartDetector(w, h, boardMask(cal.toBoard, w, h, 205), { channels: 3, threshold: r.threshold, direction, ...extra });
  const planes = new Float32Array(3 * w * h), blurred = new Float32Array(3 * w * h);
  const feed = (file, t) => {
    toPlanar(new Uint8ClampedArray(readFileSync(file)), w, h, planes);
    blurPlanes(planes, w, h, 3, blurred);
    return det.process(blurred, t);
  };
  let t = 0, ev = null;
  for (let i = 0; i < 3; i++) feed(before, (t += 100));
  for (let i = 0; i < 10 && !(ev && ev.type !== 'ignored'); i++) {
    const e = feed(after, (t += 100));
    if (e) ev = e;
  }
  // Markierte Spitze in Pixel der Erkennungsbilder umrechnen.
  let truth = null;
  if (s.tip) {
    const k = s.box.side / s.size;
    truth = toProc({ x: s.box.x + s.tip.x * k, y: s.box.y + s.tip.y * k });
  }
  const got = ev?.type === 'dart' ? ev.tip : null;
  const lab = (p) => { if (!p) return '–'; const b = applyH(cal.toBoard, p.x, p.y); return dartLabel(scoreAt(b.x, b.y)); };
  const err = got && truth ? Math.hypot(got.x - truth.x, got.y - truth.y) : null;
  if (s.isDart) {
    n++;
    if (lab(got) === s.label) exact++;
    if (lab(got).replace(/^[DT]/, '') === String(s.label).replace(/^[DT]/, '')) field++;
    if (err != null) errSum += err;
  }
  console.log(`${s.file.slice(7, 20)}  markiert ${String(s.label ?? 'kein Dart').padEnd(9)} erkannt ${lab(got).padEnd(4)} ${err != null ? `Abstand ${err.toFixed(1)} px` : ''} ${ev?.info?.method || ev?.reason || ''}`);
}
console.log(`\nexakt ${exact}/${n}, Feld ${field}/${n}, mittlerer Abstand ${(errSum / Math.max(1, n)).toFixed(1)} px`);
