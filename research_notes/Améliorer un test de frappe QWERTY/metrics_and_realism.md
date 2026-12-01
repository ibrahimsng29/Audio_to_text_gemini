# Typing-test metrics and realistic on-screen QWERTY keyboard (single-page HTML/JS, no backend)

Research method note: Monkeytype findings come from reading its source directly (shallow clone of `monkeytypegame/monkeytype`, commit `0df7e59cd330146f20e4b019720ef0550f91ae8c`, committed 2026-11-30). MDN, w3.org, developer.chrome.com and speedtypingonline.com could not be fetched from this research environment (blocked by the network allowlist); for those, findings rest on search-result summaries of those pages and are marked as such.

MT = `https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c` (prefix for the source links below).

## 1. Exact metric formulas (WPM, raw, accuracy, consistency, burst, net/gross, CPM/KPM)

### Takeaway
Monkeytype: `wpm = chars / 5 / (seconds / 60)`. "WPM" counts only characters of **fully correct words, including their correct trailing space**. "Raw" counts every typed char (correct + incorrect + extra). Accuracy is the share of correct keystrokes over all keystrokes, corrected ones included. Consistency is `kogasa(stdDev/mean)` applied to the **per-second raw-WPM series**. The classic "net WPM" (gross minus uncorrected errors per minute) comes from other sites, not Monkeytype.

