/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * WCAG 2.x contrast, computed from the colour forms this platform actually
 * declares.
 *
 * ─── THE ONE CONTRAST RATIO ─────────────────────────────────────────────────
 *
 * The platform's only ratio: its own tokens are `oklch`, a brand
 * accent is commonly hex, a `pairsWith` target may be `rgb()` or a keyword. A
 * caller grading six-digit hex only tests `isHexColor` first; over 8-bit sRGB
 * WCAG's two published thresholds (0.03928, 0.04045) give the same ratio.
 *
 * ─── EVERY PARSE RETURNS `undefined` RATHER THAN GUESSING ───────────────────
 *
 * This is the load-bearing property. A contrast badge exists to be ACTED on: an
 * operator reads "2.5:1, fails AA" and changes a colour. A ratio computed from
 * a colour the parser only half-understood is worse than no badge at all,
 * because it is indistinguishable from one that is right. So an unrecognised
 * form yields `undefined` and the caller prints nothing.
 *
 * ─── THE CONVERSION CHAIN, AND WHERE IT IS VERIFIED ─────────────────────────
 *
 * WCAG's relative luminance is defined over LINEAR sRGB. Hex and `rgb()` are
 * gamma-encoded sRGB, so they are linearised by the published transfer
 * function. Oklch is not sRGB at all: it goes Oklch → Oklab → LMS → linear
 * sRGB, at which point it meets the other two and no gamma step applies —
 * applying one there is the single likeliest way to get a plausible wrong
 * number, which is why the two paths converge on {@link luminanceOfLinear}
 * rather than on a shared "to hex" step.
 *
 * The chain is pinned in `color-contrast.test.ts` against the [internal ref] light
 * defaults, whose first three values are independently corroborated by the
 * founder-approved Foundations mockup.
 */

import { contrastLevelOf, type ContrastLevel } from './wcag-levels'

/** A resolved contrast measurement. */
export interface ContrastMeasurement {
  /** The ratio, 1–21, rounded to two decimals. */
  readonly ratio: number
  /** WCAG grade at normal body-text size. */
  readonly level: ContrastLevel
}

/** Linear-light sRGB, each channel 0–1. */
type LinearRgb = readonly [number, number, number]

/** Six-digit hex. Three-digit shorthand is expanded before this is tested. */
const HEX_6 = /^#[0-9a-fA-F]{6}$/
/** Three-digit shorthand. */
const HEX_3 = /^#[0-9a-fA-F]{3}$/
/** `oklch(...)` / `rgb(...)` / `rgba(...)`, with the args left to the caller. */
const FUNCTIONAL = /^([a-z]+)\(([^)]*)\)$/i

/**
 * The handful of CSS keywords a `pairsWith` target realistically names.
 *
 * Deliberately NOT the full 148-name CSS table: `pairsWith: 'white'` occurs, a
 * token named `rebeccapurple` never has. An absent keyword returns `undefined`
 * and the badge is omitted, which is the honest outcome.
 */
const KEYWORDS: Readonly<Record<string, string>> = {
  white: '#ffffff',
  black: '#000000',
  transparent: '#ffffff',
}

/** WCAG's sRGB transfer function: gamma-encoded channel → linear-light. */
const linearise = (channel: number): number =>
  channel <= 0.040_45 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4

/** Clamp a linear channel that an out-of-gamut Oklch value can push past 0–1. */
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))

/** Parse one numeric argument, honouring a trailing `%` against a given base. */
const numberAt = (parts: readonly string[], index: number, percentBase: number): number => {
  const raw = parts[index]
  if (raw === undefined || raw === 'none') return 0
  const value = Number.parseFloat(raw)
  if (Number.isNaN(value)) return Number.NaN
  return raw.trimEnd().endsWith('%') ? (value / 100) * percentBase : value
}

/** Split a colour function's arguments on commas, spaces, and the alpha slash. */
const argumentsOf = (body: string): readonly string[] =>
  body
    .replace('/', ' ')
    .split(/[\s,]+/)
    .filter((part) => part.length > 0)

/** Gamma-encoded sRGB hex → linear-light sRGB. */
const linearFromHex = (hex: string): LinearRgb => {
  const expanded = HEX_3.test(hex)
    ? `#${[...hex.slice(1)].map((digit) => `${digit}${digit}`).join('')}`
    : hex
  const [r, g, b] = [1, 3, 5].map((offset) =>
    linearise(Number.parseInt(expanded.slice(offset, offset + 2), 16) / 255)
  )
  return [r ?? 0, g ?? 0, b ?? 0]
}

