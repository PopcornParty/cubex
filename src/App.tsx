import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { createTestScramble, cubeStateAfterMoves, solveCube } from "./solver";
import PhotoScanner from "./PhotoScanner";

type Face = "U" | "R" | "F" | "D" | "L" | "B";
type CubeState = Record<Face, string[]>;
type StickerHit = { face: Face; index: number };

const FACE_ORDER: Face[] = ["U", "R", "F", "D", "L", "B"];
const FACE_NAMES: Record<Face, string> = {
  U: "UP", R: "RIGHT", F: "FRONT", D: "DOWN", L: "LEFT", B: "BACK",
};
const FACE_COLORS: Record<Face, string> = {
  U: "#f4f5f7", R: "#d94b43", F: "#36a66b",
  D: "#f2d34f", L: "#f08b32", B: "#397bd7",
};

const MOVE_FACE_NAMES: Record<string, string> = {
  R: "RED-centre (right)", L: "ORANGE-centre (left)",
  U: "WHITE-centre (top)", D: "YELLOW-centre (bottom)",
  F: "GREEN-centre (front)", B: "BLUE-centre (back)",
};

function explainMove(move: string): string {
  const face = MOVE_FACE_NAMES[move[0]];
  const turn = move.endsWith("2") ? "half a turn (180°)" :
    move.endsWith("'") ? "anticlockwise (one quarter-turn)" :
    "clockwise (one quarter-turn)";
  return `Find the ${face} face. Turn it ${turn}, judging the direction while looking straight at that face from outside the cube. If you need to, rotate the whole real cube to look directly at that face. After the turn, restore WHITE on top, GREEN facing you and RED on your right before continuing.`;
}
const PALETTE = [
  { id: "white", name: "White", hex: "#f4f5f7" },
  { id: "yellow", name: "Yellow", hex: "#f2d34f" },
  { id: "red", name: "Red", hex: "#d94b43" },
  { id: "orange", name: "Orange", hex: "#f08b32" },
  { id: "blue", name: "Blue", hex: "#397bd7" },
  { id: "green", name: "Green", hex: "#36a66b" },
];

function solvedCube(): CubeState {
  return {
    U: Array(9).fill(FACE_COLORS.U),
    R: Array(9).fill(FACE_COLORS.R),
    F: Array(9).fill(FACE_COLORS.F),
    D: Array(9).fill(FACE_COLORS.D),
    L: Array(9).fill(FACE_COLORS.L),
    B: Array(9).fill(FACE_COLORS.B),
  };
}

function cloneCube(cube: CubeState): CubeState {
  return Object.fromEntries(FACE_ORDER.map((face) => [face, [...cube[face]]])) as CubeState;
}

function getStickerIndex(face: Face, x: number, y: number, z: number): number {
  const row = 1 - y;
  let col = 0;
  switch (face) {
    case "F": col = x + 1; break;
    case "B": col = 1 - x; break;
    case "U": return (z + 1) * 3 + (x + 1);
    case "D": return (1 - z) * 3 + (x + 1);
    case "R": col = 1 - z; break;
    case "L": col = z + 1; break;
  }
  return row * 3 + col;
}

