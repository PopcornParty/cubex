import { useEffect, useMemo, useState, type ReactNode } from "react";

type Face = "U" | "R" | "F" | "D" | "L" | "B";
type CubeState = Record<Face, string[]>;
type FacePhoto = { url: string; file: File; colors: string[]; rotation: number };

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

function classify(r: number, g: number, b: number): string {
  // Compare normalized channel ratios so moderate brightness changes matter less.
  const total = Math.max(1, r + g + b);
  const sample = [r / total, g / total, b / total];
  let best = PALETTE[0];
  let bestDistance = Infinity;
  for (const color of PALETTE) {
    const sum = color.rgb.reduce((s, v) => s + v, 0);
    const ref = color.rgb.map((v) => v / sum);
    const distance = sample.reduce((s, v, i) => s + (v - ref[i]) ** 2, 0);
    if (distance < bestDistance) { bestDistance = distance; best = color; }
  }
  return best.hex;
}

function readFace(file: File, rotation: number, cropScale: number): Promise<{ url: string; colors: string[] }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 360; canvas.height = 360;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("This browser could not read the photo.");
        const side = Math.min(image.naturalWidth, image.naturalHeight) * cropScale;
        const sx = (image.naturalWidth - side) / 2;
        const sy = (image.naturalHeight - side) / 2;
        ctx.save();
        ctx.translate(180, 180);
        ctx.rotate(rotation * Math.PI / 180);
        ctx.drawImage(image, sx, sy, side, side, -180, -180, 360, 360);
        ctx.restore();
        const colors: string[] = [];
        for (let row = 0; row < 3; row++) {
          for (let col = 0; col < 3; col++) {
            const values: number[][] = [];
            const cx = Math.round((col + 0.5) * 120);
            const cy = Math.round((row + 0.5) * 120);
            for (let y = cy - 7; y <= cy + 7; y++) {
              for (let x = cx - 7; x <= cx + 7; x++) {
                const pixel = ctx.getImageData(x, y, 1, 1).data;
                values.push([pixel[0], pixel[1], pixel[2]]);
              }
            }
            const median = [0,1,2].map((channel) => {
              const sorted = values.map((v) => v[channel]).sort((a,b) => a-b);
              return sorted[Math.floor(sorted.length / 2)];
            });
            colors.push(classify(median[0], median[1], median[2]));
          }
        }
        resolve({ url, colors });
      } catch (error) {
        URL.revokeObjectURL(url);
        reject(error);
      }
    };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Could not open that image.")); };
    image.src = url;
  });
}

