import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

type Face = "U" | "R" | "F" | "D" | "L" | "B";
type CubeState = Record<Face, string[]>;
type Crop = { x: number; y: number; size: number };
type RGB = [number, number, number];
type FacePhoto = { url: string; file: File; colors: string[]; samples: RGB[]; overrides: Record<number, string>; rotation: number; crop: Crop; zoom: number };

const ORDER: Face[] = ["U", "R", "F", "D", "L", "B"];
const NAMES: Record<Face, string> = {
  U: "Top / White", R: "Right / Red", F: "Front / Green",
  D: "Bottom / Yellow", L: "Left / Orange", B: "Back / Blue",
};
const PALETTE = [
  { name: "White", hex: "#f4f5f7", rgb: [244,245,247] },
  { name: "Yellow", hex: "#f2d34f", rgb: [242,211,79] },
  { name: "Red", hex: "#d94b43", rgb: [217,75,67] },
  { name: "Orange", hex: "#f08b32", rgb: [240,139,50] },
  { name: "Blue", hex: "#397bd7", rgb: [57,123,215] },
  { name: "Green", hex: "#36a66b", rgb: [54,166,107] },
];
const CENTRES: Record<Face, string> = {
  U:"#f4f5f7", R:"#d94b43", F:"#36a66b",
  D:"#f2d34f", L:"#f08b32", B:"#397bd7",
};
const GUIDES: Record<Face, string> = {
  U: "Hold WHITE on top; when looking directly at it, keep BLUE (back) along the top edge.",
  R: "Hold RED facing you; keep WHITE along the top edge and GREEN on the left.",
  F: "Hold GREEN facing you; keep WHITE along the top edge and ORANGE on the left.",
  D: "Hold YELLOW facing you; keep GREEN (front) along the top edge.",
  L: "Hold ORANGE facing you; keep WHITE along the top edge and BLUE (back) on the left.",
  B: "Hold BLUE facing you; keep WHITE along the top edge and RED on the left.",
};

function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const linear = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const x = (linear[0]*0.4124564 + linear[1]*0.3575761 + linear[2]*0.1804375) / 0.95047;
  const y = linear[0]*0.2126729 + linear[1]*0.7151522 + linear[2]*0.072175;
  const z = (linear[0]*0.0193339 + linear[1]*0.119192 + linear[2]*0.9503041) / 1.08883;
  const f = (v: number) => v > 0.008856 ? Math.cbrt(v) : 7.787*v + 16/116;
  const fx=f(x), fy=f(y), fz=f(z);
  return [116*fy-16, 500*(fx-fy), 200*(fy-fz)];
}

const PALETTE_LAB = PALETTE.map((color) => rgbToLab(color.rgb[0], color.rgb[1], color.rgb[2]));

