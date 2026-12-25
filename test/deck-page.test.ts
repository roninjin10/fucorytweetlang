import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

// Static checks on the deck page. The page has no build step, so its colour
// tokens and its markup are read straight from deck.html.

const html = readFileSync(new URL("../src/deck/deck.html", import.meta.url), "utf8")

const token = (name: string) => {
  const value = new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(html)?.[1]
  if (value === undefined) throw new Error(`deck.html defines no --${name} colour`)
  return value
}

const luminance = (hex: string) => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(token(a)), luminance(token(b))]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

describe("deck page", () => {
  const surfaces = ["bg", "panel", "panel-2", "chip"]
  const inks = ["text", "muted", "ok", "warn", "bad"]
  it.each(surfaces.flatMap((surface) => inks.map((ink) => [ink, surface] as const)))(
    "%s text on %s meets WCAG AA",
    (ink, surface) => {
      expect(contrast(ink, surface)).toBeGreaterThanOrEqual(4.5)
    },
  )

  it("keeps primary button labels readable at rest and on hover", () => {
    expect(contrast("on-accent", "accent")).toBeGreaterThanOrEqual(4.5)
    expect(contrast("on-accent", "accent-hover")).toBeGreaterThanOrEqual(4.5)
  })

  it.each(["bg", "panel", "panel-2"])("draws field borders and focus rings visibly on %s", (surface) => {
    expect(contrast("field-line", surface)).toBeGreaterThanOrEqual(3)
    expect(contrast("accent", surface)).toBeGreaterThanOrEqual(3)
  })

  it("names every text field for assistive technology", () => {
    const labelled = new Set([...html.matchAll(/<label for="([^"]+)"/g)].map((match) => match[1]))
    const fields = [...html.matchAll(/<(?:input|textarea|select)\b[^>]*>/g)].map((match) => match[0])
      .filter((tag) => !/type="(?:checkbox|file)"/.test(tag))
    expect(fields.length).toBeGreaterThan(0)
    const unnamed = fields.filter((tag) =>
      !tag.includes("aria-label=") && !labelled.has(/id="([^"]+)"/.exec(tag)?.[1] ?? "")
    )
    expect(unnamed).toEqual([])
  })

  it("animates only when the reader has not asked for reduced motion", () => {
    const outside = html.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n {2}\}/, "")
    expect(outside).not.toMatch(/\b(?:transition|animation):/)
  })
})
