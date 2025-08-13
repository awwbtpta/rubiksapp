import React, { useMemo, useState, useEffect, useRef, type JSX } from "react";
import { Button } from "../src/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../src/components/ui/card";
import { Input } from "../src/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../src/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../src/components/ui/tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../src/components/ui/select";
import {
  Copy,
  RotateCw,
  HelpCircle,
  Play,
  Wand2,
  Eraser,
  Github,
  Shuffle,
  Layers,
  Hand,
} from "lucide-react";
// Solver library (two-phase / Kociemba). Ensure this dependency exists in your environment.
// npm i cubejs
import Cube from "cubejs"; // @ts-ignore

/**
 * Rubik's Cube Solver — Single-file React component
 *
 * Features
 * - Click-to-paint 2D net input (54 stickers)
 * - Color picker with classic scheme (W R G Y O B)
 * - Validate state (each color appears exactly 9 times)
 * - Solve via cubejs (Kociemba two-phase)
 * - Step viewer + playable animation
 * - Scramble generator & reset
 * - Import/Export state strings
 *
 * Notes on color scheme (fixed):
 *  U (Up) = White, R = Red, F = Green, D = Yellow, L = Orange, B = Blue
 * The 54-char state passed to cubejs must use letters URFDLB to denote the face *identity* for each sticker.
 * This component maps color chips -> these faces using the fixed scheme above.
 */
const cubejs = new Cube();
const FACE_ORDER = ["U", "R", "F", "D", "L", "B"] as const;
const COLOR_BY_FACE: Record<string, string> = {
  U: "#ffffff", // white
  R: "#d32f2f", // red
  F: "#2e7d32", // green
  D: "#ffeb3b", // yellow
  L: "#f57c00", // orange
  B: "#1565c0", // blue
};

const FACE_NAME: Record<string, string> = {
  U: "Up (White)",
  R: "Right (Red)",
  F: "Front (Green)",
  D: "Down (Yellow)",
  L: "Left (Orange)",
  B: "Back (Blue)",
};

// Net layout: each face as 3x3. We'll render in a classic unfolded net.
// Arrangement:
//        U
//   L F R B
//        D
// Each face indexes 0..8 inside its section.

const NET_POSITIONS: Array<{
  face: (typeof FACE_ORDER)[number];
  index: number;
  grid: [number, number];
}> = (() => {
  const positions: Array<{
    face: (typeof FACE_ORDER)[number];
    index: number;
    grid: [number, number];
  }> = [];
  const addFace = (
    face: (typeof FACE_ORDER)[number],
    x0: number,
    y0: number
  ) => {
    for (let i = 0; i < 9; i++) {
      const row = Math.floor(i / 3);
      const col = i % 3;
      positions.push({ face, index: i, grid: [x0 + col, y0 + row] });
    }
  };
  // U at (3..5, 0..2)
  addFace("U", 3, 0);
  // L at (0..2, 3..5)
  addFace("L", 0, 3);
  // F at (3..5, 3..5)
  addFace("F", 3, 3);
  // R at (6..8, 3..5)
  addFace("R", 6, 3);
  // B at (9..11, 3..5)
  addFace("B", 9, 3);
  // D at (3..5, 6..8)
  addFace("D", 3, 6);
  return positions;
})();

const GRID_W = 12; // columns
const GRID_H = 9; // rows

// Utility to create an empty/solved color layout: each face filled with its center color
const makeSolvedPaint = () => {
  const paint: Record<string, string[]> = {};
  for (const f of FACE_ORDER) {
    paint[f] = Array(9).fill(COLOR_BY_FACE[f]);
  }
  return paint;
};