function deltaE2000(p: [number,number,number], q: [number,number,number]): number {
  const [l1,a1,b1]=p,[l2,a2,b2]=q, c1=Math.hypot(a1,b1),c2=Math.hypot(a2,b2),mc=(c1+c2)/2;
  const g=0.5*(1-Math.sqrt(mc**7/(mc**7+25**7))), ap1=(1+g)*a1,ap2=(1+g)*a2;
  const cp1=Math.hypot(ap1,b1),cp2=Math.hypot(ap2,b2);
  const hue=(a:number,b:number)=>{if(Math.abs(a)+Math.abs(b)<1e-12)return 0;const h=Math.atan2(b,a)*180/Math.PI;return h<0?h+360:h;};
  const h1=hue(ap1,b1),h2=hue(ap2,b2),dl=l2-l1,dc=cp2-cp1;
  let dh=h2-h1;if(cp1*cp2===0)dh=0;else if(dh>180)dh-=360;else if(dh< -180)dh+=360;
  const dH=2*Math.sqrt(cp1*cp2)*Math.sin(dh*Math.PI/360), ml=(l1+l2)/2,mc2=(cp1+cp2)/2;
  let mh=h1+h2;if(cp1*cp2!==0){if(Math.abs(h1-h2)<=180)mh/=2;else if(h1+h2<360)mh=(h1+h2+360)/2;else mh=(h1+h2-360)/2;}
  const t=1-0.17*Math.cos((mh-30)*Math.PI/180)+0.24*Math.cos(2*mh*Math.PI/180)+0.32*Math.cos((3*mh+6)*Math.PI/180)-0.20*Math.cos((4*mh-63)*Math.PI/180);
  const dt=30*Math.exp(-(((mh-275)/25)**2)),rc=2*Math.sqrt(mc2**7/(mc2**7+25**7));
  const sl=1+0.015*(ml-50)**2/Math.sqrt(20+(ml-50)**2),sc=1+0.045*mc2,sh=1+0.015*mc2*t,rt=-Math.sin(2*dt*Math.PI/180)*rc;
  const x=dl/sl,y=dc/sc,z=dH/sh;return Math.sqrt(x*x+y*y+z*z+rt*y*z);
}
const PALETTE_LAB = PALETTE.map((p) => rgbToLab(p.rgb[0],p.rgb[1],p.rgb[2]));
type ColorTransform = { rows: number[][] };
function solveLinearSystem(m:number[][],v:number[]):number[]|null {
  const n=v.length,a=m.map((r,i)=>[...r,v[i]]);
  for(let col=0;col<n;col++){let pivot=col;for(let row=col+1;row<n;row++)if(Math.abs(a[row][col])>Math.abs(a[pivot][col]))pivot=row;
    if(Math.abs(a[pivot][col])<1e-10)return null;[a[col],a[pivot]]=[a[pivot],a[col]];
    const d=a[col][col];for(let j=col;j<=n;j++)a[col][j]/=d;
    for(let row=0;row<n;row++){if(row===col)continue;const k=a[row][col];for(let j=col;j<=n;j++)a[row][j]-=k*a[col][j];}}
  return a.map(r=>r[n]);
}
function buildColorTransform(photos:Partial<Record<Face,FacePhoto>>):ColorTransform {
  const anchors=ORDER.flatMap(face=>{const p=photos[face];if(!p?.samples?.[4])return[];const ref=PALETTE.find(x=>x.hex===CENTRES[face])!;
    return[{x:p.samples[4].map(v=>v/255),y:ref.rgb.map(v=>v/255)}];});
  if(anchors.length<3)return{rows:[[0,0,0,0],[0,0,0,0],[0,0,0,0]]};
  const f=anchors.map(a=>[...a.x,1]),res=anchors.map(a=>a.y.map((v,i)=>v-a.x[i]));
  const normal=Array.from({length:4},(_,i)=>Array.from({length:4},(_,j)=>f.reduce((s,r)=>s+r[i]*r[j],0)+(i===j?(i===3?0.025:0.09):0)));
  return{rows:[0,1,2].map(ch=>solveLinearSystem(normal,Array.from({length:4},(_,i)=>f.reduce((s,r,k)=>s+r[i]*res[k][ch],0)))??[0,0,0,0])};
}
function calibrateRGB(rgb:RGB,t:ColorTransform):RGB {
  const x=rgb.map(v=>v/255);
  const corrected = [0,1,2].map(ch => {
    const adjustment = t.rows[ch][0]*x[0] + t.rows[ch][1]*x[1] + t.rows[ch][2]*x[2] + t.rows[ch][3];
    return Math.round(Math.max(0,Math.min(255,(x[ch]+Math.max(-0.22,Math.min(0.22,adjustment)))*255)));
  });
  return corrected as RGB;
}
function classifyRGB(rgb:RGB, lightnessOffset=0):string {
  const lab=rgbToLab(rgb[0],rgb[1],rgb[2]);
  lab[0]=Math.max(0,Math.min(100,lab[0]+lightnessOffset));
  let best=0,dist=Infinity;
  for(let i=0;i<PALETTE_LAB.length;i++){const d=deltaE2000(lab,PALETTE_LAB[i]);if(d<dist){dist=d;best=i;}}
  return PALETTE[best].hex;
}
function classifySamples(samples:RGB[],face:Face,t:ColorTransform,overrides:Record<number,string>={}):string[] {
  const centre = rgbToLab(...calibrateRGB(samples[4],t));
  const expectedRGB = PALETTE.find(p=>p.hex===CENTRES[face])!.rgb as RGB;
  const expected = rgbToLab(expectedRGB[0],expectedRGB[1],expectedRGB[2]);
  // Per-photo L* correction handles a face photographed brighter/darker at an
  // angle, while chroma is calibrated globally from all six known centres.
  const localLightness = Math.max(-12,Math.min(12,expected[0]-centre[0]));
  return samples.map((sample,i)=>i===4?CENTRES[face]:overrides[i]??classifyRGB(calibrateRGB(sample,t),localLightness));
}

