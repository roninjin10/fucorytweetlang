import assert from "node:assert/strict"
import { chromium } from "playwright-core"
import { mkdirSync } from "node:fs"

const out = process.argv[2]
const archive = process.argv[3]
if (!out || !archive) {
  console.error("usage: node deck.mjs <output-dir> <path/to/tweets.js>")
  process.exit(64)
}
const deckUrl = process.env.DECK_URL ?? "http://127.0.0.1:4048/"
const executablePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary"
mkdirSync(out, { recursive: true })
const browser = await chromium.launch({ executablePath, headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: out, size: { width: 1440, height: 900 } }, colorScheme: "dark" })
const page = await context.newPage()
const pause = (ms) => page.waitForTimeout(ms)
const shot = (name) => page.screenshot({ path: `${out}/${name}.png` })
const toastGone = () => page.waitForFunction(() => !document.getElementById("toast").classList.contains("show"), null, { timeout: 15000 }).catch(() => {})

try {
await page.goto(deckUrl)
await page.waitForSelector("#status:not(:empty)")
await pause(1200)
await shot("01-empty-deck")

await page.setViewportSize({ width: 360, height: 720 })
const toggle = page.getByRole("button", { name: "Agent", exact: true })
await toggle.click()
assert.equal(await toggle.getAttribute("aria-expanded"), "true")
assert.equal(await page.evaluate(() => document.activeElement.id), "voiceName")
assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
await page.keyboard.press("Escape")
assert.equal(await toggle.getAttribute("aria-expanded"), "false")
assert.equal(await page.evaluate(() => document.activeElement.id), "toggleAgent")
await page.setViewportSize({ width: 1440, height: 900 })

// import the archive through the file picker
const chooser = page.waitForEvent("filechooser")
await page.click("#importArchive")
await (await chooser).setFiles(archive)
await page.waitForSelector("#corpus .card")
await pause(1500)
await shot("02-archive-imported")

// derive the voice from the corpus (mock model), open the agent panel to show it
await page.click("#toggleAgent")
await pause(600)
await page.click("#deriveVoice")
await page.waitForFunction(() => document.getElementById("voiceAbout").value.includes("compilers"), null, { timeout: 20000 })
await pause(1500)
await shot("03-voice-derived")

// a thought, composed
await page.fill("#thoughtText", "parking lots are the only place where everyone agrees the lines are the law")
await page.fill("#thoughtContext", "conventions beat enforcement")
await page.click("#addAndCompose")
await page.waitForSelector("#drafts .card .chips .chip.good", { timeout: 30000 })
await pause(2000)
await shot("04-draft-scored")

// edit a prompt template, save, regenerate
await page.fill("#promptDraft", (await page.inputValue("#promptDraft")) + "\n\nEnd every post on the measurement.")
await page.click("#savePrompts")
await toastGone()
await page.click("#drafts .card .regen")
await page.waitForFunction(() => document.querySelectorAll("#drafts .card").length >= 2, null, { timeout: 30000 })
await pause(1500)
await shot("05-regenerated-after-prompt-edit")

// a thread
await page.click("#thoughts .card .composeThread")
await page.waitForFunction(() => document.querySelectorAll("#drafts .card").length >= 3, null, { timeout: 30000 })
await pause(1200)

// schedule the top draft for tuesday 9am pacific
await page.fill("#drafts .card .at", "2026-12-02 09:00 America/Los_Angeles")
await page.click("#drafts .card .schedule")
await page.waitForSelector("#schedule .card")
await pause(1500)
await shot("06-scheduled")

// close the panel, add a post that is already due, publish it (dry run)
await page.click("#toggleAgent")
await page.evaluate(async () => {
  const r = await fetch("/api/thoughts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "we made the build 40% faster by deleting the build cache" }) })
  const t = await r.json()
  const c = await (await fetch("/api/compose", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ thoughtId: t.id }) })).json()
  await fetch(`/api/drafts/${c.id}/schedule`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ at: "2026-11-01T09:00:00Z" }) })
})
await page.reload()
await page.waitForSelector("#schedule .card")
await pause(1200)
await page.click("#publishDue")
await page.waitForFunction(() => [...document.querySelectorAll("#schedule .card .meta span")].some((s) => s.textContent === "posted"), null, { timeout: 20000 })
await pause(2500)
await shot("07-published-dry-run")
console.log("done")
} finally {
  await context.close()
  await browser.close()
}