// Convert paint -> cube state string in URFDLB letters for cubejs
const paintToState = (paint: Record<string, string[]>) => {
  const faceFromColor = (hex: string): string => {
    const entry = Object.entries(COLOR_BY_FACE).find(([, c]) =>
      sameColor(c, hex)
    );
    return entry ? entry[0] : "";
  };
  let state = "";
  for (const f of FACE_ORDER) {
    for (let i = 0; i < 9; i++) {
      const hex = paint[f][i];
      const letter = faceFromColor(hex);
      state += letter || "?";
    }
  }
  return state; // length 54
};

const sameColor = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const colorChips = [
  { face: "U", label: "White", hex: COLOR_BY_FACE.U },
  { face: "R", label: "Red", hex: COLOR_BY_FACE.R },
  { face: "F", label: "Green", hex: COLOR_BY_FACE.F },
  { face: "D", label: "Yellow", hex: COLOR_BY_FACE.D },
  { face: "L", label: "Orange", hex: COLOR_BY_FACE.L },
  { face: "B", label: "Blue", hex: COLOR_BY_FACE.B },
];

// Basic validity: each face letter appears exactly 9 times in state
const validateStateLetters = (state: string) => {
  if (state.length !== 54)
    return { ok: false, reason: "State must be 54 stickers." };
  const counts: Record<string, number> = { U: 0, R: 0, F: 0, D: 0, L: 0, B: 0 };
  for (const ch of state) {
    if (!counts.hasOwnProperty(ch))
      return {
        ok: false,
        reason: `Invalid sticker '${ch}'. Use only U R F D L B.`,
      };
    counts[ch]!++;
  }
  const bad = Object.entries(counts).filter(([, n]) => n !== 9);
  if (bad.length)
    return {
      ok: false,
      reason: `Each face must have 9 stickers. Off counts: ${bad
        .map(([k, n]) => `${k}:${n}`)
        .join(", ")}`,
    };
  return { ok: true } as const;
};

// Animation helper: apply quarter-turns to our paint model for preview playback (not a full cube engine, but enough to rotate face colors visually).
// We implement U, R, F, D, L, B turns and their variants ' , 2 .
// The mapping below was crafted for our net ordering (FACE_ORDER blocks each 0..8 in reading order).

type Turn =
  | "U"
  | "R"
  | "F"
  | "D"
  | "L"
  | "B"
  | "U'"
  | "R'"
  | "F'"
  | "D'"
  | "L'"
  | "B'"
  | "U2"
  | "R2"
  | "F2"
  | "D2"
  | "L2"
  | "B2";

// Rotate a 3x3 face array 90° CW k times
const rotateFace = (arr: string[], k = 1) => {
  const r = [...arr];
  const rotCW = (a: string[]) => [
    a[6],
    a[3],
    a[0],
    a[7],
    a[4],
    a[1],
    a[8],
    a[5],
    a[2],
  ];
  for (let i = 0; i < k; i++) {
    const n = rotCW(r);
    for (let j = 0; j < 9; j++) r[j] = n[j];
  }
  return r;
};

const clonePaint = (p: Record<string, string[]>) => {
  const out: Record<string, string[]> = {} as any;
  for (const f of FACE_ORDER) out[f] = [...p[f]];
  return out;
};