function medianPatch(data: Uint8ClampedArray, width: number, height: number, cx: number, cy: number, radius: number): [number, number, number] {
  const channels: number[][] = [[], [], []];
  const left = Math.max(0, Math.floor(cx - radius));
  const right = Math.min(width - 1, Math.ceil(cx + radius));
  const top = Math.max(0, Math.floor(cy - radius));
  const bottom = Math.min(height - 1, Math.ceil(cy + radius));
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      const offset = (y * width + x) * 4;
      const r = data[offset], g = data[offset + 1], b = data[offset + 2];
      // Keep the full patch: the median naturally rejects small glare spots,
      // while preserving genuinely white stickers and dark sticker colours.
      channels[0].push(r);
      channels[1].push(g);
      channels[2].push(b);
    }
  }
  if (!channels[0].length) return [128, 128, 128];
  return channels.map((values) => {
    values.sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)];
  }) as [number, number, number];
}

function robustStickerSample(data: Uint8ClampedArray, width: number, height: number, cx: number, cy: number): RGB {
  // Five separated micro-patches avoid letting one reflection, shadow or
  // printed speck dominate the colour estimate for the whole sticker.
  const offsets: Array<[number,number]> = [[0,0],[-14,-14],[14,-14],[-14,14],[14,14]];
  const patches = offsets.map(([dx,dy])=>medianPatch(data,width,height,cx+dx,cy+dy,9));
  return [0,1,2].map(channel=>{
    const values=patches.map(p=>p[channel]).sort((a,b)=>a-b);
    return values[2];
  }) as RGB;
}

