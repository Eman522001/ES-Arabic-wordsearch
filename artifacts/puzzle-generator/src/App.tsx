import { useRef, useState, type ChangeEvent, type PointerEvent as ReactPointerEvent } from "react";
import { generatePuzzle, toArabicNumeral, type PuzzleState } from "@/lib/puzzle-engine";
import { exportPng, exportPdf, HIGHLIGHT_COLORS } from "@/lib/export-canvas";
import { exportBookAdults, exportBookKids } from "@/lib/export-book";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FileDown, ImageDown, ArrowRight, Grid3X3, BookOpen, KeyRound, BookOpenCheck, BookMarked, ImagePlus, X, Undo2, Eraser, CheckCircle2 } from "lucide-react";
import { Toaster } from "@/components/ui/toaster";

function buildCellColorMap(puzzle: PuzzleState): Map<string, string> {
  const map = new Map<string, string>();
  if (!puzzle.wordPlacements) return map;
  puzzle.wordPlacements.forEach((wp, i) => {
    const color = HIGHLIGHT_COLORS[i % HIGHLIGHT_COLORS.length];
    for (const [r, c] of wp.positions) {
      map.set(`${r}-${c}`, color);
    }
  });
  return map;
}

type PlayHighlightColor = { fill: string; ring: string };

// ألوان التظليل اليدوي على الشاشة (غير ألوان الحل المطبوعة)
const PLAY_HIGHLIGHT_COLORS: PlayHighlightColor[] = [
  { fill: "rgba(255,214,10,0.55)", ring: "rgba(217,160,6,0.95)" },
  { fill: "rgba(74,222,128,0.50)", ring: "rgba(22,163,74,0.95)" },
  { fill: "rgba(96,165,250,0.50)", ring: "rgba(37,99,235,0.95)" },
  { fill: "rgba(244,114,182,0.45)", ring: "rgba(219,39,119,0.95)" },
  { fill: "rgba(251,146,60,0.50)", ring: "rgba(234,88,12,0.95)" },
  { fill: "rgba(167,139,250,0.45)", ring: "rgba(124,58,237,0.95)" },
];

// تظليل محايد للخط الغلط: بيبان لحظة ويتشال لوحده، ومايتحسبش كلمة صح
const WRONG_HIGHLIGHT: PlayHighlightColor = {
  fill: "rgba(148,163,184,0.35)",
  ring: "rgba(100,116,139,0.85)",
};

type HighlightStroke = {
  id: number;
  colorIndex: number;
  cells: string[];
  word: string | null;
  wrong: boolean;
};

function lettersInCells(puzzle: PuzzleState, cells: string[]): string {
  return cells
    .map(key => {
      const [row, col] = key.split("-").map(Number);
      return puzzle.grid[row]?.[col] ?? "";
    })
    .join("");
}

// الكلمة ممكن تتظلل من أولها لآخرها أو بالعكس، وكل الاتجاهات بتتقرأ بنفس الترتيب
function matchWordInStroke(puzzle: PuzzleState, cells: string[]): string | null {
  const letters = lettersInCells(puzzle, cells);
  const backwards = Array.from(letters).reverse().join("");
  for (const word of puzzle.usedWords) {
    const clean = word.replace(/\s/g, "");
    if (!clean) continue;
    if (clean === letters || clean === backwards) return word;
  }
  return null;
}

// خط مستقيم من أول حرف لآخر حرف: أفقي أو رأسي أو قطري، زي ألعاب كلمة السر على الموبايل
function buildStraightPath(
  anchor: [number, number],
  target: [number, number],
  size: number,
): string[] {
  const [anchorRow, anchorCol] = anchor;
  const deltaRow = target[0] - anchorRow;
  const deltaCol = target[1] - anchorCol;
  const absRow = Math.abs(deltaRow);
  const absCol = Math.abs(deltaCol);

  let stepRow = 0;
  let stepCol = 0;
  let steps = 0;

  if (absRow === 0 && absCol === 0) {
    return [`${anchorRow}-${anchorCol}`];
  }

  if (absRow === absCol) {
    stepRow = Math.sign(deltaRow);
    stepCol = Math.sign(deltaCol);
    steps = absRow;
  } else if (absRow > absCol) {
    stepRow = Math.sign(deltaRow);
    steps = absRow;
  } else {
    stepCol = Math.sign(deltaCol);
    steps = absCol;
  }

  const cells: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const row = anchorRow + stepRow * i;
    const col = anchorCol + stepCol * i;
    if (row < 0 || row >= size || col < 0 || col >= size) break;
    cells.push(`${row}-${col}`);
  }
  return cells;
}