// Edge cycles per turn for our net; these were derived to match standard Singmaster orientation for a 2D net playback
const applyTurn = (
  p0: Record<string, string[]>,
  turn: Turn
): Record<string, string[]> => {
  const p = clonePaint(p0);
  const t = turn.replace("2", "");
  const twice = turn.endsWith("2");
  const prime = turn.endsWith("'");
  const times = twice ? 2 : 1;

  const spin = (face: string, kCW: number) => {
    const k = ((kCW % 4) + 4) % 4;
    p[face] = rotateFace(p[face], k);
  };

  const doU = () => {
    // U face rotates; belt: L row0, F row0, R row0, B row0
    for (let rep = 0; rep < times; rep++) {
      spin("U", prime ? 3 : 1);
      const L0 = p.L.slice(0, 3);
      const F0 = p.F.slice(0, 3);
      const R0 = p.R.slice(0, 3);
      const B0 = p.B.slice(0, 3);
      if (!prime) {
        p.F.splice(0, 3, ...L0);
        p.R.splice(0, 3, ...F0);
        p.B.splice(0, 3, ...R0);
        p.L.splice(0, 3, ...B0);
      } else {
        p.F.splice(0, 3, ...R0);
        p.R.splice(0, 3, ...B0);
        p.B.splice(0, 3, ...L0);
        p.L.splice(0, 3, ...F0);
      }
    }
  };

  const doD = () => {
    for (let rep = 0; rep < times; rep++) {
      spin("D", prime ? 3 : 1);
      const L2 = p.L.slice(6, 9);
      const F2 = p.F.slice(6, 9);
      const R2 = p.R.slice(6, 9);
      const B2 = p.B.slice(6, 9);
      if (!prime) {
        p.F.splice(6, 3, ...R2);
        p.R.splice(6, 3, ...B2);
        p.B.splice(6, 3, ...L2);
        p.L.splice(6, 3, ...F2);
      } else {
        p.F.splice(6, 3, ...L2);
        p.R.splice(6, 3, ...F2);
        p.B.splice(6, 3, ...R2);
        p.L.splice(6, 3, ...B2);
      }
    }
  };

  const doR = () => {
    for (let rep = 0; rep < times; rep++) {
      spin("R", prime ? 3 : 1);
      const Uc = [p.U[2], p.U[5], p.U[8]];
      const Fc = [p.F[2], p.F[5], p.F[8]];
      const Dc = [p.D[2], p.D[5], p.D[8]];
      const Bc = [p.B[6], p.B[3], p.B[0]]; // reversed column from back
      if (!prime) {
        [p.F[2], p.F[5], p.F[8]] = Uc;
        [p.D[2], p.D[5], p.D[8]] = Fc;
        [p.B[6], p.B[3], p.B[0]] = Dc;
        [p.U[2], p.U[5], p.U[8]] = Bc;
      } else {
        [p.F[2], p.F[5], p.F[8]] = Dc;
        [p.D[2], p.D[5], p.D[8]] = Bc;
        [p.B[6], p.B[3], p.B[0]] = Uc;
        [p.U[2], p.U[5], p.U[8]] = Fc;
      }
    }
  };

  const doL = () => {
    for (let rep = 0; rep < times; rep++) {
      spin("L", prime ? 3 : 1);
      const Uc = [p.U[0], p.U[3], p.U[6]];
      const Fc = [p.F[0], p.F[3], p.F[6]];
      const Dc = [p.D[0], p.D[3], p.D[6]];
      const Bc = [p.B[8], p.B[5], p.B[2]];
      if (!prime) {
        [p.F[0], p.F[3], p.F[6]] = Dc;
        [p.D[0], p.D[3], p.D[6]] = Bc;
        [p.B[8], p.B[5], p.B[2]] = Uc;
        [p.U[0], p.U[3], p.U[6]] = Fc;
      } else {
        [p.F[0], p.F[3], p.F[6]] = Uc;
        [p.D[0], p.D[3], p.D[6]] = Fc;
        [p.B[8], p.B[5], p.B[2]] = Dc;
        [p.U[0], p.U[3], p.U[6]] = Bc;
      }
    }
  };

  const doF = () => {
    for (let rep = 0; rep < times; rep++) {
      spin("F", prime ? 3 : 1);
      const U2 = [p.U[6], p.U[7], p.U[8]];
      const Rc = [p.R[0], p.R[3], p.R[6]];
      const D0 = [p.D[2], p.D[1], p.D[0]];
      const Lc = [p.L[8], p.L[5], p.L[2]];
      if (!prime) {
        [p.R[0], p.R[3], p.R[6]] = U2;
        [p.D[0], p.D[1], p.D[2]] = Rc.reverse();
        [p.L[2], p.L[5], p.L[8]] = [p.D[2], p.D[1], p.D[0]];
        [p.U[6], p.U[7], p.U[8]] = Lc;
      } else {
        [p.L[2], p.L[5], p.L[8]] = U2;
        [p.D[0], p.D[1], p.D[2]] = Lc.reverse();
        [p.R[0], p.R[3], p.R[6]] = [p.D[2], p.D[1], p.D[0]];
        [p.U[6], p.U[7], p.U[8]] = Rc;
      }
    }
  };

  const doB = () => {
    for (let rep = 0; rep < times; rep++) {
      spin("B", prime ? 3 : 1);
      const U0 = [p.U[0], p.U[1], p.U[2]];
      const Rc = [p.R[2], p.R[5], p.R[8]];
      const D2 = [p.D[6], p.D[7], p.D[8]];
      const Lc = [p.L[6], p.L[3], p.L[0]];
      if (!prime) {
        [p.L[0], p.L[3], p.L[6]] = U0;
        [p.D[6], p.D[7], p.D[8]] = [p.L[6], p.L[3], p.L[0]];
        [p.R[2], p.R[5], p.R[8]] = D2;
        [p.U[0], p.U[1], p.U[2]] = Rc;
      } else {
        [p.R[2], p.R[5], p.R[8]] = U0;
        [p.D[6], p.D[7], p.D[8]] = Rc;
        [p.L[0], p.L[3], p.L[6]] = D2;
        [p.U[0], p.U[1], p.U[2]] = Lc;
      }
    }
  };

  switch (t as Turn) {
    case "U":
    case "U'":
    case "U2":
      doU();
      break;
    case "D":
    case "D'":
    case "D2":
      doD();
      break;
    case "R":
    case "R'":
    case "R2":
      doR();
      break;
    case "L":
    case "L'":
    case "L2":
      doL();
      break;
    case "F":
    case "F'":
    case "F2":
      doF();
      break;
    case "B":
    case "B'":
    case "B2":
      doB();
      break;
  }
  return p;
};