function detectFaceCrop(bitmap: ImageBitmap): Crop {
  // Work on a small copy so the search stays fast on phones, even for 12 MP photos.
  const scale = Math.min(1, 420 / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const probe = document.createElement("canvas");
  probe.width = width;
  probe.height = height;
  const probeContext = probe.getContext("2d", { willReadFrequently: true });
  if (!probeContext) {
    const size = Math.min(bitmap.width, bitmap.height) * 0.78;
    return { x: (bitmap.width - size) / 2, y: (bitmap.height - size) / 2, size };
  }
  probeContext.drawImage(bitmap, 0, 0, width, height);
  const pixels = probeContext.getImageData(0, 0, width, height).data;
  const minSide = Math.min(width, height);

  const edge = (ax: number, ay: number, bx: number, by: number) => {
    const x1 = Math.max(0, Math.min(width - 1, Math.round(ax)));
    const y1 = Math.max(0, Math.min(height - 1, Math.round(ay)));
    const x2 = Math.max(0, Math.min(width - 1, Math.round(bx)));
    const y2 = Math.max(0, Math.min(height - 1, Math.round(by)));
    const a = (y1 * width + x1) * 4;
    const b = (y2 * width + x2) * 4;
    return Math.hypot(pixels[a] - pixels[b], pixels[a + 1] - pixels[b + 1], pixels[a + 2] - pixels[b + 2]);
  };

  const lineScore = (x: number, y: number, size: number, vertical: boolean) => {
    let total = 0, samples = 0;
    const start = 0.08, end = 0.92;
    for (let t = start; t <= end; t += 0.035) {
      if (vertical) total += edge(x - 2, y + size * t, x + 2, y + size * t);
      else total += edge(x + size * t, y - 2, x + size * t, y + 2);
      samples++;
    }
    return samples ? total / samples : 0;
  };

  let best: { x: number; y: number; size: number; score: number } | null = null;
  const step = Math.max(8, Math.round(minSide * 0.035));
  for (let ratio = 0.28; ratio <= 0.981; ratio += 0.035) {
    const size = minSide * ratio;
    for (let y = 0; y + size <= height; y += step) {
      for (let x = 0; x + size <= width; x += step) {
        const outer = (
          lineScore(x, y, size, true) +
          lineScore(x + size, y, size, true) +
          lineScore(x, y, size, false) +
          lineScore(x, y + size, size, false)
        ) / 4;
        const inner = (
          lineScore(x + size / 3, y, size, true) +
          lineScore(x + size * 2 / 3, y, size, true) +
          lineScore(x, y + size / 3, size, false) +
          lineScore(x, y + size * 2 / 3, size, false)
        ) / 4;
        const centrePenalty = Math.hypot((x + size / 2 - width / 2) / width, (y + size / 2 - height / 2) / height);
        const score = outer * 0.48 + inner * 0.52 + ratio * 5 - centrePenalty * 5;
        if (!best || score > best.score) best = { x, y, size, score };
      }
    }
  }

  // A low edge score means there was no convincing square grid. Use a sensible
  // central crop instead of confidently zooming into an unrelated object.
  if (!best || best.score < 17) {
    const size = minSide * 0.78;
    return { x: (bitmap.width - size) / 2, y: (bitmap.height - size) / 2, size };
  }
  return {
    x: best.x / scale,
    y: best.y / scale,
    size: best.size / scale,
  };
}

async function readFace(file: File, face: Face, rotation: number, cropMode: number | null | Crop): Promise<{ url: string; colors: string[]; samples: RGB[]; crop: Crop; zoom: number }> {
  // Decode without applying EXIF orientation. The user controls rotation explicitly.
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "none" });
  } catch {
    bitmap = await createImageBitmap(file);
  }
  try {
    const crop = typeof cropMode === "number"
      ? (() => {
          const size = Math.min(bitmap.width, bitmap.height) * cropMode;
          return { x: (bitmap.width - size) / 2, y: (bitmap.height - size) / 2, size };
        })()
      : cropMode ?? detectFaceCrop(bitmap);
    const canvas = document.createElement("canvas");
    canvas.width = 360;
    canvas.height = 360;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("This browser could not read the photo.");
    ctx.save();
    ctx.translate(180, 180);
    ctx.rotate(rotation * Math.PI / 180);
    ctx.drawImage(bitmap, crop.x, crop.y, crop.size, crop.size, -180, -180, 360, 360);
    ctx.restore();

    const image = ctx.getImageData(0, 0, 360, 360);
    const samples: [number, number, number][] = [];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        // Sample the sticker's central 32%, away from the dark gaps and bevels.
        samples.push(robustStickerSample(image.data, 360, 360, col * 120 + 60, row * 120 + 60));
      }
    }

    // The six known centre stickers are calibrated together after capture.
    const colors = samples.map((sample, index) => index === 4 ? CENTRES[face] : classifyRGB(sample));

    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((value) => value ? resolve(value) : reject(new Error("Could not prepare the photo preview.")), "image/jpeg", 0.92)
    );
    return {
      url: URL.createObjectURL(blob),
      colors,
      samples,
      crop,
      zoom: crop.size / Math.min(bitmap.width, bitmap.height),
    };
  } finally {
    bitmap.close();
  }
}