### Cited Findings
- **Base WPM function**: `calculateWpm(charCount, durationSeconds) { if (durationSeconds <= 0) return 0; return charCount / 5 / (durationSeconds / 60); }`. So one "word" = 5 characters, and the space counts as a character. — [MT frontend/src/ts/utils/numbers.ts L153-159](https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c/frontend/src/ts/utils/numbers.ts#L153)
- **Final result stats** (`getResultStats`):
  - `wpm = roundTo2(calculateWpm(chars.correctWord, duration))`
  - `rawWpm = roundTo2(calculateWpm(chars.allCorrect + chars.incorrect + chars.extra, duration))`
  - `acc = roundTo2(getAccuracy(eventLog).percentage)`
  - `charStats = [correctWord, incorrect, extra, missed]`
  - `consistency = consistencyOf(getBurstHistory(eventLog))`
  - `wpmConsistency = consistencyOf(getWpmHistory(...))`
  - `keyConsistency = consistencyOf(keySpacing)`, with the last spacing dropped because "it is the gap to the test end, not a key"

  — [MT frontend/src/ts/test/engine/events/stats.ts L997-1020](https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c/frontend/src/ts/test/engine/events/stats.ts#L997)
- **Character classification** (`countChars(inputWord, targetWord, creditPartial, committed)`). Target words carry their trailing separator (space), and the comparison runs per index up to `max(input.length, target.length)`:
  - Same char at the index → `allCorrect++`. A matching space on a wrong word is the exception: it counts as `incorrect` if it committed the word, otherwise as `extra`.
  - `correctWord++` for every position only when `inputWord === targetWord`, or when `creditPartial && targetWord.startsWith(inputWord)`. So a single error in a word removes **all** of that word's chars from WPM.
  - No input at the index → `missed++` (only when partial credit is off).
  - Input past the end of the target, or typed where the word-ending space belongs → `extra++`.
  - Otherwise → `incorrect++`.

  — [MT frontend/src/ts/utils/strings.ts L381-439](https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c/frontend/src/ts/utils/strings.ts#L381)
- **Partial last word**: the last (in-progress) word gets partial credit in timed tests, in bailed-out tests, or when requested (`countPartial = isTimed || bailedOut || countPartialLastWord`). — [MT stats.ts getChars ~L490-528](https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c/frontend/src/ts/test/engine/events/stats.ts#L490)
- **Accuracy**: every `input` event carries a `correct` flag. `percentage = correct / (correct + incorrect) * 100`, or `null` if there are no inputs. Keystrokes that are later backspaced still count, so accuracy measures keystroke accuracy, not final-text accuracy. — [MT stats.ts getAccuracy L561-595](https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c/frontend/src/ts/test/engine/events/stats.ts#L561)
- **Consistency (kogasa)**: `kogasa(cov) = 100 * (1 - Math.tanh(cov + cov**3/3 + cov**5/5))`. The doc comment says it maps COV from [0, ∞) to [100, 0) and is "a version of the sigmoid function tanh(x) that is closer to the identity function tanh(arctanh(x)) in [0,1)". `cov = stdDev(values)/mean(values)`, using the **population** stdDev (divide by n). The result is rounded to 2 decimals, and NaN becomes 0. — [MT packages/util/src/numbers.ts](https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c/packages/util/src/numbers.ts); [MT stats.ts consistencyOf L968-972](https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c/frontend/src/ts/test/engine/events/stats.ts#L968)
- **What consistency is computed over**: in the current code, `getBurstHistory` counts `insertText` input events per 1-second timer interval and converts each count to WPM: `Math.round(calculateWpm(kps, intervalSeconds))`. So "consistency" is the CoV of per-second raw WPM, not of per-word bursts. — [MT stats.ts L264-277](https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c/frontend/src/ts/test/engine/events/stats.ts#L264)
- **Per-word burst** (`computeBurst`): it measures from the first keypress of the word (charIndex 0, or composition start) to its last insert keypress. `inputLength` is `+1` when the input does not end in a space or newline, to "account for trigger char (space/newline) on word submit". Then `burst = Math.round(calculateWpm(inputLength, durationSeconds))`, and it returns `Infinity` if the duration is ≤ 0. — [MT stats.ts L355-404](https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c/frontend/src/ts/test/engine/events/stats.ts#L355)
- **Per-second WPM chart history**: `Math.round(calculateWpm(correctWordChars, boundary/1000))`, which is cumulative WPM at each second. The raw history uses `allCorrect + extra + incorrect` cumulatively. — [MT stats.ts ~L709-764 and L780-830](https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c/frontend/src/ts/test/engine/events/stats.ts#L709)
- **Key duration / overlap**: the key hold time is keyup minus keydown, matched by `event.code`. — [MT stats.ts getKeypressDurations](https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c/frontend/src/ts/test/engine/events/stats.ts#L880)
- **Classic net WPM (non-Monkeytype)**:
  - Formula: Net WPM = Gross WPM − (uncorrected errors / minutes), with Gross WPM = (total chars / 5) / minutes.
  - Worked example: 250 words in 5 min with 2 errors → 50 − 0.4 = 49.6.
  - For a 1-minute test, net = gross − errors.

  — [speedtypingonline typing equations](https://speedtypingonline.com/typing-equations) (via search summary); [typingtest.now FAQ](https://typingtest.now/faq/how-is-net-wpm-calculated); [MIT nwpm page](https://www.mit.edu/~jcb/Dvorak/nwpm.html)
- **Other penalty variants**: typing.com has historically used WPM × accuracy. The penalty method varies by site, so scores are not comparable across sites. Academic adjusted-entry-rate formulas exist (Wobbrock). — [typing.com blog](https://www.typing.com/blog/what-is-words-per-minute/); [Wobbrock text-entry chapter](https://faculty.washington.edu/wobbrock/pubs/text-07.pdf) (via search summary)

### Inferences
- **Recommended implementation for a single-page app**:
  - Show **WPM (Monkeytype style, correct-word chars incl. spaces / 5 / min)** and **Raw**.
  - Optionally add a "Net WPM (classic)" = raw − uncorrectedErrors/min, labelled as such.
  - **CPM = chars/min** (= WPM × 5).
  - **KPM** = all keydowns (incl. backspace) per minute.
  - Accuracy = correct keystrokes / total keystrokes.
- **For consistency, follow Monkeytype**:
  1. Bucket `insertText` keystrokes per second.
  2. Convert each bucket to WPM (`count/5*60`).
  3. Compute `cov = popStd/mean`.
  4. Map with `100*(1-tanh(c + c³/3 + c⁵/5))`.
- Store events with `performance.now()` timestamps (an event log) and derive all stats from the log. This mirrors Monkeytype's architecture and makes replay and heatmaps easy.

### Gaps
- Could not open speedtypingonline/typing.com pages directly, so their exact definitions of "uncorrected error" and of space handling are from search summaries.
- Older Monkeytype versions computed consistency over per-word bursts. I did not verify the date of the switch to per-second buckets.

## 2. Anti-cheat / sanity checks and keyboard-layout handling (code vs key, layout emulation)

### Takeaway
Monkeytype's open-source backend ships only a stub anticheat; real validation is closed-source. Its client-side checks are simple: duration consistency, a minimum length, AFK, a WPM/raw ceiling of 350 (420 for 10-word tests), and accuracy ≥ 75%. Layout emulation maps `KeyboardEvent.code` (physical position) to a per-layout table, handling Shift, CapsLock and AltGr.

### Cited Findings
- **Client-side `checkResult` (in order)**:
  1. **`inconsistentDuration`**: a timed test whose duration differs from the Date-based duration by more than 0.1 s.
  2. **`tooShort`**: duration < 1 s; time mode < 15 s; words mode < 10 words; custom < 10 words or < 15 s; zen < 15 s.
  3. **`afk`**: zero keypresses in each of the last 5 seconds.
  4. **`repeated`**: a repeated test.
  5. **`wpm`**: `wpm < 0 || wpm > 350` (or `> 420` for words/10).
  6. **`raw`**: the same ceilings applied to raw WPM.
  7. **`accuracy`**: `acc < 75 || acc > 100` (`< 50` if opted out of leaderboards).

  Invalid results are flagged ("Test invalid - …") and not saved. — [MT frontend/src/ts/test/engine/result-data.ts L64-157](https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c/frontend/src/ts/test/engine/result-data.ts#L97)
- **Backend anticheat stub**: open-source `validateResult` and `validateKeys` simply log "No anticheat module found" and return true. The real module is private. — [MT backend/src/anticheat/index.ts](https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c/backend/src/anticheat/index.ts)
- **AFK time**: AFK seconds are counted as seconds with zero keydown or input events, and are subtracted for "engaged" time. — [MT stats.ts getAfkDuration](https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c/frontend/src/ts/test/engine/events/stats.ts#L830)
- **Layout emulator** (`getCharFromEvent`):
  - It looks up `event.code` in the ordered key codes for the layout type, then indexes into the layout rows (`row1..row5`), where each key is `[normal, shifted, altGr, altGrShifted]`.
  - Capitalisation = `shiftKey`, inverted when CapsLock is on, but only for non-punctuation keys.
  - AltGr is tracked manually from `AltRight`, or from `AltLeft` on Mac.
  - Numpad keys fall back to `event.key`.

  — [MT frontend/src/ts/test/layout-emulator.ts](https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c/frontend/src/ts/test/layout-emulator.ts)
- **`code` vs `key`**: `code` identifies the physical key and "is not affected by the current keyboard layout or modifier state", while `key` is the generated character, which depends on layout and modifiers. `code` values are named after the US-QWERTY position (e.g. `KeyQ` on an AZERTY keyboard produces "a"). — [W3C UI Events code values](https://www.w3.org/TR/uievents-code/); [Mozilla Hacks: Internationalize your keyboard controls](https://hacks.mozilla.org/2017/03/internationalize-your-keyboard-controls/); [Chrome blog: KeyboardEvent keys and codes](https://developer.chrome.com/blog/keyboardevent-keys-codes/) (via search summaries)
- **Deprecation**: `keyCode`/`which` are deprecated, and dead keys have unreliable `keyCode`. One reference shows a dead key as `key: "Dead"`, `keyCode: 229`, `code: "Backquote"`. — [Toptal keycode 229](https://www.toptal.com/developers/keycode/229); [WebKit bug 30652](https://bugs.webkit.org/show_bug.cgi?id=30652)

### Inferences
- **Client sanity checks for a single-page app** (no backend, so these are about honest stats, not security):
  - Ignore or flag tests < 15 s or < 10 words.
  - Flag WPM or raw > 350.
  - Flag accuracy < 75% as low quality rather than hard-invalid.
  - Detect AFK (≥ 5 s idle at the end) and pause or subtract idle time.
  - Reject synthetic events with `event.isTrusted === false` (standard DOM property; not verified in this session).
  - Treat inter-key intervals < ~10 ms sustained over many keys as paste or macro (heuristic, unsourced).
  - Block paste with `beforeinput` `inputType === "insertFromPaste"` or a `paste` listener.
- **QWERTY emulation mode for an AZERTY user**:
  1. On `keydown`, if `code` is in a map such as `{KeyQ:['q','Q'], KeyW:['w','W'], Semicolon:[';',':'], …}`, call `preventDefault()`.
  2. Emit the mapped char (index 1 if `shiftKey` XOR CapsLock-on, the latter from `getModifierState('CapsLock')`).
  3. Highlight the on-screen key by `code` in both modes.
- **"Native layout" mode**: use `event.key` (or `beforeinput.data`) for the char, and still use `code` for the key highlight.
- `navigator.keyboard.getLayoutMap()` (Chromium only; could not verify current support) can label keys with the user's real layout.

### Gaps
- MDN pages (KeyboardEvent.code, Keyboard.getLayoutMap) were unreachable. Browser support for `getLayoutMap` in Firefox/Safari as of 2026 is unverified; it was historically Chromium-only and blocked in cross-origin iframes.
- No public source for Monkeytype's private anticheat heuristics.

## 3. Realistic virtual keyboard rendering (ANSI geometry, finger colours, next-key, bumps, press animation, heatmap)

### Takeaway
ANSI geometry in units (u = one 1×1 key, about 19.05 mm pitch):

| Row | Keys and widths | Total |
|---|---|---|
| Number row | 13×1u + Backspace 2u | 15u |
| Top row | Tab 1.5u, 12×1u, Backslash 1.5u | 15u |
| Home row | Caps 1.75u, 11×1u, Enter 2.25u | 15u |
| Bottom letter row | LShift 2.25u, 10×1u, RShift 2.75u | 15u |
| Space row | 3×1.25u modifiers, Space 6.25u, 4×1.25u modifiers | 15u |

The row stagger falls out of these widths automatically. Finger colouring, next-key highlighting and hand overlays are standard in tutors, but their exact palettes are not documented publicly.

### Cited Findings
- **ANSI key sizes**: Left Shift 2.25u, Right Shift 2.75u, Caps Lock 1.75u, Enter 2.25u, Spacebar 6.25u. One KLE guide lists Left Shift as 1.75u, which is an outlier or a variant. — [Omnitype ANSI key sizes guide](https://omnitype.com/blogs/guides/keyboard-key-sizes-explained-ansi-layout-guide); [Omnitype keycap sizes](https://intercom.help/omnitype/en/articles/5121683-keycap-sizes)
- **Space bar width**: a typical modern PC space bar is 6.25 units. — [Deskthority: Key pitch](https://deskthority.net/wiki/Key_pitch)
- **Standard bottom row**: 3×1.25u left modifiers, a 6.25u space bar, 4×1.25u right modifiers, and a 2.75u right shift. — [Drop: physical layouts explained](https://www.drop.com/talk/947/physical-keyboard-layouts-explained-in-detail)
- **KLE data format**: keyboard-layout-editor JSON uses `{w: 1.5}` width modifiers preceding a key, and its keys.json gives reference layouts. — [ijprest/keyboard-layout-editor keys.json](https://www.github.com/ijprest/keyboard-layout-editor/blob/master/keys.json)
- **Tutor features**:
  - TypingClub offers "virtual keyboard and hand guides to show proper hand position", and its handbook tells students to use the virtual keyboard and hand guides instead of looking down. — [Clever app listing](https://clever.com/appstore/typingclub); [TypingClub Typing Jungle handbook](https://login.typingclub.com/m/edclubdocs/media/pdf/typing-jungle-handbook.pdf)
  - Ratatype shows animated hands that move to the exact key to press. — [Ratatype](https://www.ratatype.com/typing-tips/2407-a-partir-de-ahora-el-curso-de-mecanografia-de-ratatype-incluye-unas-manos-que-muestran-en-tiempo-real-que-teclas-debes-pulsar/)
  - RapidTyping shows one or two moving hands indicating the finger for the current key. — [RapidTyping manual](https://www.rapidtyping.com/manual-virtual-keyboard.html)
  - Kiran's Typing Tutor has colour-coded keys plus colour-coded finger borders. — [Kiran Reddy's help](https://www.kiranreddys.com/products/typing/help/kidstyping.html)
  - Clavirio highlights the next key and shows finger hints. — [Clavirio README](https://raw.githubusercontent.com/alexylon/clavirio/v0.4.5/README.md)
- **Practical difficulty**: building a finger-guide overlay is "harder than it looks" (DEV article on a visual typing guide). — [DEV.to](https://dev.to/type_f12aacc588f22b6/how-i-tried-to-build-a-visual-typing-guide-for-touch-typing-and-why-its-harder-than-it-looks-57m1)

### Inferences
- **Rendering recipe**:
  - Use CSS grid or flex rows. Each key is a `<div data-code="KeyF">` with `flex: 0 0 calc(var(--u) * W)`, where `--u` is set via `clamp()` for responsiveness.
  - Rows are naturally staggered by Tab 1.5u (0.5u offset), Caps 1.75u (0.75u) and LShift 2.25u (1.25u).
  - Use `data-code` = `KeyboardEvent.code` so highlights are layout-independent.
- **Finger map** (the standard touch-typing assignment, from general knowledge, not sourced in this session):

  | Finger | Keys |
  |---|---|
  | Left pinky | `` ` `` 1 Q A Z, Tab, Caps, LShift |
  | Left ring | 2 W S X |
  | Left middle | 3 E D C |
  | Left index | 4 5 R T F G V B |
  | Right index | 6 7 Y U H J N M |
  | Right middle | 8 I K , |
  | Right ring | 9 O L . |
  | Right pinky | 0 - = P [ ] \ ; ' / Enter, Backspace, RShift |
  | Thumbs | Space |

  Use one hue per finger, mirrored between hands, with a pastel fill and a stronger border for the next key.
- **Home-row bumps**: draw a small bar at the bottom-centre of F and J (`::after`), plus a guide dot on the hand overlay. Next to a shifted char, also highlight the **opposite-hand** Shift.
- **Press animation**:
  - On keydown, add a `.pressed` class: `transform: translateY(2px)`, a reduced `box-shadow`, and a 40-80 ms transition. Remove it on keyup.
  - Flash red for a wrong key and green for a correct one.
  - Use `transform`/`opacity` only (compositor-friendly).
- **Error heatmap**:
  - For each `code` (the expected key), track `{attempts, errors}`.
  - Colour with `hsl(0, 70%, L)`, where L scales with `errors/attempts`, or use a sequential palette.
  - Display it after the test.

### Gaps
- Exact TypingClub/typing.com finger colour palettes and overlay implementations are not publicly documented. The finger-zone mapping above is conventional and not cited.

## 4. Keyboard sound synthesis with Web Audio (no files) and autoplay rules

### Takeaway
A convincing click is a very short (~5-15 ms) white-noise burst with exponential decay through a bandpass filter (~2-5 kHz, Q ~1-3), optionally layered with a low "thock" body. Add slight random pitch and gain variation per keystroke. Create or resume the `AudioContext` inside a user gesture (the first keydown or click).

### Cited Findings
- **Noise source**: there is no built-in noise node. Fill an `AudioBuffer` with `Math.random()*2-1` and play it via `AudioBufferSourceNode`. — [Opera Dev: Synthesising drum sounds with Web Audio](https://dev.opera.com/articles/drum-sounds-webaudio); [MDN Advanced techniques](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API/Advanced_techniques) (via search summary)
- **Click recipe from a UI-sound guide**:
  - Keep clicks around 5-15 ms with exponential decay; 100 ms is too long.
  - One example uses noise with `Math.exp(-i/50)` decay over about 8 ms, through a bandpass near 4-5 kHz with Q=3.
  - Bandpass in range "sounds like a click"; lowpass is muffled and highpass is thin.
  - Higher Q with faster decay sounds more mechanical.
  - Avoid sine oscillators, which sound like beeps.

  — [raphaelsalaja userinterface-wiki: Web Audio implementation](https://www.mintlify.com/raphaelsalaja/userinterface-wiki/technical/web-audio-api); [generating-sounds SKILL.md](https://raw.githubusercontent.com/raphaelsalaja/skill/main/skills/generating-sounds-with-ai/SKILL.md)
- **Library example**: a 1.5 ms white-noise burst through a bandpass at 2500 Hz with resonance 1.2. — [@inklu/audio README](https://cdn.jsdelivr.net/npm/@inklu/audio@3.1.1/README.md)
- **Autoplay policy**:
  - An `AudioContext` created without a user gesture starts `suspended`. Call `resume()` after user interaction, and check `ctx.state` (`running` means allowed).
  - Calling `start()` on an attached node after a gesture also resumes it.
  - Chrome grants no per-site exceptions.

  — [Chrome: Web Audio, Autoplay Policy and Games](https://developer.chrome.com/blog/web-audio-autoplay); [Chrome autoplay policy](https://developer.chrome.com/blog/autoplay) (via search summaries)
- **Resume listener pattern**: a common pattern listens for `keydown` and `mousedown` on the document and calls `resume()` until running. — [jsnes issue #368](https://www.github.com/bfirsh/jsnes/issues/368)
- **Safari quirks**: resuming on `touchend` can fail; use a click-like touch. — [WebKit bug 248265](https://auto-bugs.webkit.org/show_bug.cgi?id=248265); [WebAudio spec issue 1802](https://github.com/WebAudio/web-audio-api/issues/1802)

### Inferences
- **Implementable recipe**:
  1. Create one `AudioContext` lazily on the first keydown or click and call `await ctx.resume()`.
  2. Pre-generate one 50 ms noise buffer.
  3. Per keystroke, create a `BufferSource` (random `offset`), then a `BiquadFilter` (bandpass, freq 2500-4000 Hz × random 0.9-1.1, Q 1-3), then a `Gain`.
  4. Shape the gain with `setValueAtTime(peak, t)` and `exponentialRampToValueAtTime(0.001, t + 0.02-0.04)`.
  5. For a "thock", layer a sine or triangle at 120-200 Hz with a pitch drop and ~30-60 ms decay at low gain.
  6. For keyup, play a quieter, higher click.
- **Per-key variety**: use larger, lower sounds for Space, Enter and Backspace (lower filter frequency, longer decay). Add an error sound such as a short low square blip.
- **Settings**: provide mute and volume, default off or muted until the user opts in, and respect `prefers-reduced-motion` only for visuals (not audio).

### Gaps
- No measured spectral analysis of real switches (blue/brown/red) was found. Parameter values are by-ear guidance from web examples.

## 5. Hand/finger guide overlays (TypingClub / typing.com style)

### Takeaway
Tutors overlay stylised hands (SVG) on or below the virtual keyboard, with the finger for the current key highlighted or moved toward it. Implementation details are proprietary; an SVG with one element per finger, toggled by a key→finger map, is the practical approach.

### Cited Findings
- TypingClub provides a virtual keyboard plus hand guides that show proper hand position. — [Clever listing](https://clever.com/appstore/typingclub); [TypingClub handbook PDF](https://login.typingclub.com/m/edclubdocs/media/pdf/typing-jungle-handbook.pdf)
- Ratatype's hands move in real time to the key that must be pressed. — [Ratatype](https://www.ratatype.com/typing-tips/2407-a-partir-de-ahora-el-curso-de-mecanografia-de-ratatype-incluye-unas-manos-que-muestran-en-tiempo-real-que-teclas-debes-pulsar/)
- RapidTyping shows moving hands indicating which finger presses the current key. — [RapidTyping](https://www.rapidtyping.com/manual-virtual-keyboard.html)
- Kiran's tutor has a "finger colors" option for colour-coded borders on virtual fingers. — [Kiran Reddy's help](https://www.kiranreddys.com/products/typing/help/kidstyping.html)

### Inferences
- **Simplest robust overlay**:
  - Use two semi-transparent SVG hands positioned so the fingertips rest on the home row (ASDF / JKL;).
  - Use 10 `<path data-finger="L4">` elements.
  - For the next char, look up the finger via the code→finger map. Fill that finger with its zone colour and draw a line or arrow from the home position to the target key's bounding rect (`getBoundingClientRect`).
  - For shifted chars, also light up the opposite pinky.
  - Make it toggleable, because experienced users find it distracting.

### Gaps
- No source describes typing.com's or TypingClub's exact overlay animation or colours.

## 6. Accessibility and performance (input latency, rAF, IME/dead keys)

### Takeaway
Capture input with a hidden but focused `<input>`/`textarea` and `beforeinput`/`input` events. This handles mobile, IME and dead keys. Use `keydown` only for `code`-based highlighting and timing. Skip events while `isComposing`. Batch DOM and visual updates in `requestAnimationFrame`, and compute stats from timestamps rather than timer ticks.

### Cited Findings
- **Monkeytype's input model**:
  - It records `input` events with `inputType` (`insertText`, `insertCompositionText`, `deleteContentBackward`, `deleteWordBackward`) plus separate `keydown`/`keyup` and `composition` events.
  - Burst timing starts at `compositionstart` for IME input.
  - IME commit chars like the full-width space U+3000 are normalised to a regular space.
  - Korean is decomposed with Hangul.disassemble before comparison.

  — [MT stats.ts L355-404, L430-460, L920-960](https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c/frontend/src/ts/test/engine/events/stats.ts#L430)
- **Monkeytype timer**: the timer is rAF-driven. The code notes it "freezes on a suspended/backgrounded" tab, so the tick count is derived from wall-clock time. Per-second buckets affected by catch-up after a stall are labelled "LAG". — [MT stats.ts L8-75](https://github.com/monkeytypegame/monkeytype/blob/0df7e59cd330146f20e4b019720ef0550f91ae8c/frontend/src/ts/test/engine/events/stats.ts#L8)
- **IME guard**: check `event.isComposing` first, and `keyCode === 229` as a legacy fallback, during IME composition. Dead keys report `key: "Dead"`. — [DEV: KeyboardEvent inspector](https://dev.to/sendotltd/a-live-keyboardevent-inspector-settling-the-eventkey-vs-eventcode-question-for-js-shortcuts-3h5o); [W3C legacy key events](https://www.w3.org/2008/webapps/wiki/Legacy_key_events.html); [W3C UI Events keyboard](https://w3c.github.io/uievents/split/keyboard-events.html) (via search summaries)
- **iOS Safari**: `keydown` does not fire reliably for audio unlock, so use `touchend`/`click`. — search summary of [WebKit bug 248265](https://auto-bugs.webkit.org/show_bug.cgi?id=248265) (secondary)

### Inferences
- **Latency**:
  - Do the minimum in the event handler: record `performance.now()` (or `event.timeStamp`), update the model, and schedule one rAF.
  - Avoid layout thrash: toggle classes, never read layout in the handler.
  - Pre-create the audio nodes' buffer and fire sound synchronously in keydown for the lowest audible latency. `AudioContext({latencyHint:'interactive'})` is the default.
- **Timing**: compute WPM from first keystroke to last or end timestamps. Do not use `setInterval` counts, since tabs throttle timers.
- **Dead keys and AZERTY**:
  - In native mode, rely on `input`/`beforeinput` data (the composed "é" arrives after the dead key).
  - In QWERTY-emulation mode, `preventDefault()` on keydown by `code`, which sidesteps dead keys for mapped keys.
  - Don't count a `key === "Dead"` keydown as an error.
- **Accessibility**:
  - Keep a real focusable input with an `aria-label`.
  - Announce results (not every keystroke) in an `aria-live="polite"` region.
  - Mark the virtual keyboard decorative (`aria-hidden="true"`).
  - Ensure colour is not the only error cue (underline or strike for errors), with sufficient contrast and a colour-blind-safe finger palette.
  - Honour `prefers-reduced-motion` for key animations and caret smoothness.
  - Provide a visible focus/"click to focus" state and Esc/Tab restart shortcuts that don't trap focus.

### Gaps
- Could not fetch MDN to confirm 2026 status of `isComposing`, `getLayoutMap`, `navigator.getAutoplayPolicy()` support across browsers. Recommended to verify `navigator.getAutoplayPolicy` (Firefox-originated, support elsewhere uncertain) before relying on it.
