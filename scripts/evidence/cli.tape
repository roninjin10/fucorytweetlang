Output docs/evidence/cli.gif
Set Shell bash
Set FontSize 15
Set Width 1280
Set Height 760
Set Theme "Catppuccin Mocha"
Set TypingSpeed 20ms
Set Padding 16
Env XAI_API_KEY "mock"
Env XAI_BASE_URL "http://localhost:4100/v1"
Env FUCORY_STORE "/tmp/fucory-evidence/schedule.json"
Hide
Type "clear"
Enter
Show
Type `# fucorytweetlang: the anti-slop linter`
Enter
Type `fucorytweetlang lint "Here's the thing: it's not about speed — it's about trust. Let that sink in. #ai Agree?"`
Enter
Sleep 2.5s
Type `fucorytweetlang lint "spent 3 weeks making the compiler 40% faster. 38 of those points came from deleting one cache."`
Enter
Sleep 2s
Type "clear"
Enter
Type `# a .tweet program lowers to vibelang, line for line`
Enter
Type `fucorytweetlang compile examples/launch-thread.tweet --runtime ../../src/index.vibe && sed -n '18,24p' .fucory/build/launch-thread.vibe | cut -c1-150`
Enter
Sleep 4s
Type "clear"
Enter
Type `# shower thought in, scored post out (model: a local mock of the xAI Responses API)`
Enter
Type `fucorytweetlang draft "parking lots are the only place where everyone agrees the lines are the law" --variants 4 --store $FUCORY_STORE`
Enter
Sleep 4s
Type "clear"
Enter
Type `# run a .tweet program: compose the thread, enqueue its schedule declaration`
Enter
Type `fucorytweetlang run examples/launch-thread.tweet --runtime ../../src/index.vibe --schedule --store $FUCORY_STORE 2>&1 | tail -12`
Enter
Sleep 8s
Type `fucorytweetlang schedule list --store $FUCORY_STORE`
Enter
Sleep 2s
Type `fucorytweetlang schedule add --at "2026-11-01 09:00 UTC" --store $FUCORY_STORE "a post whose time has already come" && fucorytweetlang publish-due --store $FUCORY_STORE`
Enter
Sleep 4s
