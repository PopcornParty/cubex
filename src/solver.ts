import Cube from "cubejs";

export type CubeFaces = {
  U: string[];
  R: string[];
  F: string[];
  D: string[];
  L: string[];
  B: string[];
};

export type SolveResult =
  | { ok: true; moves: string[]; facelets: string }
  | { ok: false; error: string };

const FACE_ORDER = ["U", "R", "F", "D", "L", "B"] as const;
const FACE_COLOURS: Record<(typeof FACE_ORDER)[number], string> = {
  U: "#f4f5f7", R: "#d94b43", F: "#36a66b",
  D: "#f2d34f", L: "#f08b32", B: "#397bd7",
};

export function createTestScramble(): CubeFaces {
  const testCube = new Cube();
  testCube.move("R U R' U' F2 D L2");
  const facelets = testCube.asString();
  return Object.fromEntries(FACE_ORDER.map((face, index) => [
    face,
    facelets.slice(index * 9, index * 9 + 9).split("").map(
      (letter) => FACE_COLOURS[letter as keyof typeof FACE_COLOURS]
    ),
  ])) as CubeFaces;
}

let solverReady: Promise<void> | null = null;

function initialiseSolver(): Promise<void> {
  if (!solverReady) {
    solverReady = new Promise<void>((resolve, reject) => {
      window.setTimeout(() => {
        try {
          Cube.initSolver();
          resolve();
        } catch (error) {
          solverReady = null;
          reject(error);
        }
      }, 30);
    });
  }
  return solverReady;
}

export async function solveCube(faces: CubeFaces): Promise<SolveResult> {
  for (const face of FACE_ORDER) {
    if (!Array.isArray(faces[face]) || faces[face].length !== 9) {
      return { ok: false, error: "Every face must contain exactly nine stickers." };
    }
  }

  const centres = new Map<string, string>();
  for (const face of FACE_ORDER) {
    const colour = faces[face][4];
    if (!colour || centres.has(colour)) {
      return { ok: false, error: "Each of the six centre stickers must have a different colour." };
    }
    centres.set(colour, face);
  }

  const counts = new Map<string, number>();
  for (const face of FACE_ORDER) {
    for (const colour of faces[face]) {
      if (!centres.has(colour)) {
        return { ok: false, error: "A sticker colour does not match any face centre." };
      }
      counts.set(colour, (counts.get(colour) ?? 0) + 1);
    }
  }

  for (const count of counts.values()) {
    if (count !== 9) {
      return { ok: false, error: "An impossible colour count was found. Each colour must appear exactly nine times." };
    }
  }

  const facelets = FACE_ORDER.map((face) =>
    faces[face].map((colour) => centres.get(colour)).join("")
  ).join("");

  try {
    await initialiseSolver();
    const cube = Cube.fromString(facelets);
    const solution = cube.solve();
    const moves = solution.trim() ? solution.trim().split(/\s+/) : [];
    return { ok: true, moves, facelets };
  } catch {
    return {
      ok: false,
      error: "This sticker arrangement is not a legal Rubik’s Cube state. Check the colours and make sure the stickers match a real cube.",
    };
  }
}
