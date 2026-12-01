# Why the rules are what they are

The linter, the judge prompt and the SKILL.md rules come from the research below, gathered in November 2026. Primary sources are preferred: the open-sourced X ranking code, the authors' own essays and posts, and large-sample studies. Vendor blog posts are used only for a specific claim found nowhere else and are marked as weaker.

## What X rewards and punishes

The January 2026 open-sourcing of the Grok-based recommendation pipeline ([xai-org/x-algorithm](https://github.com/xai-org/x-algorithm)) gives the score as a weighted sum of predicted actions. The default weights in [home-mixer/params/param.rs](https://raw.githubusercontent.com/xai-org/x-algorithm/main/home-mixer/params/param.rs) (synced 2026-11-24):

| Action | Weight |
| --- | --- |
| Share via copy link | 20.0 |
| Reply, quote, share via DM | 5.0 |
| Follow author | 4.0 |
| Repost | 1.0 |
| Favorite | 0.708 |
| Click-dwell time | 0.385 |
| Open link | 0.2 |
| Not dwelled | -0.02 |
| Block author | -31.2 |
| Not interested | -53.07 |
| Mute author | -58.8 |
| Report | -234.0 |

One "not interested" erases about 75 likes. Being copy-linked to someone is worth about 28 likes. The October 2026 updates train retrieval to surface posts "people read all the way through". Posts older than 48 hours are dropped from the home feed.

Consequences in the tool:

- The judge's `insight` and the "would someone DM this to a colleague" framing target the two heaviest positive actions.
- Dunking, outrage and rage bait are the fastest route to mutes and reports, so the judge's `voice` dimension and the `slop` rule penalise them and the prompts forbid them.
- Engagement solicitation is now ranked down by Grok itself (Nikita Bier, X head of product, March 2026: [post](https://x.com/nikitabier/status/2034668641304895664)) and repeat offenders are removed from the creator program ([Social Media Today, July 2026](https://socialmediatoday.com/news/x-updates-its-engagement-bait-detection/825495)). The `engagement-bait` lint rule is an error.
- Links: X says there is no code that deboosts links ([Bier, October 2025](https://x.com/nikitabier/status/1980042761819828393)), and the weights agree (open link 0.2 versus reply 5.0). Buffer's 18.8M-post study still finds link posts from non-Premium accounts at a 0% median engagement and Premium link posts at roughly a third of text posts ([Buffer](https://buffer.com/resources/links-on-x/)). The X API also bills a post containing a URL at $0.20 against $0.015 for one without. The `link-in-body` rule is a warning: put the link in the first reply.
- Format: Buffer's 2025 medians put text posts above image, video and link posts ([State of Social 2026](https://buffer.com/resources/state-of-social-media-engagement/)). Attach an image only when it is the evidence.
- Timing: 9 a.m. Tuesday is the best hour across 8.7M posts; Tuesday to Thursday beat the weekend; 6 to 11 p.m. is worst ([Buffer](https://buffer.com/resources/best-time-to-post-on-twitter/)). The example schedules use Tuesday 09:00 Pacific.

## The machine tells

Wikipedia's editor-maintained [Signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) is the most carefully sourced list. It names the vocabulary ("delve", "tapestry", "testament", "landscape", "pivotal", "crucial", "robust", "meticulously", "showcase", "underscore", "fostering", "leverage", "multifaceted"), the constructions (negative parallelism "it's not X, it's Y", "not only X but Y", the rule of three, trailing "-ing" significance clauses, "it's important to note", summarising closers like "stands as a testament"), the register (sycophancy, vague attributions such as "experts argue" and "studies show"), and the typography (em dashes, curly quotes, emoji bullets, markdown artifacts). Paul Graham's April 2024 post on "delve" as a ChatGPT tell is the origin of the vocabulary list in public discussion.

A 500-post analysis of AI-flagged LinkedIn posts ([Adrian Vega, dev.to](https://dev.to/adrianvegaresearch/i-analyzed-500-ai-generated-linkedin-posts-heres-what-they-all-have-in-common-2h36); directional, not rigorous) found "here's the thing" at 34x normal frequency, "let that sink in" at 28x, "read that again" at 22x, "game-changer" at 19x, "it's not about X, it's about Y" at 17x, and the one-sentence-per-paragraph layout in 91% of flagged posts. Posts that scored high on its AI-polish scale had a quarter of the engagement of posts that scored low.

These feed `SLOP_PHRASES`, `SLOP_WORDS`, the `contrast-cliche`, `trailing-participle`, `rule-of-three`, `breathing-layout`, `curly-quotes`, `markdown` and `em-dash` rules. Em dashes are an error rather than a warning because Sam Altman's November 2025 acknowledgement that ChatGPT would finally stop using them made the mark a public joke.

Hashtags: Elon Musk, December 2024: "Please stop using hashtags. The system doesn't need them anymore and they look ugly." Banned from ads in June 2025. The `hashtag` rule is an error.

## What strong posts do

- **Hook first.** Nicolas Cole: "Your first sentence has only one job: to get the reader to read the second one", and the growth came "when I put 'the point' in the first sentence". Dickie Bush: the hook is the most important part. The judge's `hook` dimension and the `throat-clearing` rule.
- **One idea.** David Perell's "shiny dime", the smallest viable idea; Visakan Veerasamy's tweet as a "unit of consideration". The `clarity` dimension.
- **Specificity.** Dan Luu: examples pin ideas down so they can be examined. Julian Shapiro: examples make abstract ideas specific. Bush: "people love seeing big numbers". The `specificity` dimension, gated at 4 by default.
- **Earned, strong claims.** Paul Graham, [How to Write Usefully](https://paulgraham.com/useful.html): claims "as strong as they can be made without becoming false", novelty from topics you have thought about a lot. The judge forbids "experts say" and rewards first-person evidence.
- **Spoken register.** Paul Graham, [Write Like You Talk](https://paulgraham.com/talk.html): "Is this the way I'd say this if I were talking to a friend?" Shaan Puri: simple words, shorter the better; writing transfers emotion, not information. The `voice` dimension and `SLOP_WORDS`.
- **End strong, invite replies without asking.** Visakan: "a good tweet is one that invites interesting replies". Kevin Simler asks questions only when people will want to read each other's answers. The `question-ending` rule and the judge's ending check.
- **Threads of 3 to 7.** Visakan: good threads run 3 to 7 units, rarely past 12. Hootsuite's small experiment found long posts and threads within a few percent of each other; the content matters more than the format. The thread prompt asks for a first post that stands alone and one concrete support per later post.

## The judge rubric

Seven dimensions, 1 to 5. `slop` is inverted: 1 is clean, 5 is unmistakably generated. `overall` is a publish judgement, not an average: 4 means the author would post it as is.

| Dimension | 5 | 1 |
| --- | --- | --- |
| specificity | two or more concrete anchors a stranger could check | all abstractions |
| hook | the first clause is the point and is quotable alone | preamble or label before the point |
| insight | a reader who thinks about this a lot is surprised | said a million times |
| voice | indistinguishable from the examples, earned first-person claim | brand account or model register |
| clarity | one idea, no removable word | two ideas or padding |
| slop | no machine tells | three or more tells |
| overall | the best thing the author posted this month | kill it |

The default gate: specificity >= 4, hook >= 4, slop <= 1, overall >= 4. A `rubric` declaration replaces it.

## The platform facts the tool is built on

From the X API documentation at docs.x.com (verified November 2026): posting is `POST /2/tweets` with OAuth 2.0 user context (`tweet.read tweet.write users.read offline.access`); access tokens last two hours and refresh tokens rotate; there is no scheduling endpoint, so fucorytweetlang keeps the queue itself; a thread is a chain of self-replies, which self-serve tiers still allow, while replies to other people's posts (since February 2026) and quote posts (Enterprise only since April 2026) do not; a post costs $0.015 and a post with a URL $0.20 on the pay-per-use tier; the per-user limit is 100 posts per 15 minutes. Character counting follows twitter-text config v3: most Latin code points weigh 1, everything else 2, every URL 23, every emoji 2, limit 280 (25,000 for Premium long posts). `src/runtime/Length.vibe` implements that.

From the xAI documentation at docs.grok.com (verified November 2026): the Responses API at `https://api.x.ai/v1/responses` is the recommended endpoint; `grok-4.7` is the flagship and `grok-4.3` the cheap fast model; structured outputs take a JSON schema under `text.format`; the `x_search` server-side tool lets the model read X while it works, which is why Grok is the default model here.