function CubeViewport({
  cube,
  onStickerClick,
  selectedColor,
  animationMove,
  animationKey,
  editable = true,
  className = "cube-viewport",
}: {
  cube: CubeState;
  onStickerClick: (hit: StickerHit) => void;
  selectedColor: string;
  animationMove: string | null;
  animationKey: number;
  editable?: boolean;
  className?: string;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    stickerMeshes: THREE.Mesh[];
    raycaster: THREE.Raycaster;
    pointer: THREE.Vector2;
    animateMove: (move: string) => void;
  } | null>(null);
  const cubeRef = useRef(cube);
  const clickRef = useRef(onStickerClick);
  const colorRef = useRef(selectedColor);

  useEffect(() => { cubeRef.current = cube; }, [cube]);
  useEffect(() => { clickRef.current = onStickerClick; }, [onStickerClick]);
  useEffect(() => { colorRef.current = selectedColor; }, [selectedColor]);

  useEffect(() => {
    const host = mountRef.current;
    if (!host) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#0d131c");
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
    camera.position.set(5.4, 4.5, 6.7);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setSize(host.clientWidth, host.clientHeight);
    renderer.domElement.setAttribute("aria-label", "Interactive 3D Rubik's Cube. Drag to rotate and tap a sticker to recolour it.");
    host.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xffffff, 2.1));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
    keyLight.position.set(4, 7, 6);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x6ca9ff, 0.65);
    rimLight.position.set(-5, 2, -4);
    scene.add(rimLight);

    const cubeGroup = new THREE.Group();
    // Lift the model slightly in compact viewports so the cube sits higher
    // in the available mobile canvas, leaving less dead space underneath.
    if (host.clientWidth <= 700) cubeGroup.position.y = 0.2;
    scene.add(cubeGroup);
    const darkMaterial = new THREE.MeshStandardMaterial({
      color: "#090c11", roughness: 0.58, metalness: 0.08,
    });
    const stickerMeshes: THREE.Mesh[] = [];
    const cubieMeshes: Array<{ mesh: THREE.Mesh; x: number; y: number; z: number }> = [];

    const faces: Array<{
      face: Face; normal: THREE.Vector3; rotation: THREE.Euler;
    }> = [
      { face: "F", normal: new THREE.Vector3(0, 0, 1), rotation: new THREE.Euler(0, 0, 0) },
      { face: "B", normal: new THREE.Vector3(0, 0, -1), rotation: new THREE.Euler(0, Math.PI, 0) },
      { face: "R", normal: new THREE.Vector3(1, 0, 0), rotation: new THREE.Euler(0, Math.PI / 2, 0) },
      { face: "L", normal: new THREE.Vector3(-1, 0, 0), rotation: new THREE.Euler(0, -Math.PI / 2, 0) },
      { face: "U", normal: new THREE.Vector3(0, 1, 0), rotation: new THREE.Euler(-Math.PI / 2, 0, 0) },
      { face: "D", normal: new THREE.Vector3(0, -1, 0), rotation: new THREE.Euler(Math.PI / 2, 0, 0) },
    ];

    for (let x = -1; x <= 1; x++) {
      for (let y = -1; y <= 1; y++) {
        for (let z = -1; z <= 1; z++) {
          const cubie = new THREE.Mesh(new THREE.BoxGeometry(0.97, 0.97, 0.97), darkMaterial);
          cubie.position.set(x, y, z);
          cubeGroup.add(cubie);
          cubieMeshes.push({ mesh: cubie, x, y, z });

          for (const faceInfo of faces) {
            const { face, normal, rotation } = faceInfo;
            const isOuter =
              (face === "F" && z === 1) || (face === "B" && z === -1) ||
              (face === "R" && x === 1) || (face === "L" && x === -1) ||
              (face === "U" && y === 1) || (face === "D" && y === -1);
            if (!isOuter) continue;

            const index = getStickerIndex(face, x, y, z);
            const material = new THREE.MeshStandardMaterial({
              color: cubeRef.current[face][index],
              roughness: 0.34,
              metalness: 0.02,
              side: THREE.DoubleSide,
            });
            const sticker = new THREE.Mesh(new THREE.PlaneGeometry(0.82, 0.82), material);
            sticker.position.set(
              normal.x * 0.492,
              normal.y * 0.492,
              normal.z * 0.492,
            );
            sticker.rotation.copy(rotation);
            sticker.userData = { face, index };
            stickerMeshes.push(sticker);
            cubie.add(sticker);
          }
        }
      }
    }

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.enablePan = false;
    controls.minDistance = 5.3;
    controls.maxDistance = 12;
    controls.rotateSpeed = 0.72;
    controls.target.set(0, 0, 0);
    controls.update();

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDown: { x: number; y: number } | null = null;
    let animationFrame = 0;
    let activePivot: THREE.Group | null = null;
    let activeArrow: THREE.Group | null = null;
    let activeLayer: typeof cubieMeshes = [];

    const clearTurnAnimation = () => {
      if (animationFrame) cancelAnimationFrame(animationFrame);
      animationFrame = 0;
      if (activePivot) {
        for (const item of activeLayer) {
          cubeGroup.attach(item.mesh);
          item.mesh.position.set(item.x, item.y, item.z);
          item.mesh.quaternion.identity();
          item.mesh.scale.set(1, 1, 1);
        }
        cubeGroup.remove(activePivot);
        activePivot = null;
      }
      if (activeArrow) {
        activeArrow.traverse((object) => {
          if (object instanceof THREE.Mesh) {
            object.geometry.dispose();
            const materials = Array.isArray(object.material) ? object.material : [object.material];
            materials.forEach((material) => material.dispose());
          }
        });
        cubeGroup.remove(activeArrow);
        activeArrow = null;
      }
      activeLayer = [];
    };

    const animateMove = (move: string) => {
      clearTurnAnimation();
      const face = move[0] as Face;
      const axisName = face === "R" || face === "L" ? "x" : face === "U" || face === "D" ? "y" : "z";
      const layer = face === "R" || face === "U" || face === "F" ? 1 : -1;
      const axis = new THREE.Vector3(
        axisName === "x" ? 1 : 0,
        axisName === "y" ? 1 : 0,
        axisName === "z" ? 1 : 0,
      );
      const baseAngle = layer === 1 ? -Math.PI / 2 : Math.PI / 2;
      const turns = move.endsWith("2") ? 2 : 1;
      const sign = move.endsWith("'") ? -1 : 1;
      const targetAngle = baseAngle * turns * sign;
      activeLayer = cubieMeshes.filter((item) => Math.round(item[axisName]) === layer);
      activePivot = new THREE.Group();
      cubeGroup.add(activePivot);
      for (const item of activeLayer) activePivot.attach(item.mesh);

      const normal = axis.clone().multiplyScalar(layer);
      const reference = Math.abs(normal.y) > 0.5
        ? new THREE.Vector3(0, 0, 1)
        : new THREE.Vector3(0, 1, 0);
      // Clockwise is always -90° around the outward face normal, independent
      // of whether that normal points along +X/+Y/+Z or -X/-Y/-Z.
      const tangent = new THREE.Vector3().crossVectors(normal, reference)
        .normalize().multiplyScalar(move.endsWith("'") ? 1 : -1);
      // A curved directional arrow reads more clearly than a straight
      // ArrowHelper: it shows the quarter-turn path around the face.
      activeArrow = new THREE.Group();
      const arrowCentre = normal.clone().multiplyScalar(1.57);
      const arrowRadius = 0.58;
      const arcPoints: THREE.Vector3[] = [];
      const arcSteps = 36;
      for (let i = 0; i <= arcSteps; i++) {
        const angle = -0.98 + (1.96 * i / arcSteps);
        arcPoints.push(
          arrowCentre.clone()
            .add(reference.clone().multiplyScalar(Math.cos(angle) * arrowRadius))
            .add(tangent.clone().multiplyScalar(Math.sin(angle) * arrowRadius))
        );
      }
      const arc = new THREE.CatmullRomCurve3(arcPoints);
      const glow = new THREE.Mesh(
        new THREE.TubeGeometry(arc, 48, 0.075, 8, false),
        new THREE.MeshBasicMaterial({ color: 0x238dff, transparent: true, opacity: 0.22, depthTest: false })
      );
      const shaft = new THREE.Mesh(
        new THREE.TubeGeometry(arc, 48, 0.027, 8, false),
        new THREE.MeshBasicMaterial({ color: 0xb9e4ff, depthTest: false })
      );
      const tipDirection = arc.getTangent(1).normalize();
      const tip = new THREE.Mesh(
        new THREE.ConeGeometry(0.105, 0.25, 20),
        new THREE.MeshBasicMaterial({ color: 0x8fcaff, depthTest: false })
      );
      tip.position.copy(arc.getPoint(1)).add(tipDirection.clone().multiplyScalar(0.055));
      tip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tipDirection);
      glow.renderOrder = 20;
      shaft.renderOrder = 21;
      tip.renderOrder = 22;
      activeArrow.add(glow, shaft, tip);
      cubeGroup.add(activeArrow);

      const pivot = activePivot;
      let startedAt = 0;
      const duration = 720;
      const tick = (time: number) => {
        if (!startedAt) startedAt = time;
        const progress = Math.min((time - startedAt) / duration, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        const angle = targetAngle * eased;
        pivot.rotation.set(axis.x * angle, axis.y * angle, axis.z * angle);
        if (progress < 1) animationFrame = requestAnimationFrame(tick);
        else clearTurnAnimation();
      };
      animationFrame = requestAnimationFrame(tick);
    };

    const onPointerDown = (event: PointerEvent) => {
      pointerDown = { x: event.clientX, y: event.clientY };
    };
    const onPointerUp = (event: PointerEvent) => {
      if (!pointerDown) return;
      const moved = Math.hypot(event.clientX - pointerDown.x, event.clientY - pointerDown.y);
      pointerDown = null;
      if (moved > 6 || !editable) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(stickerMeshes, false);
      if (!hits.length) return;
      const data = hits[0].object.userData as StickerHit;
      if (data.index === 4) return;
      clickRef.current(data);
    };
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);

    let frame = 0;
    const animate = () => {
      frame = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const resizeObserver = new ResizeObserver(() => {
      if (!host.clientWidth || !host.clientHeight) return;
      camera.aspect = host.clientWidth / host.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(host.clientWidth, host.clientHeight);
    });
    resizeObserver.observe(host);

    sceneRef.current = { renderer, scene, camera, controls, stickerMeshes, raycaster, pointer, animateMove };

    return () => {
      cancelAnimationFrame(frame);
      clearTurnAnimation();
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      controls.dispose();
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          if (Array.isArray(object.material)) object.material.forEach((m) => m.dispose());
          else object.material.dispose();
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    const sceneData = sceneRef.current;
    if (!sceneData) return;
    for (const mesh of sceneData.stickerMeshes) {
      const { face, index } = mesh.userData as StickerHit;
      const material = mesh.material as THREE.MeshStandardMaterial;
      material.color.set(cube[face][index]);
    }
  }, [cube]);

  useEffect(() => {
    if (animationKey > 0 && animationMove) sceneRef.current?.animateMove(animationMove);
  }, [animationKey, animationMove]);

  return <div className={className} ref={mountRef} />;
}

