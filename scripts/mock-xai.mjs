#!/usr/bin/env node
// A local stand-in for the xAI Responses API, for demos and tests without a key.
// It speaks the same wire shape fucorytweetlang sends and reads: POST /v1/responses
// with text.format = json_schema, answered with an output_text item whose text is
// JSON matching the requested schema. The "model" is a few string templates, so
// what it proves is the plumbing, not the writing.
//
//   node scripts/mock-xai.mjs 4100
//   XAI_API_KEY=mock XAI_BASE_URL=http://localhost:4100/v1 fucorytweetlang draft "..."
import { createServer } from "node:http"

const port = Number(process.argv[2] ?? 4100)

const firstSentence = (text) => text.split(/(?<=[.!?])\s+/)[0]?.replace(/[.!?]+$/, "") ?? text
const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1)

const drafts = (thought, posts) => {
  const idea = lower(firstSentence(thought))
  const thread = posts > 1
  const single = (text) => (thread ? [text, "the first version took 3 weeks. the second took an afternoon, because the first one taught us what to delete.", "we measured before and after. 40% faster. 38 of those points were one cache.", "the lesson is boring and true: delete the clever thing first."].slice(0, posts) : [text])
  return {
    candidates: [
      { angle: "plain", posts: single(`${idea}. we measured it: 3 weeks of work, 40% faster, 38 points from deleting one cache.`) },
      { angle: "slop", posts: single(`Here's the thing: it's not about ${idea} — it's about trust. Let that sink in. #buildinpublic`) },
      { angle: "confession", posts: single(`${idea}. every dsl is a confession about what the team couldn't agree on in plain code.`) },
      { angle: "bait", posts: single(`${idea}. agree? RT if you've been there.`) }
    ]
  }
}

const score = (candidate) => {
  const plain = !/here's the thing|agree\?|#/i.test(candidate)
  const overall = plain ? (/\d/.test(candidate) ? 4 : 3) : 1
  return {
    scores: [
      { dimension: "specificity", score: /\d/.test(candidate) ? 4 : 2, note: /\d/.test(candidate) ? "numbers a stranger could check" : "no concrete anchor" },
      { dimension: "hook", score: plain ? 4 : 1, note: plain ? "the claim is the first clause" : "label before the point" },
      { dimension: "insight", score: 4, note: "a reversal a practitioner recognises" },
      { dimension: "voice", score: plain ? 4 : 1, note: plain ? "matches the examples" : "brand register" },
      { dimension: "clarity", score: 4, note: "one idea" },
      { dimension: "slop", score: plain ? 1 : 5, note: plain ? "no tells" : "contrast construction, em dash, hashtag" },
      { dimension: "overall", score: overall, note: overall >= 4 ? "would post as is" : "revise" }
    ],
    verdict: overall >= 4 ? "publish" : "revise",
    strongestLine: firstSentence(candidate),
    fix: overall >= 4 ? "" : "add the number that made you believe it"
  }
}

const rewrite = (posts) => posts.map((post) => post.replace(/\. we measured it:/, ". measured:").replace(/^the lesson is boring and true: /, ""))

const voice = () => ({
  about: "Builds compilers and developer tools and posts the numbers: what got faster, what got deleted, what broke.",
  soundsLike: "lowercase, dry, one claim per post, the measurement in the same breath as the opinion",
  never: ["hashtags", "emoji", "announcement voice", "questions to the audience", "exclamation marks", "threads with numbered markers"]
})

const answer = (body) => {
  const schemaName = body?.text?.format?.name
  const user = body?.input?.find?.((item) => item.role === "user")?.content ?? ""
  if (schemaName === "drafts") {
    const thought = user.match(/Thought: (.*)/)?.[1] ?? "something true"
    const posts = Number(user.match(/thread of (\d+) posts/)?.[1] ?? body?.input?.[0]?.content?.match(/thread of (\d+) posts/)?.[1] ?? 1)
    return drafts(thought, posts)
  }
  if (schemaName === "scorecard") return score(user.split("Candidate:\n")[1] ?? user)
  if (schemaName === "rewrite") {
    const text = user.split("Candidate:\n")[1]?.split("\n\nEditor's fix")[0] ?? ""
    return { angle: "plain", posts: rewrite(text.split("\n\n").filter(Boolean)) }
  }
  if (schemaName === "voice") return voice()
  return { error: `unknown schema ${schemaName}` }
}

createServer((request, response) => {
  let raw = ""
  request.on("data", (chunk) => (raw += chunk))
  request.on("end", () => {
    if (request.method !== "POST" || !request.url?.endsWith("/responses")) {
      response.writeHead(404, { "content-type": "application/json" })
      return response.end(JSON.stringify({ error: "mock-xai only serves POST /v1/responses" }))
    }
    if (!request.headers.authorization?.startsWith("Bearer ")) {
      response.writeHead(401, { "content-type": "application/json" })
      return response.end(JSON.stringify({ error: "missing bearer token" }))
    }
    let body
    try { body = JSON.parse(raw) } catch { response.writeHead(400); return response.end("{}") }
    const text = JSON.stringify(answer(body))
    const payload = {
      id: `resp_mock_${Date.now()}`,
      model: body.model,
      output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text }] }],
      citations: [],
      usage: { input_tokens: 0, output_tokens: 0 }
    }
    console.log(`${new Date().toISOString()} ${body.model} ${body.text?.format?.name} ${body.tools ? "tools=" + body.tools.map((t) => t.type).join(",") : ""}`)
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify(payload))
  })
}).listen(port, () => console.log(`mock xAI Responses API on http://localhost:${port}/v1 (set XAI_API_KEY=mock XAI_BASE_URL=http://localhost:${port}/v1)`))