const Sticker: React.FC<{
  color: string;
  onClick: () => void;
  size?: number;
  isCenter?: boolean;
}> = ({ color, onClick, size = 34, isCenter }) => (
  <button
    className={`rounded-md shadow-sm border transition active:scale-[.98] ${
      isCenter ? "ring-2 ring-offset-2 ring-slate-400" : ""
    }`}
    style={{
      width: size,
      height: size,
      background: color,
      borderColor: "#0f172a20",
    }}
    onClick={onClick}
    aria-label="sticker"
  />
);

const Chip: React.FC<{
  hex: string;
  label: string;
  selected: boolean;
  onClick: () => void;
}> = ({ hex, label, selected, onClick }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <button
        className={`flex items-center gap-2 px-3 py-2 rounded-2xl border shadow-sm transition ${
          selected ? "ring-2 ring-offset-2" : ""
        }`}
        style={{ borderColor: "#0f172a20" }}
        onClick={onClick}
      >
        <span
          className="inline-block w-5 h-5 rounded"
          style={{ background: hex }}
        />
        <span className="text-sm">{label}</span>
      </button>
    </TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
);

const GridNet: React.FC<{
  paint: Record<string, string[]>;
  setPaint: (p: Record<string, string[]>) => void;
  currentColor: string;
  interactive?: boolean;
}> = ({ paint, setPaint, currentColor, interactive = true }) => {
  const handleClick = (face: string, idx: number, isCenter: boolean) => {
    if (!interactive) return;
    // Don't allow painting centers (they define color scheme)
    if (isCenter) return;
    const next = clonePaint(paint);
    next[face][idx] = currentColor;
    setPaint(next);
  };

  // Render grid cells
  const cells: JSX.Element[] = [];
  for (let y = 0; y < GRID_H; y++) {
    for (let x = 0; x < GRID_W; x++) {
      const pos = NET_POSITIONS.find((p) => p.grid[0] === x && p.grid[1] === y);
      if (!pos) {
        cells.push(<div key={`g-${x}-${y}`} className="w-9 h-9" />);
      } else {
        const { face, index } = pos;
        const isCenter = index === 4;
        const color = paint[face][index];
        cells.push(
          <div key={`g-${x}-${y}`} className="p-[3px]">
            <Sticker
              color={color}
              onClick={() => handleClick(face, index, isCenter)}
              isCenter={isCenter}
            />
          </div>
        );
      }
    }
  }

  return (
    <div
      className="grid"
      style={{
        gridTemplateColumns: `repeat(${GRID_W}, 2.25rem)`,
        gridTemplateRows: `repeat(${GRID_H}, 2.25rem)`,
      }}
    >
      {cells}
    </div>
  );
};