export default function PhotoScanner({
  onApply, onCancel, renderCube,
}: {
  onApply: (cube: CubeState) => void;
  onCancel: () => void;
  renderCube: (cube: CubeState, onStickerClick: (hit: { face: Face; index: number }) => void, selectedColor: string) => ReactNode;
}) {
  const [photos, setPhotos] = useState<Partial<Record<Face, FacePhoto>>>({});
  const photosRef = useRef(photos);
  photosRef.current = photos;
  const [face, setFace] = useState<Face>("F");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cropScale, setCropScale] = useState(1);
  const [selectedSticker, setSelectedSticker] = useState<number | null>(null);
  const [selectedColor, setSelectedColor] = useState(PALETTE[2].hex);
  const [previewCube, setPreviewCube] = useState<CubeState>(() => ({
    U: Array(9).fill(CENTRES.U), R: Array(9).fill(CENTRES.R),
    F: Array(9).fill(CENTRES.F), D: Array(9).fill(CENTRES.D),
    L: Array(9).fill(CENTRES.L), B: Array(9).fill(CENTRES.B),
  }));
  const count = useMemo(() => ORDER.filter((f) => photos[f]).length, [photos]);
  const colorTransform = useMemo(() => buildColorTransform(photos), [photos]);
  const recognizedColors = useMemo(() => {
    const result: Partial<Record<Face,string[]>> = {};
    for (const f of ORDER) { const p=photos[f]; if(p) result[f]=classifySamples(p.samples,f,colorTransform,p.overrides); }
    return result;
  },[photos,colorTransform]);
  useEffect(() => {
    setPreviewCube(current => {
      let changed=false;const next={...current};
      for(const f of ORDER){const colors=recognizedColors[f];if(colors&&colors.some((v,i)=>v!==current[f][i])){next[f]=colors;changed=true;}}
      return changed?next:current;
    });
  },[recognizedColors]);

  useEffect(() => () => {
    for (const photo of Object.values(photosRef.current)) {
      if (photo?.url) URL.revokeObjectURL(photo.url);
    }
  }, []);

  const addPhoto = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) { setError("Choose an image file."); return; }
    const targetFace = face;
    setBusy(true);
    setError("");
    try {
      const existing = photos[targetFace];
      const result = await readFace(file, targetFace, existing?.rotation ?? 0, null);
      if (existing?.url) URL.revokeObjectURL(existing.url);
      setPhotos((current) => ({
        ...current,
        [targetFace]: { ...result, file, rotation: existing?.rotation ?? 0, overrides: {} },
      }));
      setPreviewCube((current) => ({
        ...current,
        [targetFace]: result.colors.map((color, index) => index === 4 ? CENTRES[targetFace] : color),
      }));
      setCropScale(result.zoom);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read that photo.");
    } finally {
      setBusy(false);
    }
  };

  const rotate = async () => {
    const targetFace = face;
    const current = photos[targetFace];
    if (!current || busy) return;
    setBusy(true);
    setError("");
    try {
      const rotation = (current.rotation + 90) % 360;
      const result = await readFace(current.file, targetFace, rotation, current.crop);
      URL.revokeObjectURL(current.url);
      setPhotos((items) => ({ ...items, [targetFace]: { ...result, file: current.file, rotation, overrides: current.overrides } }));
      setPreviewCube((items) => ({
        ...items,
        [targetFace]: result.colors.map((color, index) => index === 4 ? CENTRES[targetFace] : color),
      }));
    } catch {
      setError("Couldn't rotate that photo. Please upload it again.");
    } finally {
      setBusy(false);
    }
  };

  const updateCropScale = async (value: number) => {
    const targetFace = face;
    const current = photos[targetFace];
    setCropScale(value);
    if (!current || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await readFace(current.file, targetFace, current.rotation, value);
      URL.revokeObjectURL(current.url);
      setPhotos((items) => ({ ...items, [targetFace]: { ...result, file: current.file, rotation: current.rotation, overrides: current.overrides } }));
      setPreviewCube((items) => ({
        ...items,
        [targetFace]: result.colors.map((color, index) => index === 4 ? CENTRES[targetFace] : color),
      }));
    } catch {
      setError("Couldn't adjust the framing. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const autoZoom = async () => {
    const targetFace = face;
    const current = photos[targetFace];
    if (!current || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await readFace(current.file, targetFace, current.rotation, null);
      URL.revokeObjectURL(current.url);
      setPhotos((items) => ({ ...items, [targetFace]: { ...result, file: current.file, rotation: current.rotation, overrides: current.overrides } }));
      setPreviewCube((items) => ({
        ...items,
        [targetFace]: result.colors.map((color, index) => index === 4 ? CENTRES[targetFace] : color),
      }));
      setCropScale(result.zoom);
    } catch {
      setError("Couldn't detect the cube face. Try adjusting the framing slider.");
    } finally {
      setBusy(false);
    }
  };

  const correctSticker = (color: string) => {
    if (selectedSticker === null || !photos[face]) return;
    setPhotos((current) => ({
      ...current,
      [face]: { ...current[face]!, overrides: { ...current[face]!.overrides, [selectedSticker]: color }, colors: current[face]!.colors.map((c, i) => i === selectedSticker ? color : c) }
    }));
    setPreviewCube((current) => ({ ...current, [face]: current[face].map((c, i) => i === selectedSticker ? color : c) }));
    setSelectedSticker(null);
  };

  const handle3dStickerClick = ({ face: hitFace, index }: { face: Face; index: number }) => {
    if (index === 4) return;
    setPreviewCube((current) => ({ ...current, [hitFace]: current[hitFace].map((c, i) => i === index ? selectedColor : c) }));
    setPhotos((current) => current[hitFace] ? ({
      ...current,
      [hitFace]: { ...current[hitFace]!, overrides: { ...current[hitFace]!.overrides, [index]: selectedColor }, colors: current[hitFace]!.colors.map((c, i) => i === index ? selectedColor : c) }
    }) : current);
  };

  const apply = () => {
    if (count !== 6) return;
    const finalCube = { ...previewCube };
    for (const f of ORDER) if (recognizedColors[f]) finalCube[f] = recognizedColors[f]!;
    onApply(finalCube);
  };

  return <section className="photo-scanner">
    <div className="scanner-heading">
      <div><span className="section-kicker">CAMERA & PHOTO INPUT</span><h2>Scan your six faces</h2>
        <p>Take a straight-on photo of each face, or choose one from your library. Photos are processed on this device.</p></div>
      <button className="secondary-button scanner-cancel" onClick={onCancel}>Back to builder</button>
    </div>
    <div className="scanner-progress"><span>{count} / 6 faces captured</span><div><i style={{ width: (count / 6 * 100) + "%" }} /></div></div>
    <div className="scanner-layout">
      <div className="scanner-face-list">
        {ORDER.map((f) => <button key={f} className={face === f ? "scanner-face active" : "scanner-face"} onClick={() => { setFace(f); setCropScale(photos[f]?.zoom ?? 1); setSelectedSticker(null); }}>
          <span className="scanner-face-dot" style={{ background: CENTRES[f] }} />
          <span>{NAMES[f]}</span><b>{photos[f] ? "✓" : "＋"}</b>
        </button>)}
      </div>
      <div className="scanner-work">
        <div className="scanner-instructions"><strong>{NAMES[face]}</strong><p>{GUIDES[face]}</p>
          <small>Fill the photo with just this square face. Keep the camera straight-on, use bright even light, and avoid glare.</small></div>
        {photos[face] ? <div className="scanner-photo-wrap">
          <img src={photos[face]!.url} alt={NAMES[face] + " cube face"} />
          <div className="scanner-grid">{(recognizedColors[face] ?? photos[face]!.colors).map((color, i) => <button type="button" aria-label={`Sticker ${i+1}: ${color}. Tap to correct`} key={i} style={{ background: color, outline: selectedSticker === i ? "3px solid #fff" : "none" }} onClick={() => setSelectedSticker(i)} />)}</div>
        </div> : <div className="scanner-empty"><span>▦</span><strong>No photo yet</strong><small>Choose a photo or use your phone camera.</small></div>}
        <div className="scanner-actions">
          <label className="secondary-button upload-photo">📷 {photos[face] ? "Replace photo" : "Take / choose photo"}
            <input type="file" accept="image/*" capture="environment" onChange={(e) => { void addPhoto(e.target.files?.[0]); e.currentTarget.value = ""; }} />
          </label>
          <button className="secondary-button" onClick={() => void rotate()} disabled={!photos[face] || busy}>Rotate 90°</button>
          {photos[face] && <button className="secondary-button" onClick={() => { URL.revokeObjectURL(photos[face]!.url); setPhotos((items) => { const copy = { ...items }; delete copy[face]; return copy; }); setPreviewCube((items) => ({ ...items, [face]: Array(9).fill(CENTRES[face]) })); setCropScale(1); setSelectedSticker(null); }}>Remove</button>}
        </div>
        {photos[face] && <div className="scanner-correction">
          <strong>Wrong colour? Tap a square above, then choose its real colour.</strong>
          {selectedSticker !== null && <div className="scanner-palette">{PALETTE.map((p) => <button type="button" key={p.name} title={p.name} aria-label={p.name} style={{ background: p.hex }} onClick={() => correctSticker(p.hex)} />)}<button type="button" className="scanner-clear-selection" onClick={() => setSelectedSticker(null)}>Cancel</button></div>}
        </div>}
        <div className="scanner-framing"><div className="scanner-framing-heading"><label htmlFor="scanner-crop">Face zoom: {Math.round(cropScale*100)}%</label><button type="button" className="secondary-button" disabled={busy || !photos[face]} onClick={() => void autoZoom()}>Auto detect face</button><button type="button" className="secondary-button" disabled={busy || !photos[face]} onClick={() => void updateCropScale(1)}>Reset</button></div><input id="scanner-crop" type="range" min="45" max="100" step="5" value={Math.round(cropScale*100)} disabled={busy || !photos[face]} onChange={(e) => void updateCropScale(Number(e.target.value)/100)} /><small>Auto detect looks for the square face and its 3×3 sticker grid. Use the slider to fine-tune this face only.</small></div>
        {photos[face] && <p className="scanner-detected">Detected colours are shown over the photo. Check the face orientation and lighting; you can correct any mistakes in the 3D builder after importing.</p>}
        {error && <p className="scanner-error" role="alert">{error}</p>}
        {busy && <p className="scanner-detected">Reading photo…</p>}
      </div>
    </div>
    <div className="scanner-live-cube">
      <div className="scanner-live-cube-heading">
        <div><span className="section-kicker">LIVE 3D REVIEW</span><h3>Check and edit your whole cube</h3></div>
        <span>DRAG TO ROTATE · TAP TO PAINT</span>
      </div>
      {renderCube(previewCube, handle3dStickerClick, selectedColor)}
      <div className="scanner-live-palette">
        <strong>Paint colour</strong>
        {PALETTE.map((p) => <button type="button" key={p.name} aria-label={`Select ${p.name}`} title={p.name} className={selectedColor === p.hex ? "active" : ""} style={{ background: p.hex }} onClick={() => setSelectedColor(p.hex)} />)}
        <span>{PALETTE.find((p) => p.hex === selectedColor)?.name}</span>
      </div>
      <p className="scanner-detected">Every captured face appears here immediately. Changes made on this 3D cube also update the photo review and the cube imported into the manual builder.</p>
    </div>
    <div className="scanner-footer"><span>Photos stay on your device; CUBEX does not upload them.</span>
      <button className="primary-button scanner-import" onClick={apply} disabled={count !== 6 || busy}>Import 6 faces into builder →</button>
    </div>
  </section>;
}