export default function PhotoScanner({
  onApply, onCancel, renderCube,
}: {
  onApply: (cube: CubeState) => void;
  onCancel: () => void;
  renderCube: (cube: CubeState, onStickerClick: (hit: { face: Face; index: number }) => void, selectedColor: string) => ReactNode;
}) {
  const [photos, setPhotos] = useState<Partial<Record<Face, FacePhoto>>>({});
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

  useEffect(() => () => {
    for (const photo of Object.values(photos)) {
      if (photo?.url) URL.revokeObjectURL(photo.url);
    }
  }, []);

  const addPhoto = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) { setError("Choose an image file."); return; }
    setBusy(true); setError("");
    try {
      const existing = photos[face];
      const result = await readFace(file, existing?.rotation ?? 0, cropScale);
      if (existing?.url) URL.revokeObjectURL(existing.url);
      setPhotos((current) => ({ ...current, [face]: { ...result, file, rotation: existing?.rotation ?? 0 } }));
      setPreviewCube((current) => ({ ...current, [face]: result.colors.map((color, index) => index === 4 ? CENTRES[face] : color) }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read that photo.");
    } finally { setBusy(false); }
  };

  const rotate = async () => {
    const current = photos[face];
    if (!current) return;
    setBusy(true);
    try {
      const rotation = (current.rotation + 90) % 360;
      const result = await readFace(current.file, rotation, cropScale);
      URL.revokeObjectURL(current.url);
      setPhotos((items) => ({ ...items, [face]: { ...result, file: current.file, rotation } }));
      setPreviewCube((items) => ({ ...items, [face]: result.colors.map((color, index) => index === 4 ? CENTRES[face] : color) }));
    } catch {
      setError("Couldn't rotate that photo. Please upload it again.");
    } finally { setBusy(false); }
  };

  const updateCropScale = async (value: number) => {
    setCropScale(value);
    setBusy(true); setError("");
    try {
      const updated: Partial<Record<Face, FacePhoto>> = { ...photos };
      for (const f of ORDER) {
        const current = photos[f];
        if (!current) continue;
        const result = await readFace(current.file, current.rotation, value);
        URL.revokeObjectURL(current.url);
        updated[f] = { ...result, file: current.file, rotation: current.rotation };
      }
      setPhotos(updated);
      setPreviewCube((currentCube) => {
        const next = { ...currentCube };
        for (const f of ORDER) if (updated[f]) next[f] = updated[f]!.colors.map((color, index) => index === 4 ? CENTRES[f] : color);
        return next;
      });
    } catch {
      setError("Couldn't re-read the photos with that framing. Please try again.");
    } finally { setBusy(false); }
  };

  const correctSticker = (color: string) => {
    if (selectedSticker === null || !photos[face]) return;
    setPhotos((current) => ({
      ...current,
      [face]: { ...current[face]!, colors: current[face]!.colors.map((c, i) => i === selectedSticker ? color : c) }
    }));
    setPreviewCube((current) => ({ ...current, [face]: current[face].map((c, i) => i === selectedSticker ? color : c) }));
    setSelectedSticker(null);
  };

  const handle3dStickerClick = ({ face: hitFace, index }: { face: Face; index: number }) => {
    if (index === 4) return;
    setPreviewCube((current) => ({ ...current, [hitFace]: current[hitFace].map((c, i) => i === index ? selectedColor : c) }));
    setPhotos((current) => current[hitFace] ? ({
      ...current,
      [hitFace]: { ...current[hitFace]!, colors: current[hitFace]!.colors.map((c, i) => i === index ? selectedColor : c) }
    }) : current);
  };

  const apply = () => {
    if (count !== 6) return;
    onApply(previewCube);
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
        {ORDER.map((f) => <button key={f} className={face === f ? "scanner-face active" : "scanner-face"} onClick={() => setFace(f)}>
          <span className="scanner-face-dot" style={{ background: CENTRES[f] }} />
          <span>{NAMES[f]}</span><b>{photos[f] ? "✓" : "＋"}</b>
        </button>)}
      </div>
      <div className="scanner-work">
        <div className="scanner-instructions"><strong>{NAMES[face]}</strong><p>{GUIDES[face]}</p>
          <small>Fill the photo with just this square face. Keep the camera straight-on, use bright even light, and avoid glare.</small></div>
        {photos[face] ? <div className="scanner-photo-wrap">
          <img src={photos[face]!.url} alt={NAMES[face] + " cube face"} style={{ transform: `rotate(${photos[face]!.rotation}deg)` }} />
          <div className="scanner-grid" style={{ transform: `rotate(${photos[face]!.rotation}deg)` }}>{photos[face]!.colors.map((color, i) => <button type="button" aria-label={`Sticker ${i+1}: ${color}. Tap to correct`} key={i} style={{ background: color, outline: selectedSticker === i ? "3px solid #fff" : "none" }} onClick={() => setSelectedSticker(i)} />)}</div>
        </div> : <div className="scanner-empty"><span>▦</span><strong>No photo yet</strong><small>Choose a photo or use your phone camera.</small></div>}
        <div className="scanner-actions">
          <label className="secondary-button upload-photo">📷 {photos[face] ? "Replace photo" : "Take / choose photo"}
            <input type="file" accept="image/*" capture="environment" onChange={(e) => { void addPhoto(e.target.files?.[0]); e.currentTarget.value = ""; }} />
          </label>
          <button className="secondary-button" onClick={() => void rotate()} disabled={!photos[face] || busy}>Rotate 90°</button>
          {photos[face] && <button className="secondary-button" onClick={() => { URL.revokeObjectURL(photos[face]!.url); setPhotos((items) => { const copy = { ...items }; delete copy[face]; return copy; }); setPreviewCube((items) => ({ ...items, [face]: Array(9).fill(CENTRES[face]) })); }}>Remove</button>}
        </div>
        {photos[face] && <div className="scanner-correction">
          <strong>Wrong colour? Tap a square above, then choose its real colour.</strong>
          {selectedSticker !== null && <div className="scanner-palette">{PALETTE.map((p) => <button type="button" key={p.name} title={p.name} aria-label={p.name} style={{ background: p.hex }} onClick={() => correctSticker(p.hex)} />)}<button type="button" className="scanner-clear-selection" onClick={() => setSelectedSticker(null)}>Cancel</button></div>}
        </div>}
        <div className="scanner-framing"><label htmlFor="scanner-crop">Face framing: {Math.round(cropScale*100)}%</label><input id="scanner-crop" type="range" min="45" max="100" step="5" value={Math.round(cropScale*100)} disabled={busy} onChange={(e) => void updateCropScale(Number(e.target.value)/100)} /><small>Lower this if the cube face is smaller in the photo. Keep the face centred.</small></div>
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