function FaceMiniPreview({ face, cube }: { face: Face; cube: CubeState }) {
  return (
    <div className="mini-face" aria-label={`${FACE_NAMES[face]} face`}>
      {cube[face].map((color, i) => <span key={i} style={{ background: color }} />)}
    </div>
  );
}

export default function App() {
  const [cube, setCube] = useState<CubeState>(() => {
    try {
      const saved = localStorage.getItem("cubex-phase1-cube");
      if (saved) {
        const parsed = JSON.parse(saved) as CubeState;
        if (FACE_ORDER.every((face) => Array.isArray(parsed[face]) && parsed[face].length === 9)) {
          return parsed;
        }
      }
    } catch { /* Ignore invalid local data and start solved. */ }
    return solvedCube();
  });
  const [selectedColor, setSelectedColor] = useState(FACE_COLORS.F);
  const [history, setHistory] = useState<CubeState[]>([]);
  const [future, setFuture] = useState<CubeState[]>([]);
  const [activeTab, setActiveTab] = useState<"build" | "scan">("build");
  const [toast, setToast] = useState("Drag to rotate · Tap a sticker to edit");
  const [showHelp, setShowHelp] = useState(false);
  const [solving, setSolving] = useState(false);
  const [solution, setSolution] = useState<string[] | null>(null);
  const [solutionStart, setSolutionStart] = useState<CubeState | null>(null);
  const [solutionStep, setSolutionStep] = useState(0);
  const [animationKey, setAnimationKey] = useState(0);
  const [solveError, setSolveError] = useState("");

  useEffect(() => {
    if (solution && solutionStep < solution.length) setAnimationKey((key) => key + 1);
  }, [solution, solutionStep]);

  useEffect(() => {
    localStorage.setItem("cubex-phase1-cube", JSON.stringify(cube));
  }, [cube]);

  const solutionPreviewCube = useMemo(() => {
    if (!solution || !solutionStart) return null;
    return cubeStateAfterMoves(solutionStart, solution.slice(0, solutionStep));
  }, [solution, solutionStart, solutionStep]);

  const changedCount = useMemo(() => {
    const solved = solvedCube();
    return FACE_ORDER.reduce((sum, face) =>
      sum + cube[face].filter((color, index) => color !== solved[face][index]).length, 0);
  }, [cube]);

  const applyCube = useCallback((next: CubeState) => {
    setHistory((items) => [...items.slice(-49), cloneCube(cube)]);
    setFuture([]);
    setCube(next);
    setSolution(null);
    setSolutionStart(null);
    setSolutionStep(0);
    setSolveError("");
  }, [cube]);

  const handleStickerClick = useCallback(({ face, index }: StickerHit) => {
    if (index === 4) return;
    if (cube[face][index] === selectedColor) return;
    const next = cloneCube(cube);
    next[face][index] = selectedColor;
    applyCube(next);
  }, [cube, selectedColor, applyCube]);

  const undo = () => {
    if (!history.length) return;
    const previous = history[history.length - 1];
    setFuture((items) => [cloneCube(cube), ...items].slice(0, 50));
    setCube(previous);
    setSolution(null);
    setSolutionStart(null);
    setSolutionStep(0);
    setHistory((items) => items.slice(0, -1));
  };

  const redo = () => {
    if (!future.length) return;
    const next = future[0];
    setHistory((items) => [...items, cloneCube(cube)].slice(-50));
    setCube(next);
    setSolution(null);
    setSolutionStart(null);
    setSolutionStep(0);
    setFuture((items) => items.slice(1));
  };

  const runSolver = async () => {
    if (solving) return;
    setSolving(true);
    setSolution(null);
    setSolveError("");
    setToast("Checking cube and preparing the solver…");
    try {
      const result = await solveCube(cube);
      if (result.ok) {
        setSolutionStart(cloneCube(cube));
        setSolution(result.moves);
        setSolutionStep(0);
        setToast(result.moves.length ? `Solution found · ${result.moves.length} moves` : "Your cube is already solved");
      } else {
        setSolveError(result.error);
        setToast("Cube needs checking");
      }
    } catch {
      setSolveError("The solver ran into an unexpected problem. Please try again.");
      setToast("Solver error");
    } finally {
      setSolving(false);
    }
  };

  const reset = () => {
    if (changedCount === 0) {
      setToast("Cube is already in its solved state");
      return;
    }
    applyCube(solvedCube());
    setToast("Cube reset to solved");
  };

  const loadTestScramble = () => {
    const next = createTestScramble();
    applyCube(next);
    setSolution(null);
    setSolutionStep(0);
    setSolveError("");
    setToast("Legal test scramble loaded — solve it to test the move sequence");
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="./" aria-label="CUBEX home">
          <span className="brand-mark"><span /><span /><span /><span /></span>
          <span>CUBEX</span>
          <span className="brand-tag">3D CUBE STUDIO</span>
        </a>
        <div className="top-actions">
          <span className="phase-pill"><i /> SOLVER BETA</span>
          <button className="icon-button" onClick={() => setShowHelp((v) => !v)} aria-label="Help">?</button>
        </div>
      </header>

      <section className="intro">
        <div>
          <div className="eyebrow">YOUR CUBE, YOUR CONTROL</div>
          <h1>Build your <span>cube.</span></h1>
          <p>Build your cube, check its state, and get a move-by-move solution.</p>
        </div>
        <div className="mode-switch" role="tablist" aria-label="Cube input mode">
          <button className={activeTab === "build" ? "mode active" : "mode"} onClick={() => setActiveTab("build")} role="tab" aria-selected={activeTab === "build"}>
            <span className="mode-icon">◈</span> Manual builder
          </button>
          <button className={activeTab === "scan" ? "mode active" : "mode"} onClick={() => setActiveTab("scan")} role="tab" aria-selected={activeTab === "scan"}>
            <span className="mode-icon">⌗</span> Photo scan
          </button>
        </div>
      </section>

      {showHelp && (
        <aside className="help-panel">
          <strong>How to use the 3D builder</strong>
          <p>First orient your real cube to match the fixed CUBEX centres: white top, red right, green front, yellow bottom, orange left, blue back. Then choose a sticker colour and tap any non-centre sticker. Drag the 3D cube to rotate it; scroll or pinch to zoom. The six centres cannot be changed.</p>
        </aside>
      )}

      {activeTab === "scan" ? (
        <PhotoScanner
          onApply={(scanned) => { applyCube(scanned); setActiveTab("build"); setToast("Six face photos imported. Check the colours before solving."); }}
          onCancel={() => setActiveTab("build")}
          renderCube={(scanCube, onStickerClick, scanSelectedColor) => (
            <CubeViewport cube={scanCube} onStickerClick={onStickerClick} selectedColor={scanSelectedColor} animationMove={null} animationKey={0} className="cube-viewport scanner-cube-viewport" />
          )}
        />
      ) : <section className="workspace">
        <div className="viewer-panel">
          <div className="panel-heading">
            <div><span className="section-kicker">LIVE 3D VIEW</span><h2>Cube editor</h2></div>
            <span className="live-indicator"><i /> INTERACTIVE</span>
          </div>
          <CubeViewport
            cube={cube}
            onStickerClick={handleStickerClick}
            selectedColor={selectedColor}
            animationMove={null}
            animationKey={0}
          />
          <div className="viewer-footer">
            <span><span className="mouse-icon">↔</span> DRAG TO ROTATE</span>
            <span><span className="mouse-icon">⌕</span> SCROLL TO ZOOM</span>
            <span><span className="mouse-icon">●</span> TAP TO PAINT</span>
          </div>
        </div>

        <aside className="editor-panel">
          <div className="panel-heading compact">
            <div><span className="section-kicker">STICKER PALETTE</span><h2>Choose a colour</h2></div>
          </div>
          <div className="palette-grid">
            {PALETTE.map((color) => (
              <button
                key={color.id}
                className={`swatch ${selectedColor === color.hex ? "selected" : ""}`}
                onClick={() => setSelectedColor(color.hex)}
                aria-label={`Select ${color.name}`}
                aria-pressed={selectedColor === color.hex}
              >
                <span className="swatch-color" style={{ background: color.hex }} />
                <span className="swatch-name">{color.name}</span>
                {selectedColor === color.hex && <span className="swatch-check">✓</span>}
              </button>
            ))}
          </div>

          <div className="selected-colour">
            <span className="selected-dot" style={{ background: selectedColor }} />
            <div><small>ACTIVE COLOUR</small><strong>{PALETTE.find((p) => p.hex === selectedColor)?.name}</strong></div>
            <span className="hex-code">{selectedColor.toUpperCase()}</span>
          </div>

          <div className="divider" />
          <div className="panel-heading compact">
            <div><span className="section-kicker">CUBE STATE</span><h2>Face overview</h2></div>
            <span className="face-count">6 FACES</span>
          </div>
          <div className="face-overview">
            {FACE_ORDER.map((face) => (
              <div className="face-row" key={face}>
                <span className="face-label">{face}</span>
                <FaceMiniPreview face={face} cube={cube} />
                <span className="face-name">{FACE_NAMES[face]}</span>
                <span className="center-lock" title="Centre sticker is fixed">⌑</span>
              </div>
            ))}
          </div>

          <div className="divider" />
          <div className="edit-actions">
            <button className="secondary-button" onClick={undo} disabled={!history.length}>↶ Undo</button>
            <button className="secondary-button" onClick={redo} disabled={!future.length}>↷ Redo</button>
            <button className="secondary-button reset-button" onClick={reset}>Reset</button>
          </div>
          <button className="primary-button" onClick={runSolver} disabled={solving}>
            <span>{solving ? "Preparing solver…" : "Solve this cube"}</span><span>→</span>
          </button>
          {solveError && <div className="solve-message solve-error" role="alert">{solveError}</div>}
          {solution && <div className="solution-panel" aria-live="polite">
            <div className="solution-heading">
              <strong>{solution.length ? `Your step-by-step solution · ${solution.length} turns` : "Already solved"}</strong>
              <span>PLAIN ENGLISH</span>
            </div>
            {solution.length > 0 && <div className="orientation-note">
              <strong>Use this reference position between every move:</strong> WHITE centre on top, GREEN centre facing you, RED centre on your right. To turn a face that is underneath or at the back, rotate the whole real cube until that face is directly facing you, make the turn while looking straight at it, then restore this reference position.
            </div>}
            {solution.length > 0 && solutionPreviewCube && <div className="solution-inline-viewer">
              <div className="solution-viewer-heading">
                <strong>Live 3D move preview</strong>
                <span>DRAG TO ROTATE · PINCH TO ZOOM</span>
              </div>
              <CubeViewport
                cube={solutionPreviewCube}
                onStickerClick={handleStickerClick}
                selectedColor={selectedColor}
                animationMove={solutionStep < solution.length ? solution[solutionStep] : null}
                animationKey={animationKey}
                editable={false}
                className="cube-viewport solution-cube-viewport"
              />
              <p className="solution-preview-help">This is a separate, read-only preview. It shows the state after your completed steps and animates the next move. Dragging only changes the camera view, not the move.</p>
            </div>}
            {solution.length > 0 ? <>
              <div className="step-actions step-actions-top">
                <button className="primary-button step-next" onClick={() => setSolutionStep((step) => Math.min(step + 1, solution.length))} disabled={solutionStep >= solution.length}>
                  {solutionStep === solution.length - 1 ? "Finish solution →" : "Next step →"}
                </button>
                <button className="secondary-button" onClick={() => setAnimationKey((key) => key + 1)} disabled={solutionStep >= solution.length}>↻ Replay 3D turn</button>
              </div>
              {solutionStep < solution.length ? <div className="current-move">
                <span className="step-counter">STEP {solutionStep + 1} OF {solution.length}</span>
                <strong>{explainMove(solution[solutionStep])}</strong>
                <p>The animation previews this exact move. On your real cube, follow the instruction above; restore WHITE top, GREEN front and RED right after each turn.</p>
              </div> : <div className="all-done"><strong>🎉 That's every turn!</strong><p>Your cube should now be solved.</p></div>}
              <div className="step-actions step-actions-bottom">
                <button className="secondary-button" onClick={() => setSolutionStep((step) => Math.max(step - 1, 0))} disabled={solutionStep === 0}>← Back step</button>
                <button className="secondary-button" onClick={() => setSolutionStep(0)} disabled={solutionStep === 0}>Restart from beginning</button>
              </div>
              <details className="all-moves"><summary>Show all turns ({solution.length})</summary>
                <ol>{solution.map((move, index) => <li key={`${move}-${index}`}>{explainMove(move)}</li>)}</ol>
              </details>
            </> : <p>Your cube is already solved. No turns needed!</p>}
            <p className="beginner-help"><strong>How to read turns:</strong> Clockwise and anticlockwise are always judged while looking straight at the face being turned from outside the cube — not from your normal front viewpoint. You may rotate the whole cube to see a bottom or back face, but restore WHITE top, GREEN front and RED right before the next step. A half-turn is 180°. CUBEX uses a fast two-phase solver: it finds a short solution, but cannot guarantee the mathematical fewest possible turns.</p>
          </div>}
          <button className="text-button" onClick={loadTestScramble}>Load legal test scramble</button>
        </aside>
      </section>}


      <section className="status-strip">
        <div><span className="status-icon">◉</span><span><strong>{changedCount}</strong> stickers changed</span></div>
        <div><span className="status-icon">▦</span><span><strong>54</strong> total stickers</span></div>
        <div><span className="status-icon">⌑</span><span><strong>6</strong> fixed centres</span></div>
        <div className="save-status"><span className="save-dot" /> Saved locally</div>
      </section>

      <footer className="footer">
        <span>CUBEX <span className="footer-muted">· 3D CUBE STUDIO</span></span>
        <span>PHOTO SCAN + MANUAL BUILDER</span>
      </footer>

      <div className="toast" role="status">{toast}</div>
    </main>
  );
}