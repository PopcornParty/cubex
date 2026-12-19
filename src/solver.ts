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

export function cubeStateAfterMoves(faces: CubeFaces, moves: string[]): CubeFaces {
  const centreFaceByColour = new Map<string, string>();
  for (const face of FACE_ORDER) centreFaceByColour.set(faces[face][4], face);
  const facelets = FACE_ORDER.map((face) => faces[face].map((colour) => {
    const mapped = centreFaceByColour.get(colour);
    if (!mapped) throw new Error("Sticker colour does not match a centre.");
    return mapped;
  }).join("")).join("");
  const cube = Cube.fromString(facelets);
  if (moves.length) cube.move(moves.join(" "));
  const result = cube.asString();
  const centreColours = Object.fromEntries(FACE_ORDER.map((face) => [face, faces[face][4]])) as Record<(typeof FACE_ORDER)[number], string>;
  return Object.fromEntries(FACE_ORDER.map((face, index) => [
    face,
    result.slice(index * 9, index * 9 + 9).split("").map((letter) => centreColours[letter as keyof typeof centreColours]),
  ])) as CubeFaces;
}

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

function simplifyMoves(input: string[]): string[] {
  const output: string[] = [];
  const turns = (value: string) => value.endsWith("2") ? 2 : value.endsWith("'") ? 3 : 1;
  for (const move of input) {
    const previous = output[output.length - 1];
    if (!previous || previous[0] !== move[0]) {
      output.push(move);
      continue;
    }
    const total = (turns(previous) + turns(move)) % 4;
    output.pop();
    if (total === 1) output.push(move[0]);
    else if (total === 2) output.push(move[0] + "2");
    else if (total === 3) output.push(move[0] + "'");
  }
  return output;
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
    // cubejs can normalize some impossible facelet arrangements while parsing.
    // Reject them before solving by requiring an exact facelet round-trip.
    const parsed = Cube.fromString(facelets);
    if (parsed.asString() !== facelets) {
      return {
        ok: false,
        error: "This colour layout cannot exist on a real 3×3 cube. Check the corner and edge sticker positions.",
      };
    }
    const cube = parsed;
    const solution = cube.solve();
    const rawMoves = solution.trim() ? solution.trim().split(/\s+/) : [];
    const moves = simplifyMoves(rawMoves);

    // Verify the exact sequence before presenting it as a solution.
    const verification = Cube.fromString(facelets);
    if (moves.length) verification.move(moves.join(" "));
    if (verification.asString() !== new Cube().asString()) {
      throw new Error("Solver returned a sequence that did not solve the input.");
    }

    // Independently validate the same sequence through the exact colour/face
    // conversion used by the 3D editor and solution preview.
    const visualResult = cubeStateAfterMoves(faces, moves);
    for (const face of FACE_ORDER) {
      const expectedCentre = faces[face][4];
      if (visualResult[face].some((colour) => colour !== expectedCentre)) {
        throw new Error("The move sequence does not solve the displayed cube orientation.");
      }
    }
    return { ok: true, moves, facelets };
  } catch {
    return {
      ok: false,
      error: "This sticker arrangement is not a legal Rubik’s Cube state. Check the colours and make sure the stickers match a real cube.",
    };
  }
}