function App() {
  const [gameState, setGameState] = useState<{
    formValues: {
      size: number;
      title: string;
      words: string;
      secretWord: string;
      hint: string;
      pageNumber: number;
      imageDataUrl: string;
      imageName: string;
    };
    puzzle: PuzzleState | null;
    showSolution: boolean;
  }>({
    formValues: {
      size: 8,
      title: "الحيوانات",
      words: "أسد، نمر، فيل، زرافة، قرد، غزال، دب",
      secretWord: "حيوان",
      hint: "",
      pageNumber: 1,
      imageDataUrl: "",
      imageName: "",
    },
    puzzle: null,
    showSolution: false,
  });

  // التظليل اليدوي (وضع اللعب): خطوط تفضل ظاهرة بعد رفع الإصبع
  const [highlightStrokes, setHighlightStrokes] = useState<HighlightStroke[]>([]);
  // الكلمات اللي اللاعب ظللها صح (بتتاخد من الخطوط الموجودة، فتراجع أو مسح بيرجعها)
  const [foundWords, setFoundWords] = useState<string[]>([]);
  const [liveStroke, setLiveStroke] = useState<{ colorIndex: number; cells: string[] } | null>(null);
  const dragRef = useRef<{ anchor: [number, number]; colorIndex: number } | null>(null);
  const liveStrokeRef = useRef<{ colorIndex: number; cells: string[] } | null>(null);
  const highlightColorCursorRef = useRef(0);

  const setLive = (next: { colorIndex: number; cells: string[] } | null) => {
    liveStrokeRef.current = next;
    setLiveStroke(next);
  };

  const resetHighlights = () => {
    dragRef.current = null;
    highlightColorCursorRef.current = 0;
    setLive(null);
    setHighlightStrokes([]);
    setFoundWords([]);
  };

  const cellFromPoint = (x: number, y: number): [number, number] | null => {
    const element = document.elementFromPoint(x, y) as HTMLElement | null;
    const cellElement = element?.closest?.("[data-cell]") as HTMLElement | null;
    const raw = cellElement?.dataset.cell;
    if (!raw) return null;
    const [row, col] = raw.split("-").map(Number);
    if (Number.isNaN(row) || Number.isNaN(col)) return null;
    return [row, col];
  };

  const handleGridPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const start = cellFromPoint(event.clientX, event.clientY);
    if (!start) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // بعض المتصفحات المدمجة بترفض الـ pointer capture، والتظليل بيكمل عادي من غيره
    }
    const colorIndex = highlightColorCursorRef.current % PLAY_HIGHLIGHT_COLORS.length;
    dragRef.current = { anchor: start, colorIndex };
    setLive({ colorIndex, cells: [`${start[0]}-${start[1]}`] });
  };

  const handleGridPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const target = cellFromPoint(event.clientX, event.clientY);
    if (!target) return;
    event.preventDefault();
    setLive({
      colorIndex: drag.colorIndex,
      cells: buildStraightPath(drag.anchor, target, gameState.puzzle!.size),
    });
  };

  const handleGridPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    event.preventDefault();
    dragRef.current = null;
    const live = liveStrokeRef.current;
    setLive(null);
    if (!live || live.cells.length < 2) return;

    const puzzle = gameState.puzzle!;
    const matchedWord = matchWordInStroke(puzzle, live.cells);

    if (!matchedWord) {
      // خط غلط: لون محايد بيتشال بعد لحظة، ومابيتشطبش أي كلمة
      const id = Date.now() + Math.random();
      setHighlightStrokes(prev => [...prev, { id, colorIndex: 0, cells: live.cells, word: null, wrong: true }]);
      window.setTimeout(() => {
        setHighlightStrokes(prev => prev.filter(stroke => stroke.id !== id));
      }, 700);
      return;
    }

    highlightColorCursorRef.current += 1;
    const id = Date.now() + Math.random();
    setHighlightStrokes(prev => [...prev, { id, colorIndex: drag.colorIndex, cells: live.cells, word: matchedWord, wrong: false }]);
    setFoundWords(prev => (prev.includes(matchedWord) ? prev : [...prev, matchedWord]));
  };

  const syncFoundWords = (strokes: HighlightStroke[]) => {
    setFoundWords(Array.from(new Set(strokes.map(stroke => stroke.word).filter((word): word is string => Boolean(word)))));
  };

  const handleUndoHighlight = () => {
    const remaining = highlightStrokes.slice(0, -1);
    setHighlightStrokes(remaining);
    syncFoundWords(remaining);
  };

  const handleClearHighlights = () => {
    setHighlightStrokes([]);
    setLive(null);
    setFoundWords([]);
  };

  // State for kids color picker dialog
  const [kidsColorDialog, setKidsColorDialog] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);

  const handleImageChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      alert("يرجى اختيار صورة بصيغة PNG أو JPG أو WebP");
      event.target.value = "";
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      alert("حجم الصورة كبير. الحد الأقصى هو 10 ميغابايت");
      event.target.value = "";
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        alert("تعذر قراءة الصورة. يرجى اختيار ملف آخر");
        return;
      }
      setGameState(prev => ({
        ...prev,
        formValues: {
          ...prev.formValues,
          imageDataUrl: reader.result as string,
          imageName: file.name,
        },
      }));
    };
    reader.onerror = () => alert("تعذر قراءة الصورة. يرجى اختيار ملف آخر");
    reader.readAsDataURL(file);
  };

  const handleRemoveImage = () => {
    setGameState(prev => ({
      ...prev,
      formValues: { ...prev.formValues, imageDataUrl: "", imageName: "" },
    }));
    if (imageInputRef.current) imageInputRef.current.value = "";
  };

  const handleGenerate = () => {
    const { size, words, secretWord } = gameState.formValues;
    const wordsList = words.split(/[,،]/).map(w => w.trim()).filter(w => w.length > 0);
    if (wordsList.length === 0 || secretWord.trim().length === 0) {
      alert("يرجى إدخال كلمات وكلمة سر صالحة");
      return;
    }
    const puzzle = generatePuzzle(size, wordsList, secretWord.trim());
    resetHighlights();
    setGameState(prev => ({ ...prev, puzzle, showSolution: false }));
  };

  const handleBack = () => {
    resetHighlights();
    setGameState(prev => ({ ...prev, puzzle: null }));
  };

  const isSecretPos = (r: number, c: number) =>
    gameState.puzzle!.secretPositions.some(([pr, pc]) => pr === r && pc === c);

  const renderGrid = () => {
    const puzzle = gameState.puzzle!;
    const cellColors = buildCellColorMap(puzzle);

    const manualByCell = new Map<string, { colorIndex: number; wrong: boolean }>();
    highlightStrokes.forEach(stroke => {
      stroke.cells.forEach(key => manualByCell.set(key, { colorIndex: stroke.colorIndex, wrong: stroke.wrong }));
    });
    if (liveStroke) {
      liveStroke.cells.forEach(key => manualByCell.set(key, { colorIndex: liveStroke.colorIndex, wrong: false }));
    }

    return (
      <div
        className="grid gap-1 mb-6 select-none"
        style={{
          gridTemplateColumns: `repeat(${puzzle.size}, minmax(0, 1fr))`,
          touchAction: "none",
          WebkitUserSelect: "none",
          userSelect: "none",
        }}
        onPointerDown={handleGridPointerDown}
        onPointerMove={handleGridPointerMove}
        onPointerUp={handleGridPointerUp}
        onPointerCancel={handleGridPointerUp}
        onContextMenu={event => event.preventDefault()}
        data-testid="puzzle-grid"
      >
        {puzzle.grid.map((row, r) =>
          row.map((cell, c) => {
            const key = `${r}-${c}`;
            const highlightColor = gameState.showSolution ? cellColors.get(key) : undefined;
            const isSecret = gameState.showSolution && isSecretPos(r, c);
            const manualEntry = manualByCell.get(key);
            const manual = manualEntry === undefined
              ? undefined
              : manualEntry.wrong
              ? WRONG_HIGHLIGHT
              : PLAY_HIGHLIGHT_COLORS[manualEntry.colorIndex % PLAY_HIGHLIGHT_COLORS.length];

            const backgroundColor = manual
              ? highlightColor && !isSecret
                ? highlightColor
                : manual.fill
              : isSecret
              ? "rgba(180,180,180,0.55)"
              : highlightColor ?? undefined;

            const boxShadow = [
              manual ? `inset 0 0 0 2px ${manual.ring}` : null,
              highlightColor && !isSecret && !manual
                ? `inset 0 0 0 2px ${highlightColor.replace(/[\d.]+\)$/, "0.8)")}`
                : null,
            ]
              .filter(Boolean)
              .join(", ");

            return (
              <div
                key={key}
                data-cell={key}
                className="aspect-square flex items-center justify-center text-xl font-bold rounded-md border border-border/60 transition-[background-color,box-shadow] duration-150"
                style={{ backgroundColor, boxShadow: boxShadow || undefined, cursor: "crosshair" }}
                data-testid={`cell-${r}-${c}`}
              >
                <span style={{ textDecoration: isSecret ? "line-through" : "none", textDecorationThickness: "1.5px", textDecorationColor: "#64748b" }}>
                  {cell}
                </span>
              </div>
            );
          })
        )}
      </div>
    );
  };

  const renderPrintableView = () => {
    const puzzle = gameState.puzzle!;
    return (
      <div className="bg-white p-8 rounded-xl" style={{ maxWidth: "100%", margin: "0 auto" }} dir="rtl">
        <div className="text-center mb-6">
          <h2 className="text-3xl font-bold text-primary mb-1">
            {gameState.formValues.title || "لغز البحث عن الكلمات"}
          </h2>
          {gameState.showSolution && (
            <>
              <p className="text-base text-muted-foreground">(ورقة الحل)</p>
              <p className="mt-2 text-lg font-bold text-primary">
                كلمة السر هي: <span className="text-foreground">{puzzle.secretWord}</span>
              </p>
            </>
          )}
        </div>

        <div className="max-w-[520px] mx-auto">
          {renderGrid()}
        </div>

        <div className="mt-6 bg-muted/30 p-5 rounded-lg border border-border space-y-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-primary shrink-0" />
              <h3 className="font-bold text-foreground">
                كلمة السر: ({toArabicNumeral(puzzle.secretWord.length)} أحرف)
              </h3>
            </div>
            {!gameState.showSolution && gameState.formValues.hint && (
              <span className="text-muted-foreground text-sm italic">
                — {gameState.formValues.hint}
              </span>
            )}
          </div>

          <div>
            <div className="flex items-center gap-2 mb-3">
              <BookOpen className="w-4 h-4 text-primary shrink-0" />
              <h3 className="font-bold text-foreground">الكلمات المستخدمة:</h3>
            </div>
            <div className="flex flex-wrap gap-2">
              {puzzle.usedWords.map((word, i) => {
                const found = foundWords.includes(word);
                return (
                  <span
                    key={i}
                    className={`px-3 py-1 border rounded-full text-sm font-medium transition-colors ${
                      found
                        ? "border-emerald-500 bg-emerald-100 text-emerald-800"
                        : "border-border"
                    }`}
                    style={{
                      backgroundColor:
                        found || !gameState.showSolution
                          ? undefined
                          : HIGHLIGHT_COLORS[i % HIGHLIGHT_COLORS.length].replace(/[\d.]+\)$/, "0.35)"),
                    }}
                    data-testid={`word-${i}`}
                    data-found={found ? "true" : "false"}
                  >
                    <span
                      style={{
                        textDecoration: found ? "line-through" : "none",
                        textDecorationThickness: "2px",
                      }}
                    >
                      {word}
                    </span>
                    {found && <span className="mr-1 text-emerald-600">✓</span>}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const { title, hint, pageNumber } = gameState.formValues;
  const puzzle = gameState.puzzle;
  const totalWords = puzzle ? puzzle.usedWords.length : 0;
  const foundCount = puzzle ? foundWords.filter(word => puzzle.usedWords.includes(word)).length : 0;
  const isSolved = totalWords > 0 && foundCount >= totalWords;

  const safeFilename = (prefix: string) =>
    `${prefix}-${title.trim().replace(/\s+/g, "-") || "لغز"}`;

  return (
    <div className="min-h-[100dvh] bg-background font-sans text-foreground" dir="rtl">
      <header className="bg-primary text-primary-foreground py-5 shadow-md">
        <div className="container mx-auto px-4 flex items-center justify-center gap-3">
          <Grid3X3 className="w-7 h-7" />
          <h1 className="text-2xl font-bold">صانع الألغاز العربية</h1>
        </div>
      </header>

      <main className="container mx-auto px-4 py-8 max-w-4xl">
        {!gameState.puzzle ? (
          <Card className="border-border/50 shadow-lg animate-in fade-in zoom-in-95 duration-300">
            <CardHeader className="text-center pb-2">
              <CardTitle className="text-2xl text-primary">إعداد اللغز</CardTitle>
              <CardDescription className="text-base">قم بإدخال الكلمات وكلمة السر لإنشاء لغز جديد</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6 mt-4">
              <div className="grid md:grid-cols-3 gap-6">
                <div className="space-y-2">
                  <Label htmlFor="title" className="text-base font-semibold">عنوان الموضوع</Label>
                  <Input
                    id="title"
                    value={gameState.formValues.title}
                    onChange={e => setGameState(prev => ({ ...prev, formValues: { ...prev.formValues, title: e.target.value } }))}
                    placeholder="مثال: الحيوانات الأليفة"
                    className="h-12 text-lg"
                    data-testid="input-title"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="size" className="text-base font-semibold">حجم الشبكة</Label>
                  <Select
                    value={gameState.formValues.size.toString()}
                    onValueChange={v => setGameState(prev => ({ ...prev, formValues: { ...prev.formValues, size: parseInt(v) } }))}
                  >
                    <SelectTrigger id="size" className="h-12 text-lg" data-testid="select-size">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Array.from({ length: 19 }, (_, i) => i + 2).map(n => (
                        <SelectItem key={n} value={n.toString()}>{n} × {n}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="pagenum" className="text-base font-semibold">رقم الصفحة</Label>
                  <Input
                    id="pagenum"
                    type="number"
                    min={1}
                    max={999}
                    value={gameState.formValues.pageNumber}
                    onChange={e => setGameState(prev => ({ ...prev, formValues: { ...prev.formValues, pageNumber: Math.max(1, parseInt(e.target.value) || 1) } }))}
                    className="h-12 text-lg"
                    data-testid="input-pagenum"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="words" className="text-base font-semibold">الكلمات (مفصولة بفاصلة)</Label>
                <Textarea
                  id="words"
                  value={gameState.formValues.words}
                  onChange={e => setGameState(prev => ({ ...prev, formValues: { ...prev.formValues, words: e.target.value } }))}
                  placeholder="أدخل الكلمات هنا..."
                  className="min-h-[120px] text-lg resize-y"
                  data-testid="textarea-words"
                />
              </div>

              <div className="grid md:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <Label htmlFor="secret" className="text-base font-semibold">كلمة السر (مخفية في الخلايا الفارغة)</Label>
                  <Input
                    id="secret"
                    value={gameState.formValues.secretWord}
                    onChange={e => setGameState(prev => ({ ...prev, formValues: { ...prev.formValues, secretWord: e.target.value } }))}
                    placeholder="أدخل كلمة السر..."
                    className="h-12 text-lg"
                    data-testid="input-secret"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="hint" className="text-base font-semibold">لمحة عن كلمة السر <span className="text-muted-foreground font-normal text-sm">(اختياري)</span></Label>
                  <Input
                    id="hint"
                    value={gameState.formValues.hint}
                    onChange={e => setGameState(prev => ({ ...prev, formValues: { ...prev.formValues, hint: e.target.value } }))}
                    placeholder="مثال: هي أكبر الحيوانات البرية"
                    className="h-12 text-lg"
                    data-testid="input-hint"
                  />
                </div>
              </div>

              <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
                <div className="space-y-1">
                  <Label htmlFor="puzzle-image" className="text-base font-semibold flex items-center gap-2">
                    <ImagePlus className="h-4 w-4 text-primary" />
                    صورة مناسبة للغز <span className="text-sm font-normal text-muted-foreground">(اختياري)</span>
                  </Label>
                  <p className="text-sm text-muted-foreground">
                    ستظهر الصورة في المكان المخصص لها عند تحميل تصميم الكتاب. إذا لم ترفع صورة، سيظهر إطار فارغ.
                  </p>
                </div>
                <Input
                  ref={imageInputRef}
                  id="puzzle-image"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleImageChange}
                  className="sr-only"
                  data-testid="input-puzzle-image"
                />
                <div className="flex flex-wrap items-center gap-3">
                  <Button type="button" variant="outline" className="gap-2" onClick={() => imageInputRef.current?.click()}>
                    <ImagePlus className="h-4 w-4" />
                    اختيار صورة
                  </Button>
                  <span className="text-sm text-muted-foreground">
                    {gameState.formValues.imageName || "لم يتم اختيار صورة"}
                  </span>
                </div>
                {gameState.formValues.imageDataUrl && (
                  <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-background p-3">
                    <img
                      src={gameState.formValues.imageDataUrl}
                      alt="معاينة الصورة المختارة"
                      className="h-20 w-20 rounded-md border border-border object-cover"
                    />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium" title={gameState.formValues.imageName}>
                      {gameState.formValues.imageName}
                    </span>
                    <Button type="button" variant="outline" size="sm" onClick={handleRemoveImage} className="gap-1">
                      <X className="h-4 w-4" />
                      إزالة الصورة
                    </Button>
                  </div>
                )}
              </div>
            </CardContent>
            <CardFooter className="pt-4 pb-8 flex justify-center">
              <Button
                size="lg"
                className="w-full md:w-auto px-12 h-14 text-lg font-bold shadow-md hover:-translate-y-1 transition-transform"
                onClick={handleGenerate}
                data-testid="button-generate"
              >
                إنشاء اللغز
              </Button>
            </CardFooter>
          </Card>
        ) : (
          <div className="space-y-5 animate-in slide-in-from-bottom-8 duration-500">

            <div className="flex flex-wrap items-center justify-between gap-3 bg-card p-4 rounded-xl shadow-sm border border-border">
              <Button variant="outline" onClick={handleBack} className="font-semibold gap-2" data-testid="button-back">
                <ArrowRight className="w-4 h-4" />
                لغز جديد
              </Button>

              <div className="flex items-center gap-2 bg-muted/50 px-3 py-2 rounded-lg">
                <Label htmlFor="show-solution" className="font-semibold cursor-pointer select-none text-sm">إظهار الحل والتظليل</Label>
                <Switch
                  id="show-solution"
                  checked={gameState.showSolution}
                  onCheckedChange={v => setGameState(prev => ({ ...prev, showSolution: v }))}
                  data-testid="switch-solution"
                />
              </div>
            </div>

            {gameState.puzzle.unusedWords.length > 0 && (
              <Alert variant="destructive" className="bg-destructive/10 border-destructive/20 text-destructive">
                <AlertTitle className="font-bold mb-1">تنبيه: لم تتسع بعض الكلمات في الشبكة</AlertTitle>
                <AlertDescription className="font-medium">
                  الكلمات التالية لم يتم إضافتها: {gameState.puzzle.unusedWords.join("، ")}
                </AlertDescription>
              </Alert>
            )}

            {isSolved && (
              <div
                className="flex items-center justify-center gap-3 rounded-xl border-2 border-emerald-400 bg-emerald-50 px-4 py-3 text-emerald-800 font-bold animate-in fade-in zoom-in-95 duration-300"
                data-testid="puzzle-solved"
              >
                <CheckCircle2 className="w-7 h-7 shrink-0" />
                <span className="text-lg">تم الحل! ظللتي كل الكلمات ({toArabicNumeral(totalWords)} كلمة)</span>
              </div>
            )}

            <div className="border-2 border-border rounded-2xl overflow-hidden bg-white shadow-lg">
              {renderPrintableView()}
            </div>

            {/* ── Manual highlighting (play mode) ── */}
            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <p className="text-sm text-muted-foreground text-center">
                اسحب بإصبعك أو بالماوس من أول حرف لآخر حرف في الكلمة، والحروف هتتظلل كخط واحد وتفضل مظللة بعد ما ترفع إصبعك.
              </p>
              {totalWords > 0 && (
                <p className="text-sm font-semibold text-center text-primary" data-testid="found-counter">
                  لقيتي {toArabicNumeral(foundCount)} من {toArabicNumeral(totalWords)} كلمة
                </p>
              )}
              <div className="flex flex-wrap justify-center gap-3">
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2 font-semibold"
                  onClick={handleUndoHighlight}
                  disabled={highlightStrokes.length === 0}
                  data-testid="button-undo-highlight"
                >
                  <Undo2 className="w-4 h-4" />
                  تراجع عن آخر تظليل
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2 font-semibold"
                  onClick={handleClearHighlights}
                  disabled={highlightStrokes.length === 0}
                  data-testid="button-clear-highlight"
                >
                  <Eraser className="w-4 h-4" />
                  مسح التظليل
                </Button>
              </div>
            </div>

            {/* ── Default design buttons ── */}
            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <p className="text-sm font-semibold text-muted-foreground text-center">التصميم الافتراضي</p>
              <div className="flex flex-col sm:flex-row justify-center gap-3">
                <Button
                  variant="outline"
                  size="lg"
                  className="gap-2 font-bold"
                  onClick={() => exportPng(puzzle!, title, false, false, `${safeFilename("لغز")}.png`, hint)}
                  data-testid="button-export-png"
                >
                  <ImageDown className="w-5 h-5" />
                  تحميل اللغز PNG
                </Button>
                <Button
                  variant="outline"
                  size="lg"
                  className="gap-2 font-bold"
                  onClick={() => exportPng(puzzle!, title, true, true, `${safeFilename("حل")}.png`)}
                  data-testid="button-export-solution-png"
                >
                  <ImageDown className="w-5 h-5" />
                  تحميل الحل PNG
                </Button>
                <Button
                  size="lg"
                  className="gap-2 font-bold"
                  onClick={() => exportPdf(puzzle!, title, false, hint)}
                  data-testid="button-export-pdf"
                >
                  <FileDown className="w-5 h-5" />
                  تحميل PDF (لغز + حل)
                </Button>
              </div>
            </div>

            {/* ── Book design buttons ── */}
            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <p className="text-sm font-semibold text-muted-foreground text-center">تصميم الكتاب</p>
              <div className="flex flex-col sm:flex-row justify-center gap-3">
                {/* Adults book */}
                <Button
                  variant="outline"
                  size="lg"
                  className="gap-2 font-bold border-violet-400 text-violet-700 hover:bg-violet-50"
                  onClick={() =>
                    exportBookAdults(
                      puzzle!,
                      title,
                      hint,
                      pageNumber,
                      `${safeFilename("كتاب-كبار")}.png`,
                      gameState.formValues.imageDataUrl || undefined,
                    )
                  }
                  data-testid="button-export-book-adults"
                >
                  <BookOpenCheck className="w-5 h-5" />
                  تحميل بتصميم كتاب البالغين
                </Button>

                {/* Kids book – asks color first */}
                <Button
                  variant="outline"
                  size="lg"
                  className="gap-2 font-bold border-pink-400 text-pink-700 hover:bg-pink-50"
                  onClick={() => setKidsColorDialog(true)}
                  data-testid="button-export-book-kids"
                >
                  <BookMarked className="w-5 h-5" />
                  تحميل بتصميم كتاب الأطفال
                </Button>
              </div>
            </div>

          </div>
        )}
      </main>

      {/* ── Kids color picker dialog ── */}
      <Dialog open={kidsColorDialog} onOpenChange={setKidsColorDialog}>
        <DialogContent className="sm:max-w-sm" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold">اختر لون الكتاب</DialogTitle>
            <DialogDescription>
              اختر لون تصميم كتاب الأطفال
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-4 justify-center py-4">
            <Button
              size="lg"
              className="gap-2 font-bold flex-1"
              style={{ background: "linear-gradient(135deg,#f9a8d4,#ec4899)", color: "#fff", border: "none" }}
              onClick={() => {
                setKidsColorDialog(false);
                exportBookKids(
                  puzzle!,
                  title,
                  hint,
                  pageNumber,
                  "pink",
                  `${safeFilename("كتاب-أطفال-وردي")}.png`,
                  gameState.formValues.imageDataUrl || undefined,
                );
              }}
            >
              🌸 وردي
            </Button>
            <Button
              size="lg"
              className="gap-2 font-bold flex-1"
              style={{ background: "linear-gradient(135deg,#bfdbfe,#3b82f6)", color: "#fff", border: "none" }}
              onClick={() => {
                setKidsColorDialog(false);
                exportBookKids(
                  puzzle!,
                  title,
                  hint,
                  pageNumber,
                  "blue",
                  `${safeFilename("كتاب-أطفال-أزرق")}.png`,
                  gameState.formValues.imageDataUrl || undefined,
                );
              }}
            >
              💙 أزرق
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Toaster />
    </div>
  );
}

export default App;
