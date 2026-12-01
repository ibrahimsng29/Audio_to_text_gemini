# Evidence-based methods for learning fast, accurate QWERTY touch typing (for a web typing trainer)

Research note: direct fetches of userinterfaces.aalto.fi, research.aalto.fi and keybr.com were blocked by this session's network policy. Findings on those sources come from search-engine summaries of the papers, the CHI slides and secondary summaries (flagged where relevant). github.com could be fetched.

## 1. What distinguishes fast typists (Dhakal et al. 2018, Feit et al. 2016, Salthouse 1986, Gentner 1983)?

### Takeaway
Across 168k online typists (Dhakal et al., CHI 2018), the fast ones show three things. Their inter-key intervals (IKIs) are short and very consistent. They use a lot of rollover (overlapping keypresses). They make and correct fewer errors. Fast typists are more accurate, not less. How keys are spread across hands and fingers in a letter pair predicts speed better than letter repetitions do. Formal touch-typing training was not, by itself, a strong predictor of speed.

### Cited Findings
- Dhakal, Feit, Kristensson, Oulasvirta, "Observations on Typing from 136 Million Keystrokes", CHI 2018 (Honourable Mention). About 168,000 volunteers took an online transcription test. Data and code are public. — [Aalto project page](https://userinterfaces.aalto.fi/136Mkeystrokes/); [Cambridge repository](https://www.repository.cam.ac.uk/handle/1810/277516); [author PDF](https://www.pokristensson.com/pubs/DhakalEtAlCHI2018.pdf)
- Average speed was about 52 WPM and the fastest users reached about 120 WPM. A secondary summary gives a mean of 51.56 WPM with SD 20.2. — [Cambridge news](https://www.cam.ac.uk/research/news/what-makes-a-faster-typist); [typecrt summary (secondary)](https://typecrt.com/docs/research)
- Mean IKI was about 239 ms (SD 111.6). Fast typists averaged about 120 ms with an SD of only about 11 ms. Slow typists were above 480 ms. — [typecrt summary of paper (secondary)](https://typecrt.com/docs/research); [ACM DL paper](https://dl.acm.org/doi/pdf/10.1145/3173574.3174220)
- The average uncorrected error rate was about 1.16%. Uncorrected errors correlate with WPM at about r = −0.36. Typists who make and correct fewer errors are generally faster. — [Oulasvirta CHI 2018 slides](https://www.slideshare.net/oulasvir/observations-on-typing-from-136-million-keystrokes-presentation-by-antti-oulasvirta-at-chi2018-april-2018-montreal); [ResearchGate paper](https://www.researchgate.net/publication/324659119_Observations_on_Typing_from_136_Million_Keystrokes)
- Slower typists more often substitute wrong letters when they make errors. — [Aalto news](https://aalto.fi/en/news/the-traits-of-fast-typists-discovered-by-analysing-136-million-keystrokes)
- The fastest typists used rollover for 40–70% of keystrokes, whether or not they touch type. This figure comes from press material, not the abstract. — [Aalto news](https://aalto.fi/en/news/the-traits-of-fast-typists-discovered-by-analysing-136-million-keystrokes); [EurekAlert](https://www.eurekalert.org/news-releases/569762)
- Clustering found 8 typist groups. They differ in speed, accuracy, hand and finger use, and rollover. — [Cambridge news](https://www.cam.ac.uk/research/news/what-makes-a-faster-typist)
- Letter pairs typed with different hands or different fingers predict typing speed better than letter repetitions do. — [Aalto news](https://aalto.fi/en/news/the-traits-of-fast-typists-discovered-by-analysing-136-million-keystrokes)
- Users who had taken a typing course performed about the same as those who had not, in speed, hand use and errors. — [Cambridge news](https://www.cam.ac.uk/research/news/what-makes-a-faster-typist)
- Feit, Weir, Oulasvirta, "How We Type", CHI 2016. Non-touch typists use about 6.2 fingers on average and touch typists about 8.5. Self-taught typists can match touch typists' performance. Untrained typists look at their hands far more (about twice as much in one summary). The large hand-alternation benefit reported for professionals was not found. — [CHI16 PDF](https://userinterfaces.aalto.fi/how-we-type/resources/HowWeType_CHI16.pdf); [ACM DL](https://dl.acm.org/doi/10.1145/2858036.2858233); [Gizmodo summary](https://gizmodo.com/your-stupid-ass-typing-style-might-not-actually-be-so-b-1758276263)
- Salthouse (1986), "Perceptual, cognitive, and motoric aspects of transcription typing", Psychological Bulletin 99:303–319. It brings together 29 empirical phenomena of skilled typing under a 4-stage model: input of a chunk into working memory, parsing/translation, and execution. It later served as the benchmark for computational models such as TYPIST. — [ResearchGate PDF](https://www.researchgate.net/profile/Timothy_Salthouse/publication/19446858_Perceptual_Cognitive_and_Motoric_Aspects_of_Transcription_Typing/links/0c9605374d141d8cf1000000/Perceptual-Cognitive-and-Motoric-Aspects-of-Transcription-Typing.pdf); [TYPIST, ACM](https://dl.acm.org/doi/abs/10.1207/s15327051hci1104_2)
- Gentner et al. (1983), in skilled typists. Alternating-hand digraphs averaged about 147 ms between keys and were reliably faster than same-hand sequences (F(1,14)=265.49). The same-hand penalty is a mark of expertise and is rarely seen in novices. High-frequency digraphs are typed faster than low-frequency ones when other factors are held equal (Grudin & Larochelle). — [McGill scan of 1983 chapter](https://www.psych.mcgill.ca/labs/mcl/pdf/typing1983.pdf); [Springer 2022 review](https://link.springer.com/article/10.1186/s41235-022-00424-3); [DTIC report](https://apps.dtic.mil/sti/tr/pdf/ADA122448.pdf)

### Inferences
- Track IKI variance (consistency) per user as well as mean speed. Low SD is a hallmark of fast typists, so a "consistency" stat (for example the coefficient of variation of IKI) is a meaningful progress metric.
- Measure rollover: count keydown events that fire before the previous key's keyup. Showing the rollover % gives advanced users a research-backed metric. Do not punish overlapping keys.
- Bigram timing depends on finger and hand (same-finger < same-hand < alternating). Normalize "slow bigram" detection against the expected speed for that bigram type, so the trainer doesn't keep drilling bigrams that are inherently slow, such as same-finger "ed", "ce" or "un".
- Because frequent digraphs become fast through exposure, drilling high-frequency n-grams gives the most real-world benefit.

### Gaps
- Exact per-cluster numbers (the WPM, finger count and rollover % of each of the 8 groups) could not be verified because the Aalto PDF was blocked.
- I did not retrieve Salthouse's full list of 29 phenomena, such as the eye-hand span of about 3–8 characters, the word-initial slowdown, or the effect of random vs. real text.

## 2. Touch typing vs hunt-and-peck: finger assignment, posture, does strict assignment matter?

### Takeaway
Standard touch typing anchors the fingers on ASDF / JKL; using the F and J bumps. Each key is reached from a home key and the finger then returns. Research (Feit 2016; Dhakal 2018) shows that strict 10-finger assignment is not needed for high speed. What matters more is not looking at the keyboard, consistent finger-to-key mapping, accuracy, and rollover.

### Cited Findings
- Home row: left pinky A, ring S, middle D, index F; right index J, middle K, ring L, pinky ;. The F and J keys carry tactile bumps for finding the home row without looking. — [Open Text BC, Keyboarding](https://opentextbc.ca/computerstudies/chapter/the-base-position/); [Wikipedia: Touch typing](https://www.wikipedia.org/wiki/Homerow); [Computer Hope](https://computerhope.com/issues/ch001346.htm)
- Every other key is reached by moving a finger away from its home key and then returning it. — [Wikipedia: Touch typing](https://www.wikipedia.org/wiki/Homerow)
- Self-taught typists with about 6 fingers can reach speeds comparable to touch typists. Gaze on the hands is the main deficit of non-touch typists. — [Feit et al. 2016](https://userinterfaces.aalto.fi/how-we-type/resources/HowWeType_CHI16.pdf)
- A typing course did not by itself predict speed in the 168k sample. — [Cambridge news](https://www.cam.ac.uk/research/news/what-makes-a-faster-typist)
- A common practitioner explanation for plateaus at 40–50 WPM is inconsistent home-row use. This is a vendor blog and is not peer reviewed. — [typetest.io plateau post](https://typetest.io/blog/posts/2026-01-04-typing-speed-plateaus-breaking-through-your-limits.html)

### Inferences
- Standard full finger chart (conventional; not verified from a fetched source in this session):
  - Left pinky: ` 1 Q A Z, plus Tab, Caps and left Shift.
  - Left ring: 2 W S X.
  - Left middle: 3 E D C.
  - Left index: 4 5 R T F G V B.
  - Right index: 6 7 Y U H J N M.
  - Right middle: 8 I K ,
  - Right ring: 9 O L .
  - Right pinky: 0 - = P [ ] \ ; ' / Enter Backspace and right Shift.
  - Thumbs: Space.
  - Shift is usually pressed with the pinky of the opposite hand.
  - Note that 6 is assigned to the left index on some charts.
- Trainer feature: show an on-screen keyboard color-coded by finger with a "next key" highlight. Offer an option to hide it so users stop looking down, since gaze on the hands is the measurable weakness.
- Present finger assignment as strongly recommended for beginners, not as a hard rule. Rollover and accuracy matter more for advanced users.
- A trainer cannot see which finger was used, but a "same-finger bigram" table based on the standard chart lets it explain slow bigrams.

### Gaps
- I found no peer-reviewed evidence on posture or ergonomics (wrist height, chair) affecting speed or learning rate. Posture advice is generic ergonomics.
- I found no controlled study comparing strict vs. flexible finger assignment for learning speed from scratch. The Feit and Dhakal studies are observational.

## 3. Deliberate practice: accuracy-first vs speed pushing, plateaus, session length, spacing

### Takeaway
The evidence favors accuracy-first practice. Accuracy and speed correlate positively at the population level, and errors plus corrections are costly. Short, distributed sessions beat massed practice: Baddeley & Longman (1978) found 1 hour per day beat longer or twice-daily sessions per hour of training. Plateaus are best attacked with targeted drills on weak keys and n-grams, plus deliberate speed bursts slightly above comfort. That last part rests on expert and practitioner consensus more than on controlled trials.

### Cited Findings
- Baddeley & Longman (1978, Ergonomics 21(8):627–635). Postal workers learned a keyboard (typing alphanumeric postcodes) in sessions of 1 or 2 hours, once or twice a day, for 60 hours total. The 1 hour/day group needed considerably fewer hours to learn and scored best per hour of practice. The authors recommend distributing keyboard training over time. — [Gwern copy of paper](https://Www.Gwern.net/doc/psychology/spaced-repetition/1978-baddeley.pdf); [Wikipedia: Distributed practice](https://en.wikipedia.org/wiki/Distributed_practice); [Learning Scientists](https://www.learningscientists.org/blog/2018/11/15-1)
- Faster typists make fewer uncorrected errors (r ≈ −0.36) and are fast partly because they correct less. — [CHI 2018 slides](https://www.slideshare.net/oulasvir/observations-on-typing-from-136-million-keystrokes-presentation-by-antti-oulasvirta-at-chi2018-april-2018-montreal)
- ngram-type advice: low accuracy "builds a bad muscle memory". Correcting mistakes is costly, and speed follows accuracy. — [ngram-type README](https://github.com/ranelpadon/ngram-type)
- Practitioner advice suggests holding accuracy at 95% or above, with some saying error under 2%, before pushing speed. These sources also recommend targeting specific weak keys and words, shorter and more frequent sessions to avoid fatigue, and tracking accuracy and consistency as well as WPM. These are vendor and blog sources, and some cited statistics in them lack sources. — [typetest.io](https://typetest.io/blog/posts/2026-01-04-typing-speed-plateaus-breaking-through-your-limits.html); [Typesy accuracy plateau](https://www.typesy.com/the-accuracy-plateau-every-typist-experiences/); [DEV: 45 to 90 WPM](https://dev.to/alphashark/i-went-from-45-wpm-to-90-wpm-heres-what-actually-worked-3be0)

### Inferences
- Default session: 10–20 min drills with a daily goal and a streak, plus a "come back tomorrow" nudge. This follows Baddeley & Longman, though their sessions were 1 hour, so very short sessions are an extrapolation.
- Two modes:
  - **Accuracy mode**: the next lesson unlocks only at 95% or higher accuracy (≥97–98% for advanced users). Use stop-on-error or require correction.
  - **Speed burst mode**: short 15–30 s runs with a pace caret at about +10–15% of the user's average WPM.
  - Alternate the two to break plateaus. The burst-mode parameters are practitioner heuristics, not tested values.
- Show net WPM (penalizing uncorrected errors) and accuracy next to raw WPM so accuracy-first behavior is rewarded.

### Gaps
- I found no controlled typing study that directly compares "accuracy-first" with "speed-push" training regimes. The advice comes from correlational data and practitioners.
- I found no reliable r/typing wiki content; the search did not surface it.
- I found no typing-specific study on optimal session length below 1 hour.

## 4. Adaptive training: weak keys, slow n-grams, letter order, confidence thresholds, word frequency

### Takeaway
Keybr and ngram-type are the best-documented open models.
- **Keybr** introduces letters in frequency order (e n i t r l s a …). It tracks a per-key confidence = target time / EMA of time-to-type, with a target of 35 WPM. It unlocks the next letter once all current letters have reached confidence 1. Its generated words always contain the weakest key.
- **ngram-type** drills top-50 → 200 bigrams, trigrams and tetragrams and words, with WPM and accuracy gates.

### Cited Findings
- Keybr starts with a small set of the most frequent letters and adds more later. The default order is by frequency (starting e, n, i, t, r, l, s, a), with an optional keyboard-row order (home row first). — [velvet issue analysing keybr](https://github.com/pauldavidkelly/velvet/issues/5); [keybr fork README](https://github.com/mibac138/keybr.com)
- Keybr confidence = targetTime / EMA(timeToType), with α = 0.1. Only error-free keystrokes count. The default target is 175 CPM (35 WPM), and confidence 1.0 means mastered. An older developer explanation describes confidence as 1 at 35 WPM and 0 at 12 WPM over a running mean of the last 20 samples. Parameters may have changed since. — [velvet issue](https://github.com/pauldavidkelly/velvet/issues/5); [keybr Google Group](https://groups.google.com/g/keybr/c/7e9KWp5Rxds/m/BEokRdiZBAAJ)
- Keybr unlock rule:
  - The first 6 letters are always included.
  - The next letter unlocks when every included key has *ever* reached confidence 1.
  - A "recover keys" option requires *current* confidence 1.
  - Accuracy doesn't gate unlocking, and there is no minimum sample size.
  — [velvet issue](https://github.com/pauldavidkelly/velvet/issues/5)
- Keybr focus key and text generation:
  - The focus key is the included key with the lowest confidence, and every generated word contains it.
  - Words come from a dictionary filtered to unlocked letters.
  - If fewer than 15 words match, Markov-chain pseudo-words are generated from those letters.
  - Lesson score = cpm × distinctChars / (errors+1) × length/50.
  — [velvet issue](https://github.com/pauldavidkelly/velvet/issues/5)
- ngram-type:
  - Sources are the top 50/100/150/200 bigrams, trigrams and tetragrams, plus top words or custom text.
  - Settings: Combination (how many n-grams per line) and Repetition (repeats of each combination).
  - User-set Minimum WPM and Accuracy gates must be met to advance, and Average WPM is used to raise the next round's threshold.
  - Recommended progression: Rep 3, Comb 3 → 10–20; then Rep 2, then Rep 1; then Top 100/150/200. For real-text transfer, use Rep 1 with Comb 20–40.
  — [ngram-type README](https://github.com/ranelpadon/ngram-type)
- Other tools: RlyType offers a weighted mode that targets weak bigrams and trigrams, and ngrrram is a CLI n-gram trainer. — [rlytype](https://github.com/vinayaksodar/rlytype); [ngrrram](https://github.com/wintermute-cell/ngrrram)
- A critique of Keybr-style training is that pseudo-word drilling may transfer poorly to real text, so it should be mixed with real words. This comes from a competing vendor. — [Typing Genius blog](https://blog.typingenius.com/post/keybr-vs-typing-genius-skill-transfer/)

### Inferences
- Three-phase curriculum for the trainer:
  - (1) **Letter unlock (beginner)**: Keybr-style, adding letters in frequency order or by keyboard rows.
  - (2) **N-gram drills**: top-50 → 200 bigrams and trigrams with WPM and accuracy gates.
  - (3) **Real words**: top 200 → top 1000 English words, then sentences and punctuation.
- Add an accuracy gate (for example ≥95%) and a minimum sample count (for example ≥20 error-free hits) before a key counts as mastered. This fixes two noted weaknesses of Keybr.

### Gaps
- I could not verify keybr's current source code because keybr.com was blocked. The parameters come from a third-party analysis and an old forum post.
- I did not retrieve a sourced top-200 or top-1000 English word list. The usual candidates are Monkeytype's "english" / "english_1k" lists and the Google 10k list (github.com/first20hours/google-10000-english), but these were not verified here.

## 5. Concrete algorithms for weighting practice text by per-key/per-bigram error and latency

### Takeaway
No published academic algorithm was found. The working patterns are Keybr's (EMA latency → confidence → focus on the minimum-confidence key → generate words containing it) and weighted n-gram sampling (RlyType). A trainer can combine latency and error into a single weakness score and sample from it with a softmax or proportional distribution.

### Cited Findings
- Keybr: EMA (α=0.1) of per-key time, confidence = target/EMA, and focus on the minimum-confidence key. — [velvet issue](https://github.com/pauldavidkelly/velvet/issues/5)
- RlyType uses a weighted mode targeting weak bigrams and trigrams. — [rlytype](https://github.com/vinayaksodar/rlytype)
- Bigram speed is systematically affected by hand and finger arrangement and by frequency, so raw latency is confounded. — [Aalto news](https://aalto.fi/en/news/the-traits-of-fast-typists-discovered-by-analysing-136-million-keystrokes); [McGill Gentner 1983](https://www.psych.mcgill.ca/labs/mcl/pdf/typing1983.pdf)

### Inferences (proposed algorithm, not from a source)
- **Per key k and per bigram b**, keep:
  - an EMA of IKI over correct hits, with α≈0.1;
  - an EMA of error rate e (1 when the target char was mistyped);
  - a count n.
  Measure a bigram's IKI as the time from the keydown of char 1 to the keydown of char 2.
- **Weakness score**: w = (IKI_ema / IKI_target) × (1 + λ·e_ema) × uncertainty bonus.
  - Suggested λ ≈ 5–10, so a 10% error rate roughly doubles weight.
  - Uncertainty bonus = 1 + c/√(n+1). It explores rarely-seen items.
  - Optionally divide IKI by a bigram-class baseline (same finger / same hand / alternating) so inherently slow bigrams aren't over-drilled.
- **Selection**:
  - Sample the next focus items with p ∝ w^β·freq^γ, where freq is the English frequency of the n-gram (β≈2, γ≈0.5). This balances weakness against usefulness.
  - Alternatively, take the top-k weakest and fill the lesson with words containing them (Keybr style).
  - Keep about 30–50% of each lesson as plain high-frequency words to support transfer.
- **Mastery**: an item is mastered when IKI_ema ≤ target, e_ema ≤ 5% and n ≥ 20. Re-test mastered items at spaced intervals and demote on regression ("recover keys").
- **Storage**: about 26 keys + ~700 seen bigrams per user fits easily in localStorage.

### Gaps
- No peer-reviewed comparison of weighting schemes for typing tutors was found. The parameters above are design proposals and should be tuned.

## 6. WPM benchmarks for progress levels

### Takeaway
The largest dataset (Dhakal 2018) puts the average online typist at about 52 WPM (SD about 20), with the fastest at about 120 WPM in that test. Vendor sources commonly cite about 40 WPM as the adult average. Wikipedia lists professional typists at 43–80 WPM. Top competitive typists exceed 150 WPM.

### Cited Findings
- Average about 52 WPM; the fastest in the study about 120 WPM. Note the self-selection of people who take an online typing test. — [Cambridge news](https://www.cam.ac.uk/research/news/what-makes-a-faster-typist)
- Professional typists type at 43–80 WPM, and some positions require 80–95 WPM. — [Wikipedia: Words per minute](https://en.wikipedia.org/wiki/Words_per_minute)
- About 40 WPM is often cited as the adult average (vendor and blog sources without methodology). — [Das Keyboard](https://daskeyboard.com/blog/average-typing-speed-and-words-per-minute-explained); [typetest.io benchmarks](https://typetest.io/blog/posts/2025-12-28-typing-speed-benchmarks-know-your-performance-level.html)
- A 2020 championship winner (Anthony Ermolin) is reported at 165.4 WPM with 98.5% accuracy on a hard passage. This is a secondary source. — [DEV benchmarks post](https://dev.to/shaishav_patel_271fdcd61a/what-is-a-good-wpm-score-typing-speed-benchmarks-by-level-and-job-d90)
- In the standard WPM convention, one "word" = 5 characters including spaces. — [Wikipedia: Words per minute](https://en.wikipedia.org/wiki/Words_per_minute)
- Keybr's default per-key mastery target is 35 WPM. — [velvet issue](https://github.com/pauldavidkelly/velvet/issues/5)

### Inferences
- Suggested level bands for the UI (synthesized):
  - < 25 Beginner
  - 25–40 Learner (below average)
  - 40–55 Average
  - 55–70 Above average / proficient
  - 70–90 Professional
  - 90–120 Fast (top few % of Dhakal sample)
  - 120+ Elite
- Show percentile against the Dhakal distribution (mean ≈ 52, SD ≈ 20, roughly normal) as an approximation.

### Gaps
- The world record (for example Sean Wrona's or Barbara Blackburn's claims) and Monkeytype/TypeRacer percentile distributions were not verified in this session.