/**
 * Oklch → linear-light sRGB, via Oklab and the LMS cone space.
 *
 * The matrices are Björn Ottosson's published Oklab constants. The result is
 * ALREADY linear — there is deliberately no `linearise` call on this path.
 */
const oklchToLinear = (parts: readonly string[]): LinearRgb => {
  const lightness = numberAt(parts, 0, 1)
  const chroma = numberAt(parts, 1, 0.4)
  const hue = (numberAt(parts, 2, 360) * Math.PI) / 180
  if (Number.isNaN(lightness) || Number.isNaN(chroma) || Number.isNaN(hue)) {
    return [Number.NaN, Number.NaN, Number.NaN]
  }

  const a = chroma * Math.cos(hue)
  const b = chroma * Math.sin(hue)

  const long = (lightness + 0.396_337_777_4 * a + 0.215_803_757_3 * b) ** 3
  const medium = (lightness - 0.105_561_345_8 * a - 0.063_854_172_8 * b) ** 3
  const short = (lightness - 0.089_484_177_5 * a - 1.291_485_548 * b) ** 3

  return [
    4.076_741_662_1 * long - 3.307_711_591_3 * medium + 0.230_969_929_2 * short,
    -1.268_438_004_6 * long + 2.609_757_401_1 * medium - 0.341_319_396_5 * short,
    -0.004_196_086_3 * long - 0.703_418_614_7 * medium + 1.707_614_701 * short,
  ]
}

/**
 * The CLAMPED Oklch conversion — what a contrast measurement needs.
 *
 * Clamping is correct here and wrong one function down. A ratio against a colour
 * sRGB cannot hold is still worth approximating, because the alternative is
 * refusing to grade a palette at all; a HEX for that colour is not, because a
 * clamped hex is a different colour presented as an equivalence. The split is
 * the whole reason {@link oklchToLinear} returns raw channels.
 */
const linearFromOklch = (parts: readonly string[]): LinearRgb => {
  const [r, g, b] = oklchToLinear(parts).map(clamp01)
  return [r ?? Number.NaN, g ?? Number.NaN, b ?? Number.NaN]
}

/** `rgb(107 127 94)` / `rgba(107, 127, 94, 0.5)` → linear-light sRGB. */
const linearFromRgb = (parts: readonly string[]): LinearRgb => {
  const channels = [0, 1, 2].map((index) => numberAt(parts, index, 255) / 255)
  const [r, g, b] = channels.map((channel) =>
    Number.isNaN(channel) ? Number.NaN : linearise(clamp01(channel))
  )
  return [r ?? Number.NaN, g ?? Number.NaN, b ?? Number.NaN]
}

/** One HSL channel of the published HSL → sRGB conversion, gamma-encoded, 0–1. */
const hslChannel = (n: number, hue: number, saturation: number, lightness: number): number => {
  const k = (n + hue / 30) % 12
  const a = saturation * Math.min(lightness, 1 - lightness)
  return lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
}

/**
 * `hsl(210 40% 50%)` / `hsla(210, 40%, 50%, 0.5)` → linear-light sRGB.
 *
 * HSL is a re-parametrisation of gamma-encoded sRGB, so it goes through the
 * same transfer function as hex and `rgb()`. A bare saturation or lightness
 * number is read as a percentage, the way CSS Color 4 reads one.
 */
const linearFromHsl = (parts: readonly string[]): LinearRgb => {
  const hue = ((Number.parseFloat(parts[0] ?? '') % 360) + 360) % 360
  const [saturation, lightness] = [1, 2].map((index) => Number.parseFloat(parts[index] ?? '') / 100)
  if ([hue, saturation, lightness].some((part) => part === undefined || Number.isNaN(part))) {
    return [Number.NaN, Number.NaN, Number.NaN]
  }
  const [r, g, b] = [0, 8, 4].map((n) =>
    linearise(clamp01(hslChannel(n, hue, clamp01(saturation ?? 0), clamp01(lightness ?? 0))))
  )
  return [r ?? Number.NaN, g ?? Number.NaN, b ?? Number.NaN]
}

/**
 * Any supported CSS colour string → linear-light sRGB.
 *
 * `undefined` for anything not understood — see the module note on why that is
 * the point rather than a limitation.
 */
const COLOR_SPACES: Readonly<Record<string, (parts: readonly string[]) => LinearRgb>> = {
  oklch: linearFromOklch,
  rgb: linearFromRgb,
  rgba: linearFromRgb,
  hsl: linearFromHsl,
  hsla: linearFromHsl,
}

