import type { Bg, Cell, Fg } from './screen.ts';

/** Turns a cell's style into SGR parameters, e.g. `"0;31;107"`. */
export interface Theme {
  readonly name: string;
  sgr(cell: Cell): string;
}

/**
 * Everything except the cards uses the 16 basic ANSI colors, so it follows the
 * terminal's palette. One color family sets the theme: its strong (bright)
 * shade for keys, held cards and the ✓, its weak (normal) shade for the
 * header, messages and the cursor. Red stays red for bad news.
 *
 * Cards use fixed colors so they always look like cards.
 */
export const ACCENTS = { green: 2, cyan: 6, blue: 4, magenta: 5, yellow: 3, red: 1, white: 7 } as const;
export type Accent = keyof typeof ACCENTS;
export const DEFAULT_ACCENT: Accent = 'green';

function palette(accent: Accent): { fg: Record<Fg, string>; bg: Record<Bg, string> } {
  const n = ACCENTS[accent];
  const weak = String(30 + n);
  const strong = String(90 + n);
  return {
    fg: {
      text: '39', // the terminal's own text color
      black: '30',
      red: '31',
      back: '37',
      dim: '90', // bright black, usually grey
      key: strong,
      header: weak,
      message: weak,
    },
    bg: {
      none: '',
      card: '107',
      back: '100',
      hold: String(100 + n), // strong: cards in hand
      cursor: String(40 + n), // weak: where the cursor is
      chosen: String(100 + n), // strong: a card face the arrows have chosen
      warning: '', // set by the color theme for the terminal's color depth
    },
  };
}

/**
 * Fixed card colors, as truecolor and as the matching 256-color cube entries.
 *
 * Card edges are underlines. Truecolor terminals almost all support a separate
 * underline color (SGR 58, written with colons so terminals that do not know it
 * skip it whole), which makes the edge a faint grey hairline. Elsewhere the
 * underline takes the text color.
 */
const BACK = {
  truecolor: { back: '48;2;108;108;108', backText: '38;2;198;198;198', backEdge: '4;58:2::70:70:70' },
  // 242 = #6c6c6c, 251 = #c6c6c6
  '256': { back: '48;5;242', backText: '38;5;251', backEdge: '4' },
} as const;

/**
 * Card faces to choose from with SOLITERMINAL_CARD. `ddd` (the default) is a
 * soft grey-white that glares less, so the text reads bolder, with a darker red
 * and edge so hearts and diamonds keep their contrast; `fff` is pure white
 * with pure red.
 */
const FACES = {
  fff: {
    // 231 = #ffffff, 16 = #000000, 196 = #ff0000
    truecolor: { face: '48;2;255;255;255', black: '38;2;0;0;0', red: '38;2;255;0;0', faceEdge: '4;58:2::170:170:170' },
    '256': { face: '48;5;231', black: '38;5;16', red: '38;5;196', faceEdge: '4' },
  },
  ddd: {
    // 253 = #dadada, 160 = #d70000
    truecolor: { face: '48;2;221;221;221', black: '38;2;0;0;0', red: '38;2;204;0;0', faceEdge: '4;58:2::153:153:153' },
    '256': { face: '48;5;253', black: '38;5;16', red: '38;5;160', faceEdge: '4' },
  },
} as const;

export type ColorDepth = keyof typeof BACK;
export type CardFace = keyof typeof FACES;
export const CARD_FACES = Object.keys(FACES) as CardFace[];

export function makeColorTheme(depth: ColorDepth, face: CardFace = 'ddd', accent: Accent = DEFAULT_ACCENT): Theme {
  const card = { ...FACES[face][depth], ...BACK[depth] };
  const { fg: FG, bg: BG } = palette(accent);
  return {
    name: `color-${depth}-${face}-${accent}`,
    sgr(cell) {
      let fg = FG[cell.fg];
      let bg = BG[cell.bg];
      let bold = cell.bold;
      let edge = cell.edge ? '4' : '';
      if (cell.bg === 'card' || cell.bg === 'chosen') {
        // A chosen card keeps the face's suit colors; only its background takes the theme.
        if (cell.bg === 'card') bg = card.face;
        fg = cell.fg === 'red' ? card.red : card.black;
        if (cell.edge) edge = card.faceEdge;
      } else if (cell.bg === 'back') {
        bg = card.back;
        fg = card.backText;
        if (cell.edge) edge = card.backEdge;
      } else if (cell.bg === 'warning') {
        bg = depth === 'truecolor' ? '48;2;75;48;18' : '48;5;58';
        fg = '97';
      } else if (cell.bg === 'hold' || cell.bg === 'cursor') {
        fg = '30';
        bold = true;
      }
      return ['0', fg, bg, bold ? '1' : '', edge].filter(Boolean).join(';');
    },
  };
}