const StepBadge: React.FC<{ mv: string; active?: boolean }> = ({
  mv,
  active,
}) => (
  <div
    className={`px-2 py-1 rounded-md border text-xs font-mono ${
      active ? "bg-slate-900 text-white" : "bg-white"
    }`}
    style={{ borderColor: "#0f172a20" }}
  >
    {mv}
  </div>
);

const ControlsLegend = () => (
  <div className="text-xs text-slate-500 space-y-1">
    <div className="flex items-center gap-2">
      <Layers className="w-3 h-3" /> Stickers with a ring are centers (fixed).
    </div>
    <div className="flex items-center gap-2">
      <Hand className="w-3 h-3" /> Click squares to paint; choose a color first.
    </div>
  </div>
);

const howToText = `\n1) Select a color and click stickers to match your cube.\n2) Keep the center colors as-is (they define the scheme).\n3) Each color must appear exactly 9 times.\n4) Press Solve — you'll get a move sequence (Singmaster: U D L R F B with ', 2).\n5) Use Play to animate the preview.\n`;

export default function RubiksCubeSolverApp() {
  const [paint, setPaint] = useState<Record<string, string[]>>(makeSolvedPaint);
  const [selectedColor, setSelectedColor] = useState<string>(COLOR_BY_FACE.F); // start with green
  const [solution, setSolution] = useState<string[]>([]);
  const [playing, setPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState(600);
  const [activeIdx, setActiveIdx] = useState<number>(-1);
  const timerRef = useRef<any>(null);
  const [importString, setImportString] = useState("");
  const stateString = useMemo(() => paintToState(paint), [paint]);

  useEffect(() => () => clearInterval(timerRef.current), []);

  const onSolve = () => {
    const v = validateStateLetters(stateString);
    if (!v.ok) {
      alert(v.reason);
      return;
    }
    try {
      const seq = cubejs.solve(stateString); // returns space-separated moves
      const steps = seq.trim().split(/\s+/).filter(Boolean);
      setSolution(steps);
      setActiveIdx(-1);
      setPlaying(false);
    } catch (err: any) {
      console.error(err);
      alert("Solver failed: " + (err?.message || String(err)));
    }
  };

  const onScramble = () => {
    const seq = cubejs.scramble();
    // Apply to paint model for preview state
    let p = makeSolvedPaint();
    for (const mv of seq.trim().split(/\s+/)) p = applyTurn(p, mv as Turn);
    setPaint(p);
    setSolution([]);
    setActiveIdx(-1);
    setPlaying(false);
  };

  const onReset = () => {
    setPaint(makeSolvedPaint());
    setSolution([]);
    setActiveIdx(-1);
    setPlaying(false);
  };

  const copySolution = async () => {
    const text = solution.join(" ");
    try {
      await navigator.clipboard.writeText(text);
    } catch {}
  };

  const stepOnce = (dir: 1 | -1) => {
    if (solution.length === 0) return;
    let nextIdx = activeIdx + dir;
    if (nextIdx < 0) nextIdx = 0;
    if (nextIdx >= solution.length) nextIdx = solution.length - 1;
    if (nextIdx === activeIdx) return;

    const mv = solution[nextIdx] as Turn;
    setPaint((p) => applyTurn(p, mv));
    setActiveIdx(nextIdx);
  };

  const playToggle = () => {
    if (playing) {
      clearInterval(timerRef.current);
      setPlaying(false);
      return;
    }
    if (solution.length === 0) return;
    setPlaying(true);
    let idx = activeIdx;
    timerRef.current = setInterval(() => {
      idx += 1;
      if (idx >= solution.length) {
        clearInterval(timerRef.current);
        setPlaying(false);
        return;
      }
      const mv = solution[idx] as Turn;
      setPaint((p) => applyTurn(p, mv));
      setActiveIdx(idx);
    }, Math.max(120, speedMs));
  };

  const exportState = () => {
    try {
      navigator.clipboard.writeText(stateString);
    } catch {}
  };

  const importState = () => {
    const raw = importString.trim().toUpperCase();
    const v = validateStateLetters(raw);
    if (!v.ok) {
      alert(v.reason);
      return;
    }
    // Translate letters -> colors then set paint by faces in FACE_ORDER blocks of 9
    const toColor = (ch: string) => COLOR_BY_FACE[ch];
    const next = makeSolvedPaint();
    let k = 0;
    for (const f of FACE_ORDER) {
      for (let i = 0; i < 9; i++) next[f][i] = toColor(raw[k++]);
    }
    setPaint(next);
  };

  const colorCount = useMemo(() => {
    const c: Record<string, number> = { U: 0, R: 0, F: 0, D: 0, L: 0, B: 0 };
    for (const f of FACE_ORDER)
      for (const hex of paint[f]) {
        const entry = Object.entries(COLOR_BY_FACE).find(([, h]) =>
          sameColor(h, hex)
        );
        if (entry) c[entry[0]]++;
      }
    return c;
  }, [paint]);

  const allCountsNine = Object.values(colorCount).every((n) => n === 9);

  return (
    <TooltipProvider>
      <div className="min-h-screen w-full bg-gradient-to-br from-slate-50 to-slate-100 text-slate-900 p-4 md:p-8">
        <div className="mx-auto max-w-6xl">
          <div className="flex items-center justify-between mb-6">
            <div className="space-y-1">
              <h1 className="text-2xl md:text-3xl font-semibold">
                Rubik's Cube Solver
              </h1>
              <p className="text-slate-500 text-sm">
                Paint your cube → Validate → Solve → Animate the steps.
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" className="gap-2" onClick={onReset}>
                <Eraser className="w-4 h-4" />
                Reset
              </Button>
              <Button variant="outline" className="gap-2" onClick={onScramble}>
                <Shuffle className="w-4 h-4" />
                Scramble
              </Button>
              <Dialog>
                <DialogTrigger asChild>
                  <Button variant="outline" className="gap-2">
                    <HelpCircle className="w-4 h-4" />
                    Help
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>How to use</DialogTitle>
                  </DialogHeader>
                  <pre className="text-sm whitespace-pre-wrap leading-6">
                    {howToText}
                  </pre>
                </DialogContent>
              </Dialog>
            </div>
          </div>

          <div className="grid gap-4 flex-wrap">
            <Card className="rounded-2xl shadow-sm">
              <CardHeader>
                <CardTitle className="text-lg">1) Color your cube</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-col md:flex-row gap-6">
                  <div>
                    <GridNet
                      paint={paint}
                      setPaint={setPaint}
                      currentColor={selectedColor}
                    />
                  </div>
                  <div className="flex-1 space-y-4">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {colorChips.map((c) => (
                        <Chip
                          key={c.face}
                          hex={c.hex}
                          label={`${c.label}`}
                          selected={sameColor(selectedColor, c.hex)}
                          onClick={() => setSelectedColor(c.hex)}
                        />
                      ))}
                    </div>
                    <ControlsLegend />
                    <div className="pt-2">
                      <div className="text-xs font-medium text-slate-500 mb-1">
                        Counts (must all be 9):
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {FACE_ORDER.map((f) => (
                          <div
                            key={f}
                            className={`px-2 py-1 rounded-md border text-xs flex items-center gap-2 ${
                              colorCount[f] === 9 ? "bg-white" : "bg-red-50"
                            }`}
                            style={{ borderColor: "#0f172a20" }}
                          >
                            <span
                              className="inline-block w-3 h-3 rounded"
                              style={{ background: COLOR_BY_FACE[f] }}
                            />
                            {f}:{colorCount[f]}
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        className="gap-2"
                        onClick={onSolve}
                        disabled={!allCountsNine}
                      >
                        <Wand2 className="w-4 h-4" />
                        Solve
                      </Button>
                      <Button
                        variant="outline"
                        className="gap-2"
                        onClick={exportState}
                      >
                        <Copy className="w-4 h-4" />
                        Copy state
                      </Button>
                    </div>
                    <div className="flex items-center gap-2 pt-2">
                      <Input
                        placeholder="Paste 54-letter state (URFDLB)"
                        value={importString}
                        onChange={(e) => setImportString(e.target.value)}
                      />
                      <Button variant="outline" onClick={importState}>
                        Import
                      </Button>
                    </div>
                    <div className="text-xs text-slate-500 pt-1">
                      Current state:{" "}
                      <code className="font-mono">{stateString}</code>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="rounded-2xl shadow-sm">
              <CardHeader>
                <CardTitle className="text-lg">
                  2) Solution & Playback
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Button
                      variant="outline"
                      className="gap-2"
                      onClick={() => stepOnce(-1)}
                      disabled={solution.length === 0 || activeIdx <= 0}
                    >
                      <RotateCw className="w-4 h-4 rotate-180" />
                      Prev
                    </Button>
                    <Button
                      className="gap-2"
                      onClick={playToggle}
                      disabled={solution.length === 0}
                    >
                      <Play className="w-4 h-4" />
                      {playing ? "Pause" : "Play"}
                    </Button>
                    <Button
                      variant="outline"
                      className="gap-2"
                      onClick={() => stepOnce(1)}
                      disabled={
                        solution.length === 0 ||
                        activeIdx >= solution.length - 1
                      }
                    >
                      <RotateCw className="w-4 h-4" />
                      Next
                    </Button>
                    <Select
                      value={String(speedMs)}
                      onValueChange={(v) => setSpeedMs(parseInt(v))}
                    >
                      <SelectTrigger className="w-[160px]">
                        <SelectValue placeholder="Speed" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="900">Slow</SelectItem>
                        <SelectItem value="600">Normal</SelectItem>
                        <SelectItem value="350">Fast</SelectItem>
                        <SelectItem value="200">Very fast</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div
                    className="border rounded-xl p-3"
                    style={{ borderColor: "#0f172a20" }}
                  >
                    <div className="text-xs mb-2 text-slate-500">
                      Preview (applies moves onto your current net):
                    </div>
                    <GridNet
                      paint={paint}
                      setPaint={setPaint}
                      currentColor={selectedColor}
                      interactive={false}
                    />
                  </div>

                  <div>
                    <div className="text-xs text-slate-500 mb-2">Moves:</div>
                    <div className="flex flex-wrap gap-2">
                      {solution.length ? (
                        solution.map((mv, i) => (
                          <StepBadge key={i} mv={mv} active={i === activeIdx} />
                        ))
                      ) : (
                        <div className="text-slate-400 text-sm">
                          No solution yet. Click <em>Solve</em>.
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="text-xs text-slate-500 mt-6 flex items-center gap-2">
            <Github className="w-4 h-4" />
            <span>
              Powered by the open-source <code>cubejs</code> two-phase solver.
              Color scheme: W-R-G-Y-O-B for U-R-F-D-L-B.
            </span>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}