/** A functional colour notation, or `undefined` for a space this cannot read. */
const fromFunctional = (trimmed: string): LinearRgb | undefined => {
  const functional = FUNCTIONAL.exec(trimmed)
  if (functional === null) return undefined
  const parse = COLOR_SPACES[(functional[1] ?? '').toLowerCase()]
  return parse === undefined ? undefined : parse(argumentsOf(functional[2] ?? ''))
}

const toLinearRgb = (value: string): LinearRgb | undefined => {
  const trimmed = value.trim()
  if (trimmed.length === 0) return undefined

  const keyword = KEYWORDS[trimmed.toLowerCase()]
  if (keyword !== undefined) return linearFromHex(keyword)
  if (HEX_6.test(trimmed) || HEX_3.test(trimmed)) return linearFromHex(trimmed)

  const linear = fromFunctional(trimmed)
  if (linear === undefined) return undefined
  return linear.some((channel) => Number.isNaN(channel)) ? undefined : linear
}

/** WCAG relative luminance, over channels that are ALREADY linear-light. */
const luminanceOfLinear = ([r, g, b]: LinearRgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b

/**
 * The WCAG 2.x contrast ratio between two CSS colours, and its grade.
 *
 * Graded at NORMAL body-text size by {@link contrastLevelOf} (`wcag-levels.ts`).
 *
 * @param foreground - the ink, in hex, `rgb()`, `hsl()`, `oklch()`, or `white`/`black`.
 * @param background - the ground it sits on, in the same forms.
 * @returns the measurement, or `undefined` if either colour is not understood.
 */
export const measureContrast = (
  foreground: string,
  background: string
): ContrastMeasurement | undefined => {
  const raw = contrastRatio(foreground, background)
  if (raw === undefined) return undefined
  const ratio = Math.round(raw * 100) / 100
  return { ratio, level: contrastLevelOf(ratio) }
}

/** The UNROUNDED ratio, for a threshold: WCAG does not round, so 4.497 (a "4.5" badge) fails AA. */
export const contrastRatio = (foreground: string, background: string): number | undefined => {
  const ink = toLinearRgb(foreground)
  const ground = toLinearRgb(background)
  if (ink === undefined || ground === undefined) return undefined
  const [a, b] = [luminanceOfLinear(ink), luminanceOfLinear(ground)]
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/**
 * A colour's alpha, 0–1 (`undefined` when not understood). Every ratio here
 * reads a colour as opaque, so a caller that must not grade a translucent pair asks first.
 */
export const alphaOf = (value: string): number | undefined => {
  const trimmed = value.trim()
  if (trimmed.toLowerCase() === 'transparent') return 0
  if (toLinearRgb(trimmed) === undefined) return undefined
  const functional = FUNCTIONAL.exec(trimmed)
  const parts = functional === null ? [] : argumentsOf(functional[2] ?? '')
  return parts[3] === undefined ? 1 : clamp01(numberAt(parts, 3, 1))
}

/** The badge text an operator reads: `19.07:1 AA`. */
export const formatContrast = (measurement: ContrastMeasurement): string =>
  `${measurement.ratio.toFixed(2)}:1 ${measurement.level === 'fail' ? 'fails AA' : measurement.level}`

/**
 * How far outside 0–1 a linear channel may sit and still be called in-gamut.
 *
 * A colour on the exact sRGB boundary lands a hair either side of it after the
 * matrix multiply, and refusing a hex for `oklch(0.985 0 0)` on a rounding
 * artefact would be worse than useless. Wide enough to absorb that and far
 * narrower than any real excursion — the out-of-gamut green this exists to
 * catch overshoots by 0.28 and 0.065 on two channels.
 */
const GAMUT_EPSILON = 0.000_001

/** Linear-light channel → the gamma-encoded byte sRGB writes it as. */
const encodeChannel = (channel: number): number => {
  const clamped = clamp01(channel)
  const encoded = clamped <= 0.003_130_8 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055
  return Math.round(encoded * 255)
}

/**
 * The `#RRGGBB` a colour spells, or `undefined` when sRGB cannot hold it.
 *
 * ─── THE `undefined` IS THE FEATURE ────────────────────────────────────────
 *
 * Oklch names colours outside the sRGB gamut, and the obvious implementation —
 * clamp, then format — prints a pure green beside a declared colour that is not
 * that green. Well-formed, confident and wrong, which is the class the design
 * console exists to remove. So the gamut test runs on the UNCLAMPED channels,
 * before any encoding, and a caller that gets `undefined` is expected to say
 * there is no faithful hex rather than to show one anyway.
 *
 * ─── AND WHY IT LIVES HERE RATHER THAN IN A NEW MODULE ─────────────────────
 *
 * This file already goes Oklch → Oklab → LMS → linear sRGB on every contrast
 * measurement. What was missing is the RETURN path: one transfer function and
 * byte formatting. A second module would have carried a second copy of the
 * Ottosson matrices, which is the drift this whole surface is built to prevent.
 *
 * Upper-case, because the case is a decision rather than a detail: the approved
 * console artifact prints `#FAFAFA`, and a hex an operator copies out of the
 * console into a stylesheet beside Sovrium's own should not arrive in a third
 * spelling.
 *
 * @param value - any notation {@link measureContrast} understands.
 */
export const srgbHex = (value: string): string | undefined => {
  const trimmed = value.trim()
  const functional = FUNCTIONAL.exec(trimmed)
  const linear =
    functional !== null && (functional[1] ?? '').toLowerCase() === 'oklch'
      ? oklchToLinear(argumentsOf(functional[2] ?? ''))
      : toLinearRgb(trimmed)

  if (linear === undefined || linear.some((channel) => Number.isNaN(channel))) return undefined
  if (linear.some((channel) => channel < -GAMUT_EPSILON || channel > 1 + GAMUT_EPSILON)) {
    return undefined
  }

  return `#${linear
    .map((channel) => encodeChannel(channel).toString(16).padStart(2, '0'))
    .join('')}`.toUpperCase()
}

/** One byte of a `#RRGGBB` string, read at `offset`. */
const byteAt = (hex: string, offset: number): number =>
  Number.parseInt(hex.slice(offset, offset + 2), 16)

/**
 * The `#RRGGBB` a browser paints when `ink` is laid over `ground` at `alpha`
 * (0–1): what a translucent tint such as a 5 % highlight band looks like.
 *
 * Composited channel by channel in GAMMA-ENCODED sRGB, because that is where a
 * browser blends a translucent fill with what is under it; blending the linear
 * values would give a lighter tint than the one on screen. `undefined` when
 * either colour has no faithful sRGB hex ({@link srgbHex}).
 */
export const overlayColor = (ground: string, ink: string, alpha: number): string | undefined => {
  const [base, top] = [srgbHex(ground), srgbHex(ink)]
  if (base === undefined || top === undefined) return undefined
  return `#${[1, 3, 5]
    .map((offset) =>
      Math.round(byteAt(base, offset) * (1 - alpha) + byteAt(top, offset) * alpha)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`.toUpperCase()
}

/** A colour in Oklch: lightness 0–1, chroma, hue in degrees. */
export interface OklchColour {
  readonly l: number
  readonly c: number
  readonly h: number
}

/** Linear-light sRGB → Oklch, through Ottosson's LMS and Oklab matrices. */
const oklchFromLinear = ([r, g, b]: LinearRgb): OklchColour => {
  const long = Math.cbrt(0.412_221_470_8 * r + 0.536_332_536_3 * g + 0.051_445_992_9 * b)
  const medium = Math.cbrt(0.211_903_498_2 * r + 0.680_699_545_1 * g + 0.107_396_956_6 * b)
  const short = Math.cbrt(0.088_302_461_9 * r + 0.281_718_837_6 * g + 0.629_978_700_5 * b)
  const l = 0.210_454_255_3 * long + 0.793_617_785 * medium - 0.004_072_046_8 * short
  const a = 1.977_998_495_1 * long - 2.428_592_205 * medium + 0.450_593_709_9 * short
  const bAxis = 0.025_904_037_1 * long + 0.782_771_766_2 * medium - 0.808_675_766 * short
  const c = Math.hypot(a, bAxis)
  const h = c < 0.0001 ? 0 : ((((Math.atan2(bAxis, a) * 180) / Math.PI) % 360) + 360) % 360
  return { l, c, h }
}

/**
 * Any colour {@link measureContrast} understands, in Oklch — what a derivation
 * that moves a colour's LIGHTNESS while keeping its hue works in.
 *
 * An `oklch()` value is read as written rather than round-tripped through sRGB,
 * so a wide-gamut colour keeps the chroma its author gave it. `undefined` for
 * anything not understood, on this module's terms.
 */
export const oklchOf = (value: string): OklchColour | undefined => {
  const trimmed = value.trim()
  const functional = FUNCTIONAL.exec(trimmed)
  if (functional !== null && (functional[1] ?? '').toLowerCase() === 'oklch') {
    const parts = argumentsOf(functional[2] ?? '')
    const [l, c, h] = [numberAt(parts, 0, 1), numberAt(parts, 1, 0.4), numberAt(parts, 2, 360)]
    return [l, c, h].some((part) => Number.isNaN(part)) ? undefined : { l, c, h }
  }
  const linear = toLinearRgb(trimmed)
  return linear === undefined ? undefined : oklchFromLinear(linear)
}