export const colorTheme: Theme = makeColorTheme('256');
export const truecolorTheme: Theme = makeColorTheme('truecolor');

/** Reads SOLITERMINAL_CARD (`ddd` or `fff`, with or without `#`); anything else means `ddd`. */
export function cardFaceFrom(env: NodeJS.ProcessEnv): CardFace {
  const want = (env.SOLITERMINAL_CARD ?? '').trim().toLowerCase().replace(/^#/, '');
  return (CARD_FACES as string[]).includes(want) ? (want as CardFace) : 'ddd';
}

/**
 * No color at all, for NO_COLOR or dumb terminals. Card faces are reversed,
 * backs are reversed and faint, the cursor is reversed, held cards reversed,
 * bold and underlined. A chosen card is the one face not reversed.
 */
export const monoTheme: Theme = {
  name: 'mono',
  sgr(cell) {
    const codes = ['0'];
    if (cell.fg === 'dim' && cell.bg !== 'warning') codes.push('2');
    if (cell.bold || cell.fg === 'header') codes.push('1');
    if (cell.bg === 'card' || cell.bg === 'cursor' || cell.bg === 'warning') codes.push('7');
    if (cell.bg === 'back') codes.push('7', '2');
    if (cell.bg === 'hold') codes.push('7', '1', '4');
    // Every other card face is reversed; the chosen one stands out by not being.
    if (cell.bg === 'chosen') codes.push('4');
    if (cell.edge) codes.push('4');
    return codes.join(';');
  },
};

/**
 * How dark the screen is: 0 as the theme draws it, then three steps darker,
 * for playing where only someone right at the screen should see it.
 */
export type DimLevel = 0 | 1 | 2 | 3;
export const DIM_LEVELS = ['normal', 'dim', 'dimmer', 'darkest'] as const;
export const isDimLevel = (n: unknown): n is DimLevel => n === 0 || n === 1 || n === 2 || n === 3;

type Rgb = readonly [number, number, number];

/**
 * Per step: the text grey and the card face grey. Everything else is worked
 * out from these. Cards turn dark with light ink: black ink on a dim face
 * cannot be told from the face.
 */
const DIM_STEPS: Record<Exclude<DimLevel, 0>, { text: number; face: number }> = {
  1: { text: 90, face: 45 },
  2: { text: 60, face: 30 },
  3: { text: 40, face: 20 },
};

/** The hue of each accent, as a direction to scale: a dark green, a dark cyan and so on. */
const ACCENT_RGB: Record<Accent, Rgb> = {
  green: [0.35, 1, 0.35],
  cyan: [0.3, 0.95, 1],
  blue: [0.45, 0.6, 1],
  magenta: [1, 0.4, 1],
  yellow: [1, 0.9, 0.3],
  red: [1, 0.35, 0.35],
  white: [1, 1, 1],
};

const grey = (v: number): Rgb => [v, v, v];
const scale = (c: Rgb, by: number): Rgb => [c[0] * by, c[1] * by, c[2] * by];

/** The nearest of the 256 colors: the 6×6×6 cube or the grey ramp, whichever is closer. */
export function to256(c: Rgb): number {
  const steps = [0, 95, 135, 175, 215, 255];
  const near = (v: number) => steps.reduce((best, s, i) => (Math.abs(s - v) < Math.abs(steps[best]! - v) ? i : best), 0);
  const [r, g, b] = c.map(near) as [number, number, number];
  const cube: Rgb = [steps[r]!, steps[g]!, steps[b]!];
  const avg = (c[0] + c[1] + c[2]) / 3;
  const gi = Math.max(0, Math.min(23, Math.round((avg - 8) / 10)));
  const ramp = grey(8 + gi * 10);
  const dist = (x: Rgb) => (x[0] - c[0]) ** 2 + (x[1] - c[1]) ** 2 + (x[2] - c[2]) ** 2;
  return dist(ramp) < dist(cube) ? 232 + gi : 16 + 36 * r + 6 * g + b;
}

/**
 * The screen dimmed: every cell gets its own colors, the background pure
 * black, so nothing is left to the terminal's palette or its default colors,
 * which may be bright. Confetti and the fade after a loss come out dim too,
 * as they are drawn with the same kinds of ink.
 */
export function makeDimTheme(depth: ColorDepth, level: Exclude<DimLevel, 0>, accent: Accent = DEFAULT_ACCENT): Theme {
  const { text, face } = DIM_STEPS[level];
  const hue = ACCENT_RGB[accent];
  // Suits on a card: black ones a light grey, red ones a red about as easy to see.
  const suitBlack = grey(text * 1.2);
  const suitRed: Rgb = [text * 2, text * 0.4, text * 0.4];
  const fg: Record<Fg, Rgb> = {
    text: grey(text),
    black: grey(text * 0.8),
    red: suitRed,
    back: grey(text * 0.7),
    dim: grey(text * 0.6),
    key: scale(hue, text),
    header: scale(hue, text * 0.75),
    message: scale(hue, text * 0.75),
  };
  const bg: Record<Bg, Rgb> = {
    none: grey(0),
    card: grey(face),
    back: grey(face * 0.7),
    hold: scale(hue, face * 1.3),
    cursor: scale(hue, face * 1.1),
    chosen: scale(hue, face * 1.3),
    warning: scale([1, 0.6, 0.15], face * 0.65),
  };
  const code = (c: Rgb, base: 38 | 48) =>
    depth === 'truecolor' ? `${base};2;${c.map((v) => Math.round(Math.min(255, v))).join(';')}` : `${base};5;${to256(c)}`;
  const edge = (c: Rgb) => (depth === 'truecolor' ? `4;58:2::${c.map((v) => Math.round(v)).join(':')}` : '4');
  return {
    name: `dim${level}-${depth}-${accent}`,
    sgr(cell) {
      let ink = fg[cell.fg];
      let bold = cell.bold;
      let line = cell.edge ? '4' : '';
      if (cell.bg === 'card' || cell.bg === 'chosen') {
        ink = cell.fg === 'red' ? suitRed : suitBlack;
        if (cell.edge) line = edge(grey(face * 0.6));
      } else if (cell.bg === 'back') {
        ink = fg.back;
        if (cell.edge) line = edge(grey(face * 0.35));
      } else if (cell.bg === 'warning') {
        ink = grey(text);
      } else if (cell.bg === 'hold' || cell.bg === 'cursor') {
        // Light ink on a dim bar of the accent, as black on it would vanish.
        ink = grey(text * 1.3);
        bold = true;
      }
      return ['0', code(ink, 38), code(bg[cell.bg], 48), bold ? '1' : '', line].filter(Boolean).join(';');
    },
  };
}

/** Without color, dimming is all the terminal offers: faint text, one step. */
const dimMonoTheme: Theme = {
  name: 'mono-dim',
  sgr: (cell) => monoTheme.sgr(cell).replace(/;2(?=;|$)/g, '') + ';2',
};

export function isAccent(name: string | undefined): name is Accent {
  return name !== undefined && Object.hasOwn(ACCENTS, name);
}

/**
 * Follows https://no-color.org, falls back to mono when output is not a
 * terminal, uses truecolor for the cards when the terminal says it can, picks
 * the card face from SOLITERMINAL_CARD, and the color family from `accent`
 * (the --theme option), else SOLITERMINAL_THEME, else green.
 */
export function pickTheme(env: NodeJS.ProcessEnv, isTTY: boolean, accent?: Accent, dim: DimLevel = 0): Theme {
  const mono = (env.NO_COLOR !== undefined && env.NO_COLOR !== '') || !isTTY || env.TERM === 'dumb';
  if (mono) return dim === 0 ? monoTheme : dimMonoTheme;
  const depth = env.COLORTERM === 'truecolor' || env.COLORTERM === '24bit' ? 'truecolor' : '256';
  const face = cardFaceFrom(env);
  const fromEnv = env.SOLITERMINAL_THEME?.trim().toLowerCase();
  const chosen = accent ?? (isAccent(fromEnv) ? fromEnv : DEFAULT_ACCENT);
  if (dim !== 0) return makeDimTheme(depth, dim, chosen);
  if (face === 'ddd' && chosen === DEFAULT_ACCENT) return depth === 'truecolor' ? truecolorTheme : colorTheme;
  return makeColorTheme(depth, face, chosen);
}
