# Known issues and remaining work

What is not good enough yet, what is only partly built, what has been checked
only against mocks, and what has never been seen in a real run. It is a record:
long, and kept whole. Use the list to go to the part you need.

On this page:
[Research with several models](#research-with-several-models) ·
[Gemini API models](#gemini-api-models) ·
[Z.ai models](#zai-models) ·
[Groq models](#groq-models) ·
[NVIDIA models](#nvidia-models) ·
[Not implemented](#not-implemented) ·
[Partly implemented](#partly-implemented) ·
[Verified only against mocks](#verified-only-against-mocks) ·
[Behaviour to know about](#behaviour-to-know-about) ·
[Known bugs](#known-bugs) ·
[Untested](#untested) ·
[Artwork](#artwork)

## Research with several models

Observations from the December 7 to 10, 2026 Squares in Squares runs led
by GPT via Codex.

**Not good enough yet**

- **What a review of December 16 changed is seen in a real run only in
  part.** A review of how the models are given the record found six places
  where Rogue Scientist knew a fact and said it wrongly or not at all, and
  all six are changed (see "What a result means, what was learned and the
  final review, December 16" in [testing.md](testing.md)). Two real runs
  with a Claude Opus lead showed a row said as taken back, a path's rows
  said as its own, and no path refused. What is open:
  - Never seen in a run: a gain said with the reports since the lead's
    last reply, an earlier warning kept beside a later report, the check
    of "Finished:" and a claim said again while the check is out, and the
    reports said with the answers of minds that were asked before them.
  - That a lead decides differently for any of it is not shown. In the
    two runs both leads, and every path, read the raw score file and knew
    the row was taken back whatever the command said.
  - The model asked to check "Finished:" is given what the brief and the
    paths found. Its question grew by up to 900 characters for it, and
    whether its answer is better for it is not measured.
  - Without the hold on paths of the most worked line (taken out, at the
    person's word), nothing but what the lead is told keeps a run from
    adding path after path to one line. The runs of December 9 and 10 did
    that before the hold was there. In the run of December 16 the four
    paths of the lead spread over 3.7 of 4 lines.
  - The lines of work count a name as one path. A name used for two
    studies of one conversation is one line with the attempts of both in
    `roguescientist lines` and on the Analytics page. What the lead is
    told at a plateau and with a request is of the open study only.
  - What is said of a plateau waits for the slowest mind asked, up to its
    30 minutes. One free model took 11 minutes where six others took 70
    seconds or less, and the sentence the lead then read ("is 0.7661
    now") was 11 minutes old.
- **Two rules of Rogue Scientist's own still decide what a model would,
  and stay as they are for now.** The same review named them, and the
  person chose to change only the hold on paths in that pass.
  - Eight turns in a row that Rogue Scientist asked for and that logged no
    attempt end a goal (`KEEP_IDLE` in `src/board/plateau.ts`). Reading
    papers or checking a proof logs none. Taking the count out alone is
    not enough: a lead with no path at work that answers in words is then
    asked to go on again every few seconds, with nothing to end it but the
    goal's own time.
  - Which model is asked at a plateau is read from the names of models
    (`STRONGEST`, `FRESH_FAMILIES` and `quickModel` in
    `src/collab/second.ts`): a model called "fable" is taken for the
    strongest of its family, and one whose name holds "high", "max",
    "deep", "think" or "pro" for a slow one. A model renamed by its
    service changes who is asked. `ROGUESCIENTIST_FRESH_MODEL` also names
    a model the person has kept from thinking.
- **Three hours of research moved the hidden score by nothing, and
  nothing in the run could see it.** A night on one task of a benchmark
  for research agents (15 December 2026, led by Claude Opus, ten research
  paths, 169 attempts): the model as it stood after one hour scored 0.8076
  on the hidden year, after four hours 0.8067, and one default model with
  no research 0.8060. The lead's own holdout said 0.828 from the first
  hour on. Its holdout was rows of the year it trained on, with columns
  taken out to stand for a later batch, and the year itself costs every
  model about 0.02. The Board said that the last ten bests were inside
  the noise of the measure. Nothing said that the measure was the thing
  to doubt, and no view from outside or path took a held-out year as its
  question. See "A night on a benchmark task for research agents" in
  [testing.md](testing.md).
- **A lead that is done can only say the goal cannot be reached.** In the
  same run the person had written "whatever is in artifacts/ four hours
  from now is what gets graded". The lead wrote that into the brief's
  budget and set a goal with no time, so the message that keeps it at work
  read "the goal is open, with no time limit" to the end. With 38 minutes
  left and a checked model it ended its reply with "Cannot be reached:",
  the one last line that ends a goal by the agent's own word. Another
  model was asked to check that, answered that running out of time is no
  limit of the problem, the lead said it again, and the Inbox then read
  "the agent says the goal cannot be reached". What is true is that the
  agent says it is done and the time is nearly up. Had it not stopped, it
  would have been kept working past the fourth hour with no word.
- **An agent is not told when the person spoke.** The person wrote "four
  hours from now" at 00:54. The lead reckoned its four hours from 00:46,
  the date of the folder in the output of its first `ls -l`, the only time
  it had seen. A message carries its time in the record and the model is
  not given it. After a restart, or once the oldest part of a long
  conversation is a summary, a time said in words has no start at all.
- **A job that runs in a container is measured as the program that
  started it.** 33 of the 177 jobs of that run ended with exit code 137,
  every one a `docker run`: the paths trained in the grading image, up to
  eight containers at once, in the 7.75 GB Docker has on this Mac. What a
  path read was "Command exited with code 137, and the program wrote
  nothing. It ran for 38s and used about 0.0 of the 15 processor cores
  here." The Compute pane showed such a job at 0% of a core and 30 MB,
  `roguescientist compute resources` said 24 GB of memory, which is the
  Mac's and not what a container gets, and that 137 is a kill is said
  nowhere. The paths worked it out at the cost of those jobs.
- **Some replies of Claude are asked for a second time.** 23 of some 860
  in that run. Seven were a command as bare text, which is read since. The
  other sixteen held no request and no answer: text the command could not
  read as JSON (a command with quoted words inside it, the quotes written
  as they are), or an empty reply. Such a reply is refused with what was
  wrong, asked for once more, and the second request now reads the
  conversation from the cache. Whether the count of them falls with what
  Claude is told then has not been seen.
- **Views asked through Antigravity come back as the person's recent
  work.** Each view Rogue Scientist asks of Antigravity is a conversation
  in Antigravity's own history. The welcome screen lists the histories of
  other tools, and after a night of two rounds of views six of the eleven
  rows of "Recent" read "/plan A view from outside is wanted, and only
  that" (2026-12-15).
- **Nine lines of work landed on one score, and nothing said so.** Read
  from the record of a run on Santa 2026 (11 December 13:36 to 22:00, led
  by Claude): 30 research paths in 9 lines of work, the attempts spread as
  if over 5.2 of the 9 lines, and the own bests of the eight lines with a
  score within 1.5% of each other (154,053 to 156,389), while the best
  result known of others was 122,168. Every search in the run took only a
  shorter program: none took a longer one in order to leave a low point.

  What the record shows of why. The lead never asked for its lines
  (`roguescientist lines` was not called once in 8.5 hours). Of 22 answers
  of minds from outside none named such a search: four of the minds named
  simulated annealing in their thinking, nine times, and left it out of
  the answer. The thinking of a mind is not read for directions. The lead
  asked minds three times itself (`roguescientist think`), each time for
  one construction and one line, and answers of 3,500 to 20,800 characters
  came back as one row each at most. The sentence of a plateau was never
  said: as late as 21:24 the best made a gain of more than a hundredth of
  the way to the best known of others (from 154,553 to 154,176), so by
  that measure it had not stood, and no minds were asked after the first
  round before the paths.

  What is built: where the lines have landed is now said as one sentence,
  with the result of every request for paths, with the sentence of a
  plateau and at the head of `roguescientist lines` (`landedSaid` in
  `src/board/lines.ts`). Every mind is asked to end its answer with a line
  for what it thought of and left out, and those are rows; the lead adds
  rows of its own; its own questions to minds end with the same request;
  and the rows that wait are on the screen, in the Ideas pane. Seen in a
  real run the same night: of nine minds that answered, seven wrote what
  they had left out, and the rows went from 20 to 97. Not seen: a lead that
  reads where its lines have landed, and a lead that adds a row of its own.

- **What a run costs is counted, with these limits.** The Spent pane and
  `roguescientist spent` sum a run from its record (2026-12-12).
  - What a run took of a Claude or ChatGPT plan is not known: no service
    says it for one conversation. The list price says what the tokens
    would cost through the paid API, which is another thing.
  - Of Claude replies from before the tokens were counted as numbers, what
    was sent is read from the activity log and what came back is not
    known. Their list price is of what was sent.
  - Of Claude replies from before 15 December 2026, what came back is
    counted far too small, and their list price with it: the count was
    taken as it stood when the reply began, 158 tokens for some 15,000
    written in a run of that night. Since then it is taken from the
    closing line of Claude's command, which is waited for a moment.
  - A model with no row in the price table costs nothing in the sum, and
    the pane says how many there are. The table has Claude and GPT models;
    the models of Hugging Face, NVIDIA, OpenRouter, Groq, Google, Grok and
    Z.ai have no row. Claude Haiku is priced as a reply of up to 100K
    tokens sent, and a GPT model as one of up to 272K: a sum does not know
    which reply was longer.
  - Prices are those read on 2026-12-12. Nothing reads them again.
  - "Paid" is what the jobs on a paid machine said of themselves, which is
    Hugging Face today. Tokens of a service that is paid by a key are not
    in it.
  - The time of agents is the time inside turns: a turn that waits for a
    usage limit or for the person counts as work.
  - Jobs are those of the project folder, also ones another conversation
    in that folder started.
  - The time a run was worked on is counted from its goal, and the time
    of its agents from the first message. A run whose brief came eight
    minutes late read "worked on for 1m 34s" beside "Agents: 17 min in 13
    turns" (2026-12-15).
  - An answer through OpenRouter's free router can come with no count of
    tokens: the model behind the router sent none, once of two answers in
    a run of 15 December 2026.
  - Read in two real runs on 15 December 2026, the pane and the command:
    see "A night on a benchmark task for research agents" in
    [testing.md](testing.md).

- **A run that gains a little every hour.** The same run, a day on: its
  own best went from 153,220 to 132,614 in 357 steps, half of them 14 or
  smaller, and gained 9,607, 7,619, 2,177, 973 and 657 in five stretches of
  three hours. A standstill was measured one gain at a time: gains that
  added up to a hundredth of the way still to go began the count anew, the
  hundredth was 105, and the count began anew every half hour. For fourteen
  hours no standstill was said, and the lead was told of "a real gain" once
  or twice an hour.

  What is built: the pace of the best is read from the record, with every
  measure the run's own (`src/board/pace.ts`, and "A standstill is also
  read from the pace" in [research](research.md)). Replayed over that
  record it says the run stands from 16:11 to 02:01, at 04:11 and from
  07:21 on, and of the afternoon: "The best score has been slow for 11h 00m
  of work: it was 136,827 at 04:22 and is 132,550 now, 4,277 in 186 steps
  ... 13 of the 384 steps of both stretches made half of what was gained
  in them".

  What is open:
  - One lead has read the sentence in a real run, and it changed nothing
    that lead did. The run was opened again on this code after 25 hours
    and the sentence came a minute later, in the middle of the turn in
    which the lead put back what the closing had cut. Its reply did not
    speak of it, and it started the four paths the closing had ended again
    under new names.
  - The hold on one more path of the most worked line was passed by a
    direction the lead wrote itself: in that run the lead wrote four of
    its own, took each up at once, and was then told that all four join
    the line with the most attempts. The hold was taken out on December
    16 (see "What a review of December 16 changed" below): no path is held
    for what its task says. The lead is still told which line each new
    path joins and what that line took and brought. Whether a lead told
    so adds one more path of the same kind, as this one did, is not known
    for the code as it stands.
  - The long round of minds from outside comes with the sentence only
    while paths are at work. Where it is first said with none at work, as
    after a restart, no long round is asked for that standstill: the later
    ones are the short ones.
  - A gain by a path inside a slow stretch has not been seen in a real
    run.
  - Where no score is ahead no pace is read: no result of others is known
    and the person named none, or the best has passed it. The measure of
    the hundredth stands there, and with it the hole. Against what was
    gained so far every stretch after the first steps away from a baseline
    is slow, in every run, so that is no measure.
  - The pace that is needed is the way still to go over the time worked. A
    young run is called slow early: replayed, the same run was slow at 1 h
    20 min, with 3 h 37 min to go at its pace. And the longer a run has
    crawled, the less it needs: at one constant pace a run is slow when it
    is young and no longer when it is old enough.
  - A stretch of one hour can be one slow hour: replayed, the sentence
    came at 04:11 and the pace was back at 06:31.
  - While it stands the minds from outside are asked every hour, as at
    every standstill, and a run can now stand for most of a day. What that
    uses of the small free allowances is not measured.
  - Inside a slow stretch a gain smaller than the big steps begins no turn
    of the lead. It reads of them in the sentence of the standstill and
    with `roguescientist goal` and `roguescientist paths`.
  - Where the lead puts the results of its paths together, the step is the
    lead's: 7 of the 13 big steps of that run were written by the lead.
  - A row that was in the file before Rogue Scientist first looked at it is
    as old as that look.
  - The page for a person shows none of it: the sentence is in the
    conversation and in the answer of `roguescientist goal`.

- **A run spent a day and almost none of its gain came from its
  experiments.** Both cost and time were spent for little. Read from the record of
  the run on Squares in Squares (8 December 20:48 to 9 December 18:45), its
  score file and its job records.

  What it cost: 134 conversations of research paths with 111.6 hours of
  work between them (GPT via Codex 63.6, Claude 42.1), 7,362 jobs with 148
  hours of compute (this computer 118, Kaggle 23, Colab 10; half the jobs
  ran under 7 seconds), 72,359 rows in the score file of which 145 hold a
  full score, and more than a third of a ChatGPT plan's weekly allowance.
  What it took of a Claude plan is not measured.

  What it brought: the score went from 22.07874111, the published layouts
  five minutes in, to 22.07714512, a gain of 0.001596, which is 3.7% of
  the gap to the first place. Three merges of layouts other people had
  published (00:00, 10:14 and 16:20) brought 0.001499 of it, 93.9%.
  Everything the run found itself brought 0.000097: 0.2% of the gap. The
  ten paths that wrote most rows wrote 54,187 of them, three quarters, and
  gained 0.0000032 together; five of the ten gained nothing
  (`paired-137-ends` 8,586 rows, `exchange15` 6,378, `disorder-compression`
  6,219, `grain-boundary-flip` 4,952, `seed730` 4,405). Of the 84 paths
  that wrote rows, 17 moved the best.

  Why, as far as the record shows:

  1. Where the gap lies was not asked until hour 19. The host's table of
     the best side of every count, and the discussion threads in which
     teams ahead say how they work, were public from the start. The one
     that leads read them at 16:21 and 16:28 on 9 December, at the
     person's word. The table: 498 counts with a gap, 80 of them holding
     half of it, each of those 0.0002 to 0.0006 behind.
  2. The method was too small for the gap. The run's best result of its
     own on one count was about 0.00004 and most were 0.0000001 to
     0.000001. By their names and notes nearly every path bent, relaxed or
     spliced a layout that existed, where paths of another kind were asked
     for.
  3. Nothing ended a line of work that brought nothing. A path has its
     hour whatever its attempts bring, and more of the same kind were
     started after it. "New best" was said 52 times, many for a gain of
     0.00000001. How new paths stand beside earlier ones was first said to
     the one that leads at 14:44, 18 hours in.
  4. What was cheap was looked at seldom. Each merge of published layouts
     took minutes and brought more than all the search between two of
     them. They came 10 and 6 hours apart, the last after the person said
     the list of public notebooks was 19 hours old.
  5. Part of the plan went to a fault of Rogue Scientist's: in the first night Codex
     was started anew for every reply, 263 million input tokens with
     nothing read from cache. Cured in that run.

  How it was counted: a path's hours are from its first step to its last,
  so time it stood still inside counts. The 93.9% is of the three rows
  whose notes say they merge published layouts; the layouts themselves
  were not checked. Nothing is built against any of this yet. What Rogue Scientist
  has that bears on it and was not there from the start of that run: other
  minds before the first path, how alike new paths are to
  earlier ones (`alikeSaid`), and the plateau said by the way still to go
 .

- **The conversation did not say who speaks to whom: folded on 2026-12-10, seen in the window of a run at rest.** In the conversation pane of a
  real run it could not be told what the conversation was and who spoke to
  whom. Read from the run's database, the leading conversation of that run has 3,881
  rows over 26 hours. Of the 683 messages the agent was given, the person
  wrote 27. 437 are reports of research paths and 27 are their requests for
  compute, passed on by Rogue Scientist, and 192 are Rogue Scientist's own (compute that
  stands unused, paths started, a path ended or failed, "go on", the
  plateau). All 656 are drawn alike, as "from Rogue Scientist" in the grey band a
  message of the person has. Of the agent's 410 replies 23 came after a
  message of the person, 244 after a report of a path and 143 after
  something else from Rogue Scientist or a path, and 2 of them begin by naming the
  path they answer. Rogue Scientist wrote 723,000 characters into that conversation,
  the agent 403,000 and the person 12,500. The reports stopped at 09:08 on
  December 9, when reports were no longer sent to the lead, and the six hours after hold 45 replies
  where the six before held 114. Built on 2026-12-10: the
  person's message and the answer to it whole, all that passed between two
  of the person's messages as one row that opens, and what has passed
  since the last as one line for each message and each reply. Drawn alone
  from that run's record it reads as the person's 27 questions and their
  answers with a row between, and in the window of that run, restarted
  at 00:15, a stretch was one row and opened into its lines at a click.
  "Since then" was seen in a run that had been at work on 2026-12-16
  (Titanic, restored after its goal ended), and the person found it hard
  to read: every row had the same weight. A redesign in rounds with
  headlines was tried in a copy and set aside by the person, who was not
  sure of it. What was kept is small: no time of day on any row, no name
  beside the icon of the agent and of Rogue Scientist on a line, a blank
  row before each message that came in, a plateau said once, no count of
  lines on the row of a file. Still so: the answer to the person is taken
  to be the agent's first words after their message, a line is the first
  words of a message and no summary, a reply still does not say which
  message it answers, and about half of the agent's lines are notes it
  wrote before a command, drawn like its answers. Not changed, and not
  asked about: the card of the files a turn changed still gives each
  file's count of lines, and the rows of files an agent wrote still stand
  in the conversation.
  - The chat reads the sentence of a model that gave no text of its
    reasoning by its wording, and the providers write it
    (`src/providers/claude-model.ts`, `src/providers/codex-model.ts`).
    When a clause was added to the sentence, the rows came back, one
    between every two commands, and no test said so. The reading now
    takes both wordings to the end of the line and is tested with the
    sentences as they are written, but the two are still kept in step by
    hand.

- **What a run uses of a ChatGPT plan: the cause is fixed, and a
  run of hours has not been measured since.** In the run of the night of
  December 8 to 9 the conversations on GPT via Codex made 2,040 model
  replies in 3.4 hours and sent about 263 million input tokens, none read
  from cache, because Rogue Scientist started Codex anew for every reply with the
  whole conversation. That took about 5% of the plan's weekly allowance in
  an hour. Each conversation is now one thread of Codex (see
  "Written, and not yet seen in a real run"). What is left and not built:
  one that leads still begins a turn for every report of a path (172
  reports in that run, 134 of them given whole), and a conversation still
  grows to what the model takes at once before anything is cut.
- **A score checked locally was not the score Kaggle gave.** On December 9
  the best file of a run, 22.0773 by the run's own check with all 1,000
  puzzles accepted, scored 28.5113 on Kaggle. The check read the numbers as
  the text they were written in, up to 66 digits; Kaggle's entry reads the
  file as a table of numbers, and 517 puzzles no longer held. The one that
  leads found it within minutes of being told Kaggle's score, and wrote the
  file to 13 decimals with a clearance. Nothing in Rogue Scientist says that a check
  goes the way the competition's own entry goes: the row was marked as
  checked for three hours of work built on it.
- **A message the person had queued dropped a request for research paths.**
  In the same run the one that leads asked for two paths at the end of a
  turn, a queued message was sent first, the request was not acted on and
  only the screen said so. Paths asked for by the one that leads are now
  started all the same (`src/collab/helpers.ts`, held by a test, not yet in
  a run). Until then a fact for a running agent is better said with
  `/steer`.
- **A limit that named no time shut a service out for the rest of a run.**
  Z.ai, NVIDIA and the Gemini API each answered "too many requests" once in
  the first half hour of the run of December 8. None named a time, Rogue Scientist
  held each as "usage limit reached" until the agent said otherwise, and
  told the one that leads so with every request for paths: no path was given
  to them again in more than four hours. Such a limit is now said with how
  long ago it was said and that whether it holds is not known
  (`limitWords` in `src/core/limits.ts`), on the screen as "said a
  limit 4 h ago". Held by a test; the command line says it so at once, the
  rest after the next start of Rogue Scientist.
- **Claude read nothing of a conversation from its cache.** The Claude
  route was built as the Codex route was: Claude Code is started for each
  reply and given the whole conversation as one message of one text.
  Measured on December 9, 2026 with two requests on Haiku: the second, the
  first with 30 lines more, read 0 of 24,980 input tokens from cache and
  wrote all of them to it again. So every reply of a path on Claude was
  paid in full and more, for the whole run of that night (in one hour of
  it a path on Opus made 37 replies, and two on Fable at xhigh 9 and 3).
  The conversation is
  now sent as parts that stay as they were, one more with each reply
  (`claudeParts` in `src/providers/claude-model.ts`), and a real
  conversation through Rogue Scientist read 97% of its second and third reply from
  cache. See "What Claude reads from its cache" in
  [testing.md](testing.md). Each reply says it in the line Rogue Scientist records
  ("The whole conversation was sent: N input tokens, M of them read from
  cache", `claudeSent`). Held by `tests/adapters.test.ts` and
  `tests/model-harness.test.ts`, and seen in the run of December 9 after
  it was restarted on the same home at 05:57: a path on Haiku read 92% of
  its input from cache and a path on Fable 80%. Two things to know. Claude's
  command keeps its cache for 5 minutes by itself, and the replies of a
  path that asks for many steps at once came 7 to 20 minutes apart, so
  Rogue Scientist starts it with the cache kept for an hour
  (`ENABLE_PROMPT_CACHING_1H`; measured, a request 7 minutes after the one
  before read 24,684 of 25,084 tokens from cache). Writing to that cache
  costs more than to the one of 5 minutes, and only what is new is written.
  A reply more than an hour after the one before is still paid in full.
- **An attempt with no score was said to have failed.** A row of the score
  file with a note and no score is a trial that gave none. Rogue Scientist counted
  it with the attempts whose score is NaN or infinite, and told every path
  that started so: "5,043 of them failed: their scores are NaN or
  infinite" (the run of December 9, 2026, 06:54), when hardly one had. The
  Board said the same number as "failed", as a warning. Such rows are now
  counted apart ("5,043 of them have no score", and on the Board "no
  score" beside "failed"; `unscored` in `readScore`, `src/board/score.ts`).
  Held by `tests/board.test.tsx` and `tests/attempts.test.ts`, and not in
  the window of that run: it was not restarted for it.
- **A score file that grows by a row for every small trial.** In the same
  run two paths wrote a row with no score for each layout they tried: the
  file went from 3,853 rows to 10,003 in half an hour, 3,305 of them from
  one path in five minutes, and stood at 5.8 MB. Nothing broke then. Rogue Scientist
  read the score file whole up to 32 MB (`FEED_LIMITS.score`); past that
  a Board that opens read its last 8 MB, and the judge and what keeps a
  goal read nothing of it. The run passed 32 MB at row 70,571, after 19
  hours: `roguescientist lines` then said "0 attempts by paths" of 113 paths, and
  `roguescientist paths` said "No row of its own is in the score file" of a path
  that had written 8,586 rows. The limit is now 256 MB, and the file is
  read once and then only where it grew (`heldScore` in
  `src/board/judge.ts`): every part of Rogue Scientist read all of it anew, several
  of them every few seconds. On a copy of that run's file (34 MB, 72,360
  rows) the first reading took 66 ms, a later one with a row added 11 ms,
  and one with nothing added under a millisecond. Held by
  `tests/judge.test.ts`, and `roguescientist lines` read on that run's record said
  "72,110 attempts by paths". Not in the window of a run yet. Above 256 MB
  the file is still not read, and still nothing says so. Not changed: what
  Rogue Scientist should say to a path that writes thousands of rows, and whether it
  should say anything, is not decided.
- **A best score that stood still was said nowhere where sub agents work.**
  Where an agent leads sub agents, what to do about a score that stands
  still is its own choice (decision of December 7, 2026), and how long it
  has stood is meant to be there for it in `roguescientist goal`. It was not:
  Rogue Scientist counted only the turns it opened itself, and the turns of one
  that leads are opened by the reports of its paths. In the run of
  December 9, 2026 the best had not moved for five hours and 13,000
  attempts and `roguescientist goal` said nothing of it. It now says when the best
  was written and how many attempts were written since ("The best was
  written at 01:42, 6h 56m ago: 13,703 attempts were written since, and
  none is better", `goalStands` in `src/board/keep.ts`). Held by
  `tests/keep.test.ts` and read from the command in that run's folder; no
  agent has been seen to read it yet. Rogue Scientist now also says it unasked to
  the one that leads, when the best has stood as long as it took to reach
  and then each time it has stood twice as long (`stoodSaid`, decision
  20). That is held by `tests/keep.test.ts` and not yet seen in a run: it
  needs Rogue Scientist started again. Still open: what the one that leads does
  with the fact, and whether a goal that the paths' own bounds put out of
  reach should be put to the person.
- **A Colab job whose machine was given back at the end of its time.** A
  job is stopped when the time of its machine is over, and the machine is
  given back at the same moment. Where the machine went first, the job
  could not be asked any more and stood as "disconnected" with "Session
  not found", as if its end were unknown (once in 85 Colab jobs of the run
  of December 9, 2026, for a job started 145 seconds before the end). It
  now reads as stopped at the time limit, with the time
  (`src/compute/colab.ts`). Held by `tests/colab-compute.test.ts`, not yet
  seen in a run.
- **A reply spent on nothing but waiting.** One command of an agent is cut
  at 120 seconds, so an agent that waits for a job of twenty minutes asks
  again and again. In the run of December 9, 2026 a path on Claude Opus made
  53 replies an hour, and 27 of its 36 tool calls in one hour were waits;
  each of those replies was sent its whole conversation. Two paths on Fable
  put several waits into one reply and made 7 and 9 replies an hour. What
  such a waiting reply uses of the person's plan is not known until the
  count above is seen in a run. Not built: a wait that lasts until the job
  ends and is broken off when something is said to the agent.
- **The score.** The best result from Rogue Scientist's own search is 22.83, from a
  grid baseline of 28.94. Published packings reach about 22.08.
- **A result from outside is told from one made here only where its row
  says so.** A result from outside that is held in the project counts like
  every attempt, and the Board says "from outside" beside it
  (2026-12-12). The label is the row's own `"origin": "outside"`. In one
  run a path imported published packings and logged them as an attempt of
  its own, with no such label: nothing in Rogue Scientist catches that.
  - Before that day such a result was shown as "from outside, not
    counted", and the lead of a competition run kept the published
    programs out of its work for a day: of about 457 hours of compute,
    1.5 started from them.
  - Seen in one real run, where the person told the lead to take the
    published programs as they are. Not seen: a lead that does so from the
    sentence at its start alone, with no word from the person.
  - Rows written before that day with `"origin": "reference"` for a file
    that is held stay a number beside the work until a row says
    otherwise.
- **Wider work has not yet meant a score reached sooner.** On December 8
  the first 12 minutes held 42 experiments where the run before held 17,
  with four times the compute time, and the best score at that point was
  24.29 against 23.40. One run each proves nothing either way. The time to
  reach a score is the measure the product is held to
  ([product.md](product.md#how-to-tell-whether-it-works)), and no run has
  yet shown it improved.
- **Light models think long with their compute unused.** A path on a light
  model can spend minutes on an idea before its first experiment. The lead
  is told once, and again after twice as long, and it then tends to take
  cores from that path. Whether that is right is left to the lead.
- **An experiment's score counts only from the score file.** An experiment
  that prints a score and writes no row shows its last line in the tree and
  is not an attempt on the Board.
- **When the service of the one that leads runs out, the goal stands
  still.** On December 8 the ChatGPT allowance was used up 40 minutes into
  a run: four paths and the lead failed within a minute, one Claude path
  worked on alone, and nothing took the goal on until the person wrote 17
  minutes later that the service was back. Rogue Scientist now reads that answer of
  Codex as a limit with its time; it does not yet hand the goal to another
  model.
- **A path can fill the score file with rows that have no number.** In the
  same run a path wrote a row for every trial, 404 of the first 451 rows.
  The list of attempts now folds them into one row; the count of attempts
  ("tried") still counts each.
- **Matching the published packings is not beating them.** From one
  sentence and a target of 22.03 the lead took the best public bank
  (22.0787) as its start within 13 minutes, and in two hours and 470
  experiments the paths tightened it by 0.00000004.
- **The lead does not always refill the swarm.** When paths end it sometimes
  works on alone while models stand without a path. It is told which models
  have no path with the result of every request for paths, and a path's
  failure now reaches it at once: on December 8 a failed path was replaced
  within 20 seconds. Paths that end one by one over a long run have not been
  watched since.
- **A project can come to hold two Pythons** (the computer's own and a new
  environment) with different packages, and agents start scripts with the
  wrong one: most of the failed jobs of one run. A failed job on this
  computer is now told which programs the project's other jobs ended well
  with. That line has not yet been seen to change what an agent does.
- **Memory in the window of a long run: 4.0 GB after 4 hours.** Read on
  2026-12-09 from the Rogue Scientist of the run of that day (started 14:38, a score
  file of 34 MB), against 450 to 690 MB the night before with a file of 732
  rows. Not looked into. Until that day every pane read the whole score
  file anew every two to five seconds, which is now read only where it
  grew; whether that was the cause is not measured.

**Written, and not yet seen in a real run**

- Research paths that go on after a restart (2026-12-15). Until then a path
  at work ended with the window, and the lead started new ones. Now what a
  path was asked is kept beside it, and at the next start it goes on in its
  own conversation for the minutes it had left (`Helpers.resume` in
  `src/collab/helpers.ts`). Tested with the simulated agent only. What to
  look for in a real run: whether a model whose turn was cut in the middle
  of a command picks the work up, and whether a path of a provider that
  keeps no thread of its own (read from the stored conversation) does.
- A "Finished:" said early (2026-12-15). On Kaggle Titanic the agent said
  the work was finished 3 and 10 minutes into an hour, on the ground that its
  gains were inside the noise of its measure; the model asked to look agreed
  in seconds, because the question it was put named that as a reason. The
  question no longer does, it says the minutes left, the agent hears the
  facts that stood (minutes left, paths started, directions with no answer),
  and the model is told that it uses far less than it knows. Tested; whether
  the agent then works on through the hour is to be seen in a real run.
- Two abilities of the start of a run: the view across fields in the
  question to a mind from outside, and the lines of work said with the
  result of a request for paths. Whether what the one that leads starts
  next is of another kind for either is the thing to look for. Other minds
  asked before the first path were a third until 2026-12-15: now the lead
  asks one when it judges it worth it (`roguescientist think`), and whether
  it does, unprompted, is not yet seen in a real run. In a Kaggle Titanic
  run of 2026-12-15, with nothing in the task against help, it asked no
  view and no survey in the six minutes before the run was stopped: it
  wrote the known method from what it knew and, in its first three
  minutes, started seven research paths of both families, five open ones
  on light models and two narrow questions on strong ones.
- The noise of a measure, the gate while the best stands, and what a
  plateau is said with (2026-12-10). All three are tested and none was used
  by a real agent. They were tried on a copy of the record of the ShareChat
  run of that day, read only. What that showed, and what stays open:
  - The plateau's facts read, for that run: "1,093 jobs ended since then:
    half of them ran 1.4 s or less, and the longest ran 25 min. 6 of them
    asked for a GPU. 16 research paths were started since then, with 16 to
    45 minutes each: a path may have 60. ... Kaggle: 28.4 of its 30 GPU
    hours of this week are left." Whether a lead that reads this runs
    longer experiments is the thing to look for.
  - The gate while the best stands reads the words of a task. Of that
    run's 17 later paths it takes 3 as joining the most worked line, and
    not the four whose task was to explore on their own, which the
    Analytics page put into one line afterwards. A path with an open task
    is alike in what it does, and that is not known when it is asked for.
    The groups of the page were tried as the measure and taken out: they
    are relative, and held a path that read the published records.
  - The noise is the lead's own figure and nothing checks it. A lead may
    write 0 for a measure that is not exact, and every best is a gain
    again. The first real lead to read the instruction did (2026-12-11,
    three minutes into a run): "noise": 0 beside an ROC-AUC on a holdout of
    421,164 rows, with the note "deterministic repeated fit and checker".
    The instruction had said "0 where the measure is exact (the same input
    always gives the same number)". It now says that a score worked out on
    a sample has noise also when the program repeats itself, and that 0 is
    only for a score with no sample in it. Whether a lead then writes a
    figure it has measured is the thing to look for.
  - The second wording asked how far one score differs on another sample.
    The lead of the next run (2026-12-11) wrote the standard error of each
    ROC-AUC, 0.0013, into every row, while its own paired interval for a
    gain between two models on the same rows gave a noise of about 0.0002.
    Read against 0.0013, a gain of 0.00098 with a paired standard error of
    0.00014 was "within the noise" and a standstill was announced. The
    instruction now asks for the difference below which two scores cannot
    be told apart, between two methods on the same rows and between two
    seeds, and a row is read against the noise it says itself. Told so by
    the person, that lead took back all 23 rows and wrote them again with
    the paired noise of each: the record has no lighter way to correct
    what a row said beside its score, and the attempts were counted twice.
    It wrote one standard error as the noise, so a gain of little more
    than one is a gain: in the next half hour two bests of 0.00003 and
    0.00001 were counted, at 1.5 and 1.4 standard errors, among 115 rows of
    which half were blends into the best. The lead itself judged better
    than its rows ("about the same size as the variation across seeds",
    "neither result warrants another look at the confirmation labels").
    The instruction now says that the noise is a threshold and more than
    one standard error. That lead was not told: the window it ran in could
    not be typed into.
  - A path wrote its own rows with the paired figure in the note and no
    "noise". Such a row is read against the noise of the measure.
  - Noise says how far two measurements of one thing differ. It does not
    say how much a best gains from being the best of many tries on one
    holdout. In that run the lead said itself that it had scored about 80
    attempts on one holdout and asked for a fresh one.
  - The lead's own experiments are held back by neither gate.
  - Of a score file too long to be held whole, a row that says the noise
    stays (as a row with a score does), but where the rows with a score are
    themselves too many the earliest go, and the noise with them: the
    Board then lists every best as a new best. The goal and the gate read
    the whole file and are not affected.
- A direction the lead looked at itself (2026-12-11):
  `roguescientist directions done NAME "what it showed"`. Written after a
  lead worked five of 24 directions itself and could only set them aside
  ("set aside: Executed centrally: 768 paired replicates"). Tested, and
  not yet used by a real agent: a lead learns of it from the last line of
  `roguescientist directions` and from what it is told when it starts.
- Keeping the computer awake, and time slept left out of the counts
  (2026-12-11). Written after a Mac went to idle sleep 22 minutes into a
  run and slept for 1h 51m: four paths were ended "after the 60 minutes
  their task gave them" having worked about 15, two before any report, and
  the lead's turn was stopped for 20 quiet minutes. Tested, and not yet
  seen over a night. Open: a closed lid on battery still sleeps the
  computer (the time is then left out and said); a job's own deadline still
  runs on the clock; a job on Kaggle or Colab that ended while the computer
  slept is read when it wakes; nothing keeps a Linux computer awake.
- **A submission is hard to find and to tell apart when it is approved**
  (2026-12-11, the first one a real agent prepared and a person had sent:
  see the live checks in [testing](testing.md)). The lead wrote "ready for
  approval in the Inbox"; the Inbox has no such row. The request is in the
  Research library under "Review requests", which opens from the word
  "Research" in the top bar or from the command "Browse Kaggle and Hugging
  Face": no command is found by "submission", "request" or "research".
  Six requests were pending, five of them prepared in the night at the
  lead's own exports, and each row read "sharechat · predictions.csv ·
  pending" with only the last six letters of its id to tell it by: not the
  folder the file came from, not its job's name, not when. The score came
  back through `roguescientist research scores ID`; nothing said it to the
  lead, which was told by the person.
  Built the same day: a command "Review submission and publication
  requests"; the library opens on its requests while one is pending; each
  request has a second row with its job's name and when it was prepared;
  the answer of `research prepare` says where the person approves and that
  it is not the Inbox; and Kaggle's score is said to the one that leads,
  once, when it is final. Tested, and not seen in a run. Open: a pending
  request is no row of the Inbox.
  In a later run (2026-12-12) fifteen requests stood pending, one for
  each time the score had improved, and a request still reads as a job's
  name, a byte count and a checksum: the person could not tell what was
  asked of them. Built that day: a request that is prepared takes the
  place of those that waited for the same destination; a request is a
  card with the score of the file, what was checked of it, when it was
  made ready and one line about it, with Send and Remove; and the top bar
  says "▲ 1 to send" while one waits. Tested, and seen in a real run with
  sixteen requests in its record, of which one card was shown, and one
  request sent from the card and scored by Kaggle. Not seen: a line an
  agent gave with `--note`. The library had opened as a pane in the
  column of the sub agents and taken their rows, and the person asked
  what a window of that name was for. Built the same day: a request is a
  row of the Inbox under "Needs you", answered there with Send or Remove
  as a permission is with allow or deny, and counted in "● 1 needs you";
  the Research library is taken out, with the word "Research" in the top
  bar; Kaggle and Hugging Face are connected in Settings, and the welcome
  screen says where Kaggle is not connected. Tested and seen on a
  simulated screen, and then in a real run: a request that waited was
  sent from the Inbox and scored by Kaggle (see testing, "A request sent
  from the Inbox"). Not yet seen in a real run: a request removed from
  the Inbox. Open: the card says "score
  here" under the figure and not what the score measures; the name of the
  competition is its short name on Kaggle; a saved layout that held the
  library shows an empty pane in its place.
- **Nothing makes a notebook of a result for a reader** (2026-12-11, the
  close of the same run). A job on Kaggle is a private script that
  Rogue Scientist wraps and runs; no command puts a notebook on the
  person's account for others to read, and nothing says to the lead what
  such a notebook is. Asked for "each solution as a Kaggle notebook", the
  lead packed code and trained model into one compressed block inside a
  script, 161 MB for one of them, which Kaggle ran and no person could
  read. It wrote readable ones when told who reads them. The notebooks of
  that run were put on Kaggle by hand, outside Rogue Scientist. Open:
  whether a release of the kind "notebook" belongs beside the submission,
  the model and the dataset, with the same request and the same yes from
  the person.
- **A rule of the task is not a limit on what is tried** (2026-12-11). The
  run above held itself to the competition's rule that a prediction reads
  only its own row, took the first prize among eligible entries as the best
  known of others and never showed the person the leaderboard's 0.92658. A
  write-up it read in its first minutes says such a model stops at about
  0.841, where the run stood for nine hours. The person who ran it: some scores are
  legitimate and some are not, and that is no reason not to attempt them.
  Now the one that leads is told at its start that such a rule decides
  which results count and not what is tried, that the brief names both
  bests, and that a result which breaks the rule goes under a measure of
  its own with `"breaks"` in each row; the reader keeps what the best row
  says and a line under the chart says it. Tested, and not seen in a run.
  Open: a request to submit does not say whether its file keeps the rule,
  since no request is tied to a row of the score file; nothing checks that
  a row which breaks a rule says so.
- A real gain is seen when its row is written (2026-12-11). The score was
  looked at every five minutes, so "A real gain" came up to five minutes
  after the row. Now the look comes with the next half minute in which the
  score file was written. Not seen in a run.
- A research path cannot change what the score file measures (2026-12-11).
  The rule was "the measure is what the last row with a number calls it".
  In the same run a path wrote the difference between two models, 0.000033,
  as a score under a name of its own, beside 409 scores of the development
  measure. The file was read as that measure at once: the chart and the
  best were of one row; the lead was woken with "A real gain: path
  "shared-residual" wrote a score of 0.0000330716618"; what had been said
  of the standstill ten minutes before was forgotten, so that the sentence
  and its round of eight minds came a second time at 09:06, fifteen minutes
  after the first; and the lead wrote
  rows to bring its measure back, the best row twice more, and took rows
  back to undo them, about eight rows in all. The path did it twice more. Now the measure
  is what the last row with a number of the one that leads calls it, a
  first score of a measure is never said as a gain, and a path is told
  where a number that is no score belongs. Tested, and not seen in a run.
  Open: a row that named a measure and was taken back still names it; an
  agent that works alone and writes a diagnostic as a score still changes
  its own measure with it.
- The time a best score has stood is time worked (2026-12-11). In the same
  run a gain came 4h 21m after the goal began, of which the Mac had slept
  or the program had been closed for 2h 38m. The sentence about a best that
  has hardly moved is due when the best has stood as long as it took to
  reach, so by the clock it was due at 08:49 and by the work at 06:11: in
  those 2h 38m more than 200 attempts were written, and no view from
  outside had been asked since 03:35. The
  time slept and the time closed are now kept with the home and left out of
  both lengths, of the hour before a further round, and of the minutes of a
  view from outside. Tested, and not seen in a run: a home that was open
  before this has no record of its earlier nights. Open: `roguescientist
  goal` and the Board still say how long a best has stood by the clock.
  A question this leaves, not decided: the time a gain "took" is counted
  from when the goal began, so the later a gain comes, the longer the
  wait before a standstill is said (a gain in the fifth hour: five hours).
- What was found, said at a plateau (2026-12-15, repaired 2026-12-16). With
  the sentence of a plateau the lead reads how the latest report of each path
  of its study begins and the findings and set-aside reasons of its brief.
  The minds from outside are given the same, the goal said as the person's or
  as the lead's, and what the brief says the work may use and must keep. The
  history (earlier answers, the paths' names, what they would try) shares one
  room. All of it is of the study asked about, and a path's rows are its own
  by who was writing when they came. A refutation and a reason for setting
  an option aside stay beside a path that says the opposite. A plateau, a
  real gain and the answers of minds wait while the lead waits for the
  person, a judge (also one that runs by itself) or a usage limit. Answers
  that come then are held and said once it can, where the best still stands.
  Seen in a run (Kaggle's Titanic data, December 15, on the code before the
  repair, see [testing](testing.md)): the lead took the message, checked
  where the held-out errors lie, answered 26 directions and started a path of
  another kind. One run, compared with nothing.
  Said too broadly before the repair, and corrected: that a plateau waits
  while a judge runs (only a judge that gave no verdict was checked, and
  answers that came during a wait for the person began a turn), and that only
  the goal's own work was given (the brief, the ideas, the paths' names and
  the person's first words were read from the whole conversation, and a path
  was given the rows of an earlier path of its name).
  Open:
  - Held answers are kept in memory: where Rogue Scientist is closed while
    they wait, they are not said after the restart, and the plateau stays
    kept as said.
  - Closed on December 16: `roguescientist paths`, `roguescientist path
    NAME`, `roguescientist lines` and the account at a path's end read a
    path's rows as the plateau does, by who was writing when a name was
    used twice. Left: a project with no record of who wrote its rows has
    none of a reused name placed, and they are said as "cannot be told".
  - A row a path marks as a result from outside counts toward the best and
    not toward that path's own best. In the Titanic run the sentence named
    the best, 0.8994, and the same message gave its path's best as 0.8547.
  - The lead's room of about 1,600 characters held two reports and three of
    the brief's thirteen entries in that run; the rest were counted. What was
    refuted or set aside now comes first.
  - Path tasks that begin with the same lines give the paths names that say
    nothing in the list ("haiku-b · … Score file: append one JSON line…").
  - A real gain made while the lead could not take it, before the first look
    of its goal noted where the score stood, is not said.
  - Whether the findings change which experiments a lead chooses is
    unmeasured: that needs matched runs with and without them, with the
    scoring repairs of the earlier review in both.
- Directions, the line against itself and the spread (2026-12-10). Seen
  once with real models (see the live checks in [testing](testing.md)):
  minds ended their answers with the lines asked for, and the one that led
  took every direction up with a path. Not seen in a run: two minds naming
  one direction in other words, a direction set aside, the spread and a
  line's own tally with real attempts (the run was stopped before a path wrote one), and an
  attempt written with no score. The spread and the directions with no
  answer are on the Board, under the heading of the Attempts card; the
  rest is said by `roguescientist lines` and `roguescientist directions`, and none of it is on
  the Analytics page yet.
- The Analytics page. `roguescientist lines` was run on the record of
  the run of 2026-12-09 (86 paths, 42,805 attempts, 0.3 seconds). The page
  itself was seen only on a throwaway home with that run's tasks, drawn in
  coloured halves of characters. Not seen: the page in Ghostty with the map
  in pixels, a click on a dot there, and the page standing open for hours
  beside a run. It reads the whole score file again whenever the file was
  written and the page looks (every five seconds), as the Sub agents pane
  does every two; what that costs beside a file of 40,000 rows is not
  measured. The groups change when a path is added: on the run as it grew
  they agreed 0.79 of 1 from one size to the next.
- Sub agents starting sub agents of their own. They are told they can; none
  did, in any run.
- A conversation on GPT via Codex kept as one thread
  (`src/providers/codex-thread.ts`). Seen on December 9 in one real
  conversation of eight replies through Rogue Scientist's own tools: the whole
  conversation went once, each later call carried only what was new, and
  the last reply had 20,352 of its 20,504 input tokens read from cache. Not
  Then seen in the run of that night, started again on the same home: the
  first 28 replies had 95% of their 1.3 million input tokens read from
  cache. Not yet
  seen: a run of hours with many conversations on the one server, a thread
  begun anew because Rogue Scientist shortened a conversation, and Codex shortening a
  thread on its own. The fall back to the old way was seen once, when the
  server did not start.
- A goal that waits for the person. When the one that leads ends a reply
  with "Need from you: ...", the goal stays, the paths go on and Rogue Scientist asks
  it to go on again after the person has written. Written after the run of
  December 8, 2026, in which that line ended the goal and two paths with it;
  held by `tests/keep.test.ts`.
- A reasoning effort for one path (`effort="LEVEL"` in the request), taken
  by GPT via Codex and Claude, and "fable" in the list of Claude's models.
  In the run of December 8, 2026 a path ran on `claude-fable-5-2` when the
  lead was told the name, at Rogue Scientist's own effort. The effort of a path is
  kept while Rogue Scientist runs and not across a restart.
- Refusals that pass in seconds. A service reached through the shared model
  loop that answers "too many requests" (HTTP 429) or "overloaded" (502,
  503, 504, 529) is asked again: after the time it names when that is two
  minutes or less, and after 5, 10, 20 and 40 seconds when it names none. A
  time further off ends the turn as a usage limit, as before. Written after
  five paths ended this way in the run of December 8, 2026; held by
  `tests/adapters.test.ts`. Seen in the run of December 9, 2026: paths on
  Groq, Z.ai, the Gemini API and NVIDIA waited and went on.
- A refusal for size. A service reached through the shared model loop that
  answers that the request is too large (HTTP 413, or 400 with words about
  the context length) gets the conversation again with its oldest parts cut,
  to the share of its size the service names ("Limit 8000, Requested 13463")
  or by three tenths where it names none, and the conversation is kept under
  that size from then on. The turn ends with the service's words only when
  nothing is left to cut. Written after a path on Groq's
  `openai/gpt-oss-20b` ended on that answer in the run of December 9, 2026;
  held by `tests/adapters.test.ts`. Not cut: the task that began the
  conversation and what the model has not read yet, so one command output
  that is larger than the service takes at once still ends the turn.
- A Colab machine that is slow to come. Colab's command waits 120 seconds
  for one request for a machine, then looks whether the machine came all the
  same, and asks up to four times. Rogue Scientist stopped that command at 120
  seconds, the moment of its first look: in the run of December 9, 2026 a T4
  came after the cut with no name, stood unused on the person's account, and
  the path that was to use it was kept from Colab. The command now has up
  to 10 minutes. Seen in that run after the change: a T4 asked for and ready
  in 11 seconds. A machine that takes longer than 120 seconds has not been
  seen since.
- A notebook that waits in Kaggle's queue. Kaggle takes a notebook and may
  start it much later, and it counts the time limit from that start. Rogue Scientist
  showed such a job as running from the moment it was sent, counted its time
  from then, and gave it up as lost 60 seconds after that time: in the run
  of December 9, 2026 two notebooks that asked for a GPU stood in Kaggle's
  queue for more than 25 minutes, the path that sent them was told it ran
  two experiments there, and one was given up before it began. A job now
  reads "queued" while Kaggle has not started it, its log says so, and its
  time limit runs from the first look that finds it started. Seen in that
  run after the change: the job that was given up, looked at again, read
  "queued"; Kaggle started both notebooks 2 hours 4 minutes after they were
  sent, they read "running" from then with their time counted from that
  start, ended well after 12 and 20 minutes, and what they wrote came back.
  Rogue Scientist looks every four seconds, so the start it names can be that
  much late. Why Kaggle kept them waiting is not known to Rogue Scientist, and no
  time is set after which waiting ends: whoever sent the job stops it.
  Kaggle counts the looks, and after an hour of them it answered "429 Too
  Many Requests": both watches ended as lost on that one answer. A look
  Kaggle does not answer (429, a 5xx, a broken connection) is now made again
  after a wait that grows from 15 seconds to two minutes, and a notebook in
  the queue is looked at every 20 seconds and not every 4. Seen in that
  run after the change: Kaggle answered 429 to a look once more, the log
  said so, and the watch went on.
- Kaggle's sign-in running out in the middle of a run. A sign-in made with
  `kaggle auth login` holds an access token of 12 hours, and Kaggle's
  library (2.2.5) asks for a new one 30 minutes after it has run out, not
  before. For that half hour Kaggle refuses every call: in the run of
  December 9, 2026, from 02:46, jobs ended on "401 Unauthorized" and four
  notebooks that were being watched were given up on "Permission
  'kernels.get' was denied". The watcher (`sign_in` in
  `src/compute/kaggle-job.py`) now asks the library to renew the token when
  it is within five minutes of its time, and once more when Kaggle refuses a
  look for the sign-in. It writes the person's `~/.kaggle/credentials.json`
  as the library itself does when it renews. Seen in that run: Kaggle
  answered again at 02:59, 17 minutes before the library would have renewed.
  Not seen yet: a watch that outlives a token and signs in anew by itself. A
  sign-in by key does not run out and is left alone.
- A request Colab answers with "HTTP 503", which it gives when it has no
  such machine (a free T4, twice ended by Colab before its time and then
  not given again, 05:00 on December 9, 2026). The lease stood as "Rogue Scientist
  will keep checking the session list" for the 45 minutes of its time and
  read as a machine that might still come. Where Colab's list, read after
  that answer, holds nothing that was not there before, the lease now ends
  at once as failed with Colab's words. Held by
  `tests/colab-compute.test.ts`, and seen in that run: the next two
  requests, answered the same way, ended at once.
- A lease on Colab whose request was cut, when its time is over and Colab
  lists nothing that came of it, ends as failed. Before, Rogue Scientist went on
  asking Colab's list every 15 seconds without end. The words about an
  unnamed runtime now name it. Held by `tests/colab-compute.test.ts`, and
  seen once in the run of December 9, 2026: the lease of the cut request
  ended 45 seconds after its time was over. It ended as "released" and not
  as "failed": a lease taken up again by a new worker no longer knows that
  its machine was never given.
- The summary of a long conversation, beyond one check with Codex and a
  list of numbers to keep (see the live checks in
  [testing](testing.md)). Not seen: what a model keeps of a research run,
  where the reasons matter and not only the results, and the summary with
  Claude, Grok or a plain endpoint. The words Claude and Grok refuse a
  conversation with ("Prompt is too long", "maximum prompt length") are
  read from what their services say and have not been met in a run.
- The shortening of a long conversation for Codex at its real limit of
  1,048,576 characters. It was seen working with the limit lowered for a
  test (340,394 characters cut to 226,970, and the lead carried on).
- Kaggle inputs above about 0.4 MiB travelling as a private dataset.
- The two refusals before a job starts (a program that is not on this
  computer, a script not named as an input for another machine). Both were
  tried by hand in a scratch project.
- `ROGUESCIENTIST_JOB_ID` on Colab and Hugging Face. It was checked on this computer
  and with Kaggle's runner script run locally.
- The message to a path whose turn ran nothing, with a real model.
- "Too many requests" from an agent's service, said with the result of a
  request for paths. The service did not answer so again after it was built.
- The header of the Sub agents tree in a pane too narrow for it, where its
  second half goes to a line of its own.
- Which idea grew from which. Nothing records it, so the tree lists a
  path's ideas and does not join them.

**The operating system**

- **A Mac with its screen locked for hours.** In one unattended run every
  Rogue Scientist command hung after about three hours: programs started under
  Terminal could no longer read `~/Documents`, where Rogue Scientist's code was, until
  the screen was unlocked. Nothing was refused and nothing was logged by
  Rogue Scientist. For a long unattended run, keep Rogue Scientist's code and the project
  outside `~/Documents`. With the screen locked, Ghostty cannot open a
  window either, so a run has to be started before the screen locks.

## Gemini API models

- **A limit of one model is held as a limit of the whole key.** Google counts
  each model apart, and a free project has no allowance for the pro models:
  they answer "over the quota" at the first request. Rogue Scientist records a
  reached limit for an agent, not for one model of it, so after one request
  to a pro model the Gemini API is shown as at its limit though its flash
  models answer. The limit carries no time, so paths are still started.
- **The list holds models a new project cannot use**: the 2.5 models
  answered that they are no longer available to new users.
- **"High demand" ended a path.** Four flash models answered HTTP 503 in
  the check of December 8, 2026, and in the run of that evening a path on
  `gemini-flash-latest` ended on it one second after it began. Since then
  Rogue Scientist waits and asks again (see "Refusals that pass in seconds" under
  "Written, and not yet seen in a real run"). Not seen in a run since.
- **A path was started on a model Google no longer offers.** In the same run
  one that leads named `gemini-2.5-flash`, which Google lists and answers
  with HTTP 404 for a new project. The path failed and the lead heard it.

## Z.ai models

- **"Overloaded" and "no balance" read as a usage limit.** Z.ai answers both
  with HTTP 429, and Rogue Scientist says "its usage limit is reached" before Z.ai's
  own words. The words are right there, the heading is not. In the run of
  December 8, 2026 a path on `glm-4.7-flash` ended on "temporarily
  overloaded" in its first second. Rogue Scientist now waits and asks again four
  times before it says so.
- **The kind of key cannot be changed without pasting it again.** A key
  said to be of a GLM Coding Plan by mistake goes to the wrong address until
  `roguescientist zai login` is run again.
- **Which models are free is written into Rogue Scientist** from Z.ai's price list of
  December 8, 2026. When Z.ai changes it, `ZAI_FREE` in
  `src/providers/zai.ts` has to follow.

## Groq models

- **A free organization's tokens by the minute are few for a long
  conversation.** Groq's table of limits on December 8, 2026 gives a free
  organization 8,000 tokens a minute on several models. A first request of
  Rogue Scientist with its tools was about 2,150 tokens and was answered; a request
  that carries a long record with it can be more than a minute's worth.
  Groq's refusal of one was seen in the run of December 9, 2026 ("Request
  too large ... Limit 8000, Requested 13463", HTTP 413) and ended the path;
  Rogue Scientist now cuts the conversation to what Groq names and asks again (see
  "Written, and not yet seen in a real run"). A path so cut holds about
  7,000 tokens and goes at one request a minute. What was seen, in the run of
  December 8, 2026: the second request of a path on `openai/gpt-oss-20b`,
  seconds after the first, was refused with "Limit 8000, Used 4145,
  Requested 4387. Please try again in 3.99s", and Rogue Scientist ended the path
  there. It now waits the time Groq names and asks again, so a path on a
  free organization goes at about one request in half a minute.
- **Which listed models take tools is known for one.** `openai/gpt-oss-120b`
  read a file through Rogue Scientist's tools on December 8, 2026. Groq's list does
  not say it for the others. A path started on one that does not fails, and
  the one that leads hears it.
- **Not seen in a run:** a research path on a Groq model that got further
  than its second request.

## NVIDIA models

- **The list holds models that do not answer.** NVIDIA's catalog says for few
  of its models what they can do. On December 8, 2026 two listed models were
  not found for a new account (HTTP 404) and one gave no answer in four
  minutes. A path started on one of them fails or stands still, and the one
  that leads hears it. Rogue Scientist does not yet drop a model from the list after
  NVIDIA has refused it.
- **NVIDIA's answer to too many requests names no time.** In the run of
  December 8, 2026 a path on `minimaxai/minimax-m3.1-flash` worked for three
  minutes and was then answered `{"status":429,"title":"Too Many
  Requests"}`, with nothing about when to ask again. Rogue Scientist ended the path
  there. It now asks again after 5, 10, 20 and 40 seconds and ends the turn
  only when all four are refused.
- **The key is given in a terminal** (`roguescientist nvidia login`). The model
  picker cannot take a pasted key.

## Not implemented

- **No background service.** Agents run as children of Rogue Scientist. Quitting
  Rogue Scientist stops them. Sessions can be resumed afterwards where the agent
  supports it, but nothing keeps running while Rogue Scientist is closed.
- **Keys inside command modes are fixed.** Global keys can be remapped; the
  single letters inside the Ctrl+G menus cannot yet.
- **No images or attachments** in prompts.

## Partly implemented

- **Prior work.** Every agent can search the web, open a page and note what
  a work holds, every search, page and note is kept in the project's
  record, the lead can ask for a literature survey (`roguescientist survey`),
  and the Prior work page shows it by lines of work. What is not there yet:
  - One service carries searches, the Claude subscription. Where it is not
    signed in or is at its limit, no agent can search, and no survey is
    started. Which other services have a search of their own has not been
    checked.
  - The survey runs only when the lead asks (since 2026-12-15). On
    2026-12-12 a lead with the search tools started five paths before its
    first search, which is why the survey had been made a step of the
    order. Seen on 2026-12-16, in a Titanic run led by Opus: the lead asked
    for a survey three minutes in, in the same command in which it read
    its paths and ideas, right after it had started four paths and before
    any of them had scored.
  - **Why the lead asked for a survey is not kept.** To come back to, at
    the person's word (2026-12-16: they asked why it was called, and then
    to have it noted and not built yet). `roguescientist survey` takes what
    to look for and no reason, the record keeps none, and the note in the
    conversation and the survey's card say that the agent asked and not
    why. A model that does not give the text of its reasoning leaves only
    what it wrote afterwards, which in that run said what the survey looks
    for and not why then. One way to close it, not decided: a second part
    of the command for the reason in the lead's own words, refused where
    it is left out, kept in the record and shown on the card and on the
    Prior work page. The same is missing for research paths (why this
    model, why this many) and for a question to another model.
  - Nothing reads a source again later to see what is new.
  - The lead cannot end a survey early, and a person can only stop it from
    its own conversation.
  - The survey runs on the lead's agent and model, and that one model
    reads every page itself. On a strong model that is a cost: in one real
    survey of 13 minutes its 125 tool calls returned 778,354 characters to
    the model. The search itself is already carried by the lightest model.
    Giving the reading to lighter sub agents, with the strong model only
    coordinating and writing, was talked about and left for later.
  - The survey's sentences and the notes are what an agent wrote. Nothing
    checks a note against its page or a sentence against its work, and the
    best claimed is not drawn on the Board or across the chart.
  - A line of work is joined between the survey's text and the notes by its
    name. Where the survey names a line in other words than its notes, the
    line stands twice: once with the survey's words and no works, once
    with the works and no words.
  - The page reads the survey by the five headings the skill asks for. A
    survey that kept none of them is shown whole, as one text.
  - `J` and `K` open the next work and do not scroll the page to it.
  - A source that only a search found is listed with the title the search
    service gave it, which can be a word like "html 1".
  - A page that a browser draws with scripts reads as empty (Kaggle's pages
    are such; `roguescientist research kaggle` reads those). A PDF is kept
    as a file and not read as text.
  - One paper has many addresses (its versions, its abstract, its PDF, an
    address with a query a redirect added) and each counts as a source of
    its own. In a real literature survey two works stood twice in their
    line of work for that reason.
  - The year of a note is the agent's reading. A page about a packing of
    1979 was noted with the year the page was last changed.
  - An agent that only thinks has no tools, so it cannot search.
  - Which services carry a search is set by `ROGUESCIENTIST_SEARCH` only,
    and the survey is switched off by `ROGUESCIENTIST_SURVEY=off` only:
    there is no row for either in Settings.
  - A research path is not asked to search. In the first real run with the
    tools, no path searched on its own.

- **Jobs after the window is closed from outside.** A quit with `Ctrl+Q`
  asks about the jobs still at work and can stop them (since 2026-12-16:
  before, a quit said nothing of them and left them all, and seven jobs of
  a window that was quit kept about two cores each for 14 minutes while
  another run on the same computer was at work). What is left:
  - A window that ends without the question (its terminal is closed, a
    signal, `Ctrl+C` twice) leaves its jobs at work. Its last line says how
    many, and how to stop them.
  - Which jobs are a window's is read from the conversations it has open.
    Two windows on one home that have the same conversation open each take
    its jobs for their own, and a quit of one can stop them.
  - A job on another machine that has not confirmed its stop within five
    seconds is said as asked and not yet confirmed. Its worker goes on
    asking after the window is gone.
  - The dialog with its third choice is checked at 110 columns. On a
    screen narrower than about 72 columns the row of choices is cut.
  - Stopping jobs at a quit has not been seen in a real run with a real
    agent's jobs, only with a job started by command in the tests.

- **Boards.** A board has seven kinds of panel: figures, a row for each run,
  lines, the score of an experiment, a layout of squares, a heat map of two
  settings, and the latest pictures the work saved. There is no scatter of
  runs, no histogram,
  and no tree of which run came from which. What else to know:
  - A board is opened beside its conversation only while that conversation is
    in a pane. Otherwise use "Open this conversation's board" in the commands.
  - The last line of a file is read once it ends with a line break. A program
    that never writes one leaves its last row out.
  - A CSV cell may not hold a line break, and a JSON line is read one level
    deep (`{"val": {"acc": 0.9}}` is the column `val.acc`).
  - At most 24 runs are read for one source, the last by name (144 for a
    source a heat map uses). A chart draws every run it has: four in colour
    and named, the rest as grey lines without names, so a grey run is told
    apart only by its place. Each is said on the board.
  - A board taller than its pane is scrolled. When the charts cannot all be
    drawn at a height they can be read at, each keeps 8 to 14 rows and the
    board grows; only a pane too short for that presses them smaller, and
    then the agent is told.
  - Whether a run has finished is not known. The board says when its file was
    last written.
  - A chart is drawn in real pixels only in a terminal that shows pictures in
    a pane. In Apple's Terminal, and inside tmux, it is drawn as coloured half
    blocks: readable, and coarse. The pixel form was run in Ghostty 1.4.0,
    where the pictures were sent and placed; it has not been run in Kitty,
    WezTerm or iTerm2. The captures `bun tools/shots.ts` takes are of the half
    blocks, because the capture tool's terminal shows characters only.
  - While its files are being written, a pixel chart is sent to the terminal
    again once a second (about 250 KB for a pane-sized chart). Over a slow
    connection, `ROGUESCIENTIST_CHARTS=blocks` avoids that.
  - A chart has keys for its scale and for smoothing, and none yet to look at
    a part of a run or to hide a run. The mouse does nothing on it.
  - The lines of a `plot` block inside a reply are still drawn with dots.
  - What Rogue Scientist tells an agent about its board is a message in the
    conversation, and the agent's answer is a turn like any other: it takes
    time and, with a paid agent, it is charged. It is sent at most three times
    in a conversation. It checks that files, rows and columns are there, and
    not whether the panels chosen suit the work.
  - A board whose program is still starting when the turn ends is reported as
    having no file. The message says that this may be so and asks for one line
    in answer.
  - Helpers are not told about boards. A helper is told where its asker keeps
    the score only when that file is there at the moment the helper starts.
  - The score chart keeps the baseline in view. Once the best is far below
    it, small later gains are a few pixels at the chart's edge: the figures
    and the list of attempts show them, the line hardly does.
  - What was tried before is told to a new conversation from the score files
    of its directory only, when it starts. A file above 8 MB is named and not
    summed up. An agent that logs its attempts elsewhere, or writes no note,
    leaves the next one little to go on.
  - A goal is kept in the store and taken up again by the next Rogue Scientist, but
    the agents stop when Rogue Scientist quits: no agent works while it is closed.
    Jobs go on. The lead is told which of its research paths ended with the
    closing, and what they had done is not carried over: in a real run
    (2026-12-12) four paths five minutes old were ended, two had finished a
    first run, and the lead started all four again under new names. The Sub
    agents pane says of each "ended without an answer", with the time it
    started, and not that the closing ended it. A
    goal does not stop a turn that is running when a named time is up. Eight
    turns in a row that Rogue Scientist asked for without a logged attempt end it,
    including when the work never creates the score file. Each go-on message
    is a turn and is charged as one.
  - A heat map shows the values of each setting that rows already hold: the
    grid grows as the sweep reaches new values, and a planned value with no
    row yet is not there at all. A value too long for its cell is written
    with fewer digits; the best is written whole under the map. A cell is two
    rows tall when the board fits its pane that way and one row when it does
    not; the heat map itself is not scrolled apart from the rest of the board.
  - An images panel orders pictures by their names, so
    files named `epoch-3.png` and `epoch-10.png` are in the right order and
    files named by a time of day are too, while files named at random are not.
    A picture is drawn as a whole, without a way to look closer, and an
    animated GIF shows its first frame. In a terminal without pictures it is
    coloured half blocks, a few dozen to a side: enough to see a shape, not to
    read text in it. A file that is still being written says it cannot be
    read until it is whole.
  - The judge judges the best row of `roguescientist-score.jsonl`, or the row that
    reaches a score the person named where the best is a result from
    outside, one row at a
    time, and takes the last number on the last line its command prints. It
    cannot tell that the files it reads were changed: an agent that may write
    in the directory may also write the judge's script, and Rogue Scientist does not
    check that. It runs outside the agent's sandbox, which is why it starts
    by itself only in `allow-all`. Its verdicts are kept while Rogue Scientist runs
    and are not stored.
  - The saved board (`board.txt` and the pictures) is written only while the
    board is in a pane, and a picture has no numbers on it: the scale is in
    the text.
  - Boards have been drawn from real runs with one agent, Codex 0.174.0 in
    Ghostty 1.4.0: a toy search of 90 seconds (18,001 rows), two searches for
    a packing of squares (Experiments 003 and 004, 1,636 and 3,820 trials),
    a next-character model kept working for four and then three turns, with
    the judge confirming each new best (Experiments 005 and 006), and a sweep
    of two settings (Experiment 007), a sweep of 96 pairs shared by two
    Rogue Scientist helpers (Experiment 008), and a small network learning two spirals,
    with a picture of its boundary saved every five seconds (Experiment 009).
    In 009 Codex showed the frames in an images panel and looked at them
    itself; the last three hid the first ten seconds, when the boundary
    changed most, which is why a panel can choose its pictures from the whole
    run, and a new conversation then did, without being told the name. In those Codex wrote the score file with
    notes, a score, a squares and a heat map panel, and opened its saved
    board, all without being asked. In Experiment 008 Codex, the only agent
    there, asked Rogue Scientist for two helpers of its own kind; in 006, when Rogue Scientist
    offered helpers only where there were two kinds of agent, it used a
    subagent of its own. In Experiment 010, a next-character model, Codex
    first used subagents of its own when asked for helpers; told the
    difference, it asked Rogue Scientist for two, twice, and each time combined what
    its helpers found (2.192417 to 2.182889, then 2.181812). The helpers
    logged their attempts through the experiment's own program, so what a
    helper is told about the score file has still not been needed by a real
    agent. What Rogue Scientist says about a board that does not
    fit its pane reached a real agent once (Experiment 008): Codex cut the
    sweep down to the pairs around the best to make it fit. In Experiment 011,
    a sweep of 16 runs, Codex kept everything the person asked for but read
    Rogue Scientist's source to find how a pane is shared, made eight plots to show
    every run, and twice drew its charts into one picture to make the board
    fit. Since then a chart draws every run, a board that cannot fit scrolls
    with its charts kept readable, and height alone is not called a problem;
    a new conversation then handed over Rogue Scientist's own charts, every run in one
    plot, without reading the source. In Experiment 013, a sweep of 18
    settings in a folder with no other experiment near it, Codex ranked its
    table with `"order":"best"` and coloured its plots by `goal` without being
    told; when the table dropped two of the settings it named to fit the
    pane, it took the settings off and later renamed the runs R01 to R18.
    Since then a table gives up its own columns before the named ones, says
    which had no room, and the hint says so. In Experiment 014, a random
    search of 30 attempts, Codex started its board on that: a ranked table
    with all four settings, and times along the bottom of the score chart.
    It also showed that a ranked table read only the last 24 attempts by
    name, and that a plot of the score file stood under Rogue Scientist's own chart
    of it; both are fixed. The message that says how many charts fit a pane
    has not reached a real agent since it was rewritten. What Rogue Scientist says about a board it cannot draw has been sent
    with the simulated agent only. No real run has been made with
    Claude Code. Every capture uses the simulated agent and the stand-in
    training program.
  - A score over time draws at most 1,200 dots of a long run: the lowest and
    the highest value of each stretch. The chart says how many, and its line
    is still the best of every value.
- **Sub agents.** Each sub agent is a conversation of its own, listed in the
  Sub agents pane of a Laboratory conversation and in the Agents pane, and a
  click on its row opens what it said and did. Subagents an agent starts
  inside its own program, and commands it leaves running in the background,
  can be drawn by the interface, but no model route of this version reports
  them.
- **Two windows on one home.** A second window, or `roguescientist run` in another
  terminal, can share one `~/.roguescientist`. A turn is driven only by the process
  that started it. The other one shows that conversation with a note that it
  is working or waiting "in another Rogue Scientist window or command", lists a
  request that waits there in its Inbox as something that can only be answered
  there, and offers no key that could not reach the agent (stop, queue,
  answer). When the turn has ended there, the conversation can be continued
  here. The limits:
  - The other window does not stream that turn as it is written. It reads the
    stored conversation about twice a second.
  - Its Inbox lists the requests that existed when it started. One raised
    later by the other process shows in that conversation's status line
    ("Waiting for an answer in another Rogue Scientist window or command"), not in the
    list.
  - A line the watching window adds to that conversation ("Not sent", "Not
    stopped") is stored in place, but the window that runs the turn shows it
    only after it has loaded the conversation again.

## Verified only against mocks

- **Other OpenAI-compatible endpoints.** Automated coverage uses a local mock
  server. Live coverage for this adapter includes token usage and a file read
  through OpenRouter. [Free-model test results](testing.md#openrouter-free-models)
- **Pi history.** The reader is tested against fixture files only. OpenCode
  and Antigravity were checked against the few real conversations present
  (three each), which is thin.

## Behaviour to know about

- **The fence round agents' commands covers what Rogue Scientist runs, not
  what an agent's own program runs.** On macOS (`sandbox`, on by default) a
  command of the tools every model shares (`run_command`), a search and a job
  on this computer write only in the project, Rogue Scientist's home, the
  temporary folders and the caches. Not fenced: Antigravity, which runs its
  own tools inside `agy`; an agent started over ACP with tools of its own;
  and the Claude, Codex and Grok programs themselves, whose own tools are off
  here. A tool that writes elsewhere by itself is refused: `pip install
  --user` (into `~/Library/Python`), a global `npm install`, Homebrew. A
  virtual environment in the project works. Where Rogue Scientist itself runs
  inside another program's sandbox, nothing more is fenced, and
  `roguescientist status` says so. Linux and Windows are not fenced.
- **A long conversation is summarised in what the model is sent.** When a
  model refuses a conversation for its size, or says its room is four
  fifths full, the same model writes a summary of the oldest part, and the
  summary stands in place of that part. The instructions, the task that
  began the conversation and the latest three tenths stay as they were.
  Where no summary can be had, the oldest command outputs are cut, then
  old requests, then the oldest messages. A notice says which was done,
  and the summary itself is in the activity log. The conversation on the
  screen is never changed. Three things to know. The summary is one more
  request of the model, and it is counted in the plan. Claude and Grok do
  not say how full their room is, so with them it happens after a refusal
  and not before. And a conversation opened again after a restart is sent
  whole once more, and is summarised anew when it is refused.
- **Text typed while an agent works waits for the turn to end.** It is queued
  and sent then. `/steer` and the text says it to the agent before its next
  step instead. If the turn is stopped, fails or runs into its time limit,
  the queued message is not sent: the conversation says so and the text is
  put back in the message box, in front of what you were writing, so one
  Enter sends it.
- **A path that runs its programs in its own shell reads "0 done".** The
  Sub agents pane counts the jobs a path started through `roguescientist compute`.
  In the run of December 9, 2026 a path on NVIDIA's model made 170 tool
  calls in 78 minutes, most of them its own scripts run directly, and its
  row said "0 done" with an empty bar the whole time: it read as a path
  that did nothing. Nothing on the row says that the agent is at work
  outside Rogue Scientist's jobs.
- **Two notebooks in Kaggle's queue hold both of the account's GPU
  places.** In the same run two notebooks that asked for a GPU stood in
  Kaggle's queue for more than two hours while notebooks without one started
  within three minutes, and every further GPU job was refused with "Maximum
  batch GPU session count of 2 reached". Rogue Scientist says that they are queued
  and since when. It does not say that the refusal of a third comes from
  those two.
- **A job that is stopped at its time limit hands back none of the files
  it wrote.** On Hugging Face and on Kaggle the files of a job are packed
  after its command has ended (`src/compute/hf-job.py`,
  `src/compute/kaggle-job.py`). Seen on 2026-12-10 with seven jobs whose
  command did not end by itself, each after 4.5 hours of work that had
  written its files as it went: the five on Hugging Face were cancelled at
  their limit and brought back the last 200 lines they printed and no
  file, and the two on Kaggle were stopped by Kaggle ("Your notebook was
  stopped because it exceeded the max allowed execution duration") and
  brought back nothing, not what they printed either. Nothing says so to
  the one who starts a job. A command that ends itself before the limit
  keeps its files.
- **A Hugging Face job is given up as "disconnected" at the first look
  after the computer has slept.** On 2026-12-10 the computer slept for 36
  minutes with seven jobs running elsewhere. At its waking the five on
  Hugging Face read "disconnected", with "[Errno 8] nodename nor servname
  provided, or not known": the network was not yet there for that one
  look. The two on Kaggle, whose watch waits such an answer out, read
  "running". `roguescientist compute recover ID` took each of the five up again
  and they read "running" within 20 seconds.

- **Codex's server mode reads the person's Codex settings.** A single call
  of Codex can leave them unread (`--ignore-user-config`); its server mode,
  which Rogue Scientist now keeps running, cannot. Rogue Scientist switches off what would
  reach a conversation: each tool server by its name and the program the
  person has Codex start when a turn ends. Any other setting of theirs that
  changes what a model is sent would apply. A tool server whose name cannot
  be written in a setting keeps the server mode from starting, and the calls
  go the old way.
- **The person's `~/.codex/AGENTS.md` is sent with every call to GPT via
  Codex**, the old way and the new. Found on December 9 in the check against
  a local stand-in for the service: the text was in the request. Rogue Scientist sets
  `project_doc_max_bytes=0`, which leaves out a project's file and not this
  one.
- **Files written by commands are found by comparing two listings** of the
  conversation's directory, at the start and the end of a turn. A file
  rewritten with the same size in the same moment is not seen, and neither are
  files outside the conversation's directory. Hidden files are listed, hidden
  directories are not.
- **An exit that answers a question is read from the command line.** A line
  whose last program is rg but that exits 1 for another reason reads "no
  match". A wrapper that runs rg (a Makefile target, a shell function) is read
  as itself, and its exit 1 counts as a failure.
- **A panel field Rogue Scientist does not know is left out without a word.** In
  Experiment 028 Codex wrote `"take":"median"` on a plot before plots had it.
  The feedback after a turn does not name unknown fields yet.
- **A long file split by `"by"` or `"where"`** covers only the rows the feed
  still holds, and "below the baseline" for a long score file counts only the
  rows held; its label says so ("in the latest N").
- **The line under a board counts runs by file**, so a board that splits one
  benchmark file by method says "1 run". Bars have no log scale: a value a
  hundred times smaller than the largest gets a one-character bar, with its
  value written beside it.
- **A conversation that only waits for the helpers it asked for** is not
  counted as running in the tab bar, and is not under Working in the Inbox.
  The Agents pane shows it as "waiting on helpers".
- **Handoff between providers is a summary, not a transfer.** Rogue Scientist prepares
  an editable draft in a new conversation and sends nothing until Enter. The
  draft holds about the last 6000 characters of the conversation. What does not
  fit is left out from the start, a whole message at a time, and the draft
  says that the earlier part was omitted. A tool call is named with how it
  ended; its output is not included.
- **A headless run reports a failure twice**, once as the error line of the
  conversation and once as its own `failed:` line.
- **`roguescientist sessions` with a database that cannot be written** lists what is
  stored and does not say that other tools' histories could not be refreshed.
- **On resume, the model the agent last reported is passed**, not the one you
  picked, when the two differ.
- **After "Always allow file edits this session"** the permission mode shown
  for the conversation does not change, although edits are now allowed. The
  standing permission is listed and can be taken back.
- **Commands a plain model runs through Rogue Scientist's own tools** get your
  environment without variables that look like credentials (names with
  `API_KEY`, `SECRET`, `PASSWORD`, `ACCESS_TOKEN` and the like). Variables
  named just `..._TOKEN`, such as `GITHUB_TOKEN` and `NPM_TOKEN`, are passed
  on, so that `gh` and `npm` work. Each such command is subject to the
  conversation's permission mode.
- **Token and context figures** are shown only when the agent reports them.
  There is no cost figure, because no provider reports one reliably.
- **Paths outside the home directory** are shown in full and cropped from the
  left in the status bar.
- **A message Rogue Scientist passes from one agent to another** is shown word for
  word in the receiving agent's conversation, Markdown marks included
  (`**Changes requested.**`), because that is exactly what the agent was
  given. The collaboration pane shows the same message without the marks.
- **The stand-in agent picks its script by words in the task.** A
  collaboration task that itself has the word `review` in it makes the
  stand-in implementer answer like a reviewer. That is the test script, not
  the workflow. The captures use a task without that word.
- **A score file larger than 8 MB is read by the board from its later
  part**, so the board numbers its rows from where reading began. The judge
  reads the whole file, up to 256 MB, so on such a file the board may not match
  a disproved or taken-back row number. On a file longer than the 20,000 rows
  the board holds, a retraction is seen by the board only while the
  retraction row is held.
- **After the judge disproves the best row**, the next best row is judged at
  the end of the agent's next turn, not at once, and the judge's verdict line
  under the board is kept in the running program only.
- **What a reply claims is read conservatively.** A result written as "2.18"
  (three significant digits), after other words ("the val_bpb was 2.1818 at
  best"), or in a table is not checked against the score file. Neither is a
  figure taken over several attempts (an average, a median, a total).
- **Who wrote a row is known by the conversations at work, not by the
  process that wrote it.** A research path adds its name to each row it
  writes, and that is how the Board tells paths apart; a row with no name is
  put down to the conversations working in the directory at that moment.
  The code saved for a best row holds result files too when they are JSON or
  YAML: programs are copied first, so within the limits it is the results
  that are left out.

## Known bugs

- **Six faults seen in run sr2 (Santa 2026, a Gemini lead through
  Antigravity, December 17), repaired in the checkout and not yet seen in a
  run:**
  - **Antigravity's commands read another home.** Antigravity was started
    with no `ROGUESCIENTIST_HOME` and no conversation id, so every
    `roguescientist` command of the lead opened `~/.roguescientist`: it was
    told "No goal is open", refused the survey and the allotting of compute
    ("Only the conversation that leads work in the Laboratory allots
    compute"), read the machines of that home, and kept 16 job records
    there. Now `googleEnv` gives it the window's home, the settings every
    other agent's commands get and its own conversation id, and no key
    (`tests/adapters.test.ts`).
  - **The bar hid the lead's allowance.** Once Codex reached its limit, the
    status line said only Codex for the rest of the run, and the Gemini
    windows of the lead in focus were not shown. Now the allowance of the
    agent in focus is said beside another's reached limit
    (`allowancesSaid`, `tests/ui-components.test.tsx`).
  - **The Ideas pane said "none yet"** beside 120 ideas said by the research
    paths, which are no rows there since each path took its own up. Now
    the edge says "none waiting", and the pane counts those ideas and
    points to the Analytics page (`tests/ideas-pane.test.ts`).
  - **Three counts of approaches on the Analytics page.** The head said 32,
    Information yield "33 approaches had no tries" (it counted the lead's
    merges as one), and Model territory "1 of 18 approaches" (only those
    with a try). Now the idle line is of the head's number, and Model
    territory names its own: on a later copy of the run, "29 of 36
    approaches had no tries" and "Of the 14 approaches the agents tried"
    (`tests/space.test.ts`).
  - **Information yield near empty.** It counted only scored tries made
    here: 17 of the 19 tries of the last quarter had no score, and the one
    score was from outside. Now a try counts with a score or without ("no
    score in 17 tries"), and the results from outside are a line of their
    own (`tests/space.test.ts`). What the lead reads with
    `roguescientist lines` still counts scored tries only.
  - **Hugging Face refused 25 of 120 jobs.** Four commits a job to
    `roguescientist-jobs`, about 120 jobs in 95 minutes, went past Hugging
    Face's 320 commits an hour; the jobs failed while sending back what
    they wrote. Now a job makes at most three, and a refused commit waits
    the time Hugging Face names while the job's time lasts
    (`tests/hf-job_test.py`). Not run against the real Hub. The other 6
    failed jobs of the run were the agent's code that did not compile.

- **Five faults in how a result is measured and whose a job is, reproduced
  on December 16: the first two are repaired, three are not.** A review
  reproduced each with a small script on throwaway data, and each was
  reproduced again on the code as it was. Until the rest are repaired, a
  result of a run nobody watched is not to be trusted on Rogue Scientist's
  word alone. In the order they matter:
  - **Repaired, not seen in a run: a verdict outlived the file it was given
    for, and a strict score was met by a rounded one.** A verdict is now of
    the files the judge's command was given, and whether a score is reached
    is read from the judge's own number (see "Keeping a goal" in
    [research.md](research.md), `tests/judge.test.ts`). What is left: a
    folder a row names for the judge is not read, so a verdict is not bound
    to what is in it. The Board still shows a verdict whose file changed as
    judged until the judge runs again: by itself at the end of the agent's
    next turn where the agent is allowed everything, and else when the
    person runs it.
  - **Repaired, not seen in a run: one score for two staged files.** A
    check that staged files of the subject that differ is of the one its
    metric names in `subjectFile`, and is refused where it names none
    (`checkedOf` in `src/research/evidence.ts`, `tests/research.test.ts`).
    A check kept from before with several files that differ gives no
    checked score to a request. What is left: the Board's "verified" for
    the job as a whole still reads such an earlier check as one.
  - **A changed measure meets the old score to reach.** With a goal of
    accuracy at 0.90, a new row of 12 seconds, lower is better, met it. A
    row of a loss that the judge had rejected changed the measure of the
    file and hid the valid rows of accuracy. Wanted: the score to reach
    kept with its measure, rows that were disproved left out before the
    measure is read, and no rejected row that turns round which result
    wins. Starts in `readScore` of `src/board/score.ts` and `targetMet`.
  - **The pace and the goal read a percent differently, and a fall is said
    as a gain.** A step from 0.80 to 0.85 was said as a real gain for a goal
    of "above 0.90" and not said for "above 90%". Where rows say different
    noise, 0.84 after 0.88 was said as "A real gain" though the best had
    not moved. Wanted: one unit for the pace and for the score to reach,
    and the best that stands told apart from the last gain worth the name,
    for lower and for higher. Starts in `paceOf` of `src/board/plateau.ts`
    and `reached` and `bestScore` of `src/board/goal.ts`.
  - **A job of a path that has ended runs on after the goal.** A job on
    this computer that a path had started went on after the goal ended,
    because its path had ended before: only the jobs of paths still at work
    are stopped then. Wanted: the queued and running jobs of every path of
    the goal that has ended, with the lead's own jobs and those of other
    studies left alone, and "stopped" said only of a job whose state says
    so. Starts in `endAtGoal` of `src/collab/helpers.ts` and
    `helpers.endJobs` in `src/boot.ts`.

  The same script showed two more, not looked into: "Maximize AUC over 5
  folds for 1h" was read as a score to reach of 5, and "Get loss below
  1e-3" as one of 1.

- **Every command of Rogue Scientist that agents ran waited for four and a
  half hours while the screen was locked, and why is not known.** In sg1
  (2026-12-16) from 04:25:45 every new `roguescientist` command of every agent
  printed nothing until a timeout, `--help` too, while shell and Python
  commands ran as usual and the window went on. The screen had been locked
  since before 03:10, and commands had worked until 04:25. The ones not
  stopped all went on at 09:02:03, six seconds after the person unlocked the
  screen: twelve jobs started then and a share was changed. The lead waited
  for the person from 05:16 ("please restart the Rogue Scientist service").
  The system log could not be read and no report of the system names it. What
  the commands share and the others do not: each starts Bun on the copy of the
  code, whose packages were a link into the checkout under `~/Documents`, a
  folder macOS guards. Run where the first touch of the checkout's folder ends
  a command, every command of such a copy ended at once, `--help` too. A copy
  now holds its own packages and touches nothing there (`tests/pin.test.ts`),
  so a prompt of macOS waiting behind the lock, if that was it, no longer
  holds agents' commands. Not yet seen with the screen locked: a watcher
  started at 09:14 takes the stack of any such command that waits. Since then
  no job is started for a path after its end either, so a command it left
  running cannot start one hours later (see
  [research](research.md#a-paths-share)).
- **A plateau is said in the first minutes of a run, while every path is in
  its first quarter hour.** Not changed: how a plateau is timed is the
  person's to decide. In tt8 (Titanic, 2026-12-16) the first plateau came 11
  minutes after the goal began, with the four paths 9 minutes into their
  hour, and a second 14 minutes later, after a real gain had ended the first:
  each brought a round of seven to nine minds from outside. In sg1 (soil
  grain size) the first came at 18 minutes. The least time a standstill must
  last is 10 minutes (`STOOD_LEAST`), and the time the best took to be
  reached, which is short at the start of a run. The answers were read and
  used, and one direction they named was taken up by a path in each run;
  whether the same answers later, when the first paths had reported, would
  serve better is not known.
- **Claude's command cannot read some long replies, and why is not known.**
  In three Titanic runs (2026-12-15 and 16) a reply of a path that wrote a
  script through the structured output came back as text the Claude command
  could not read, of which it keeps the first 2,048 characters: six times in
  all, each a file being written. Rogue Scientist asks once more and the
  second reply has been read each time, at the cost of a whole call. Until
  2026-12-16 the log read the cut as the fault ("not JSON, Unterminated
  string") and Claude was told its quotes were wrong; now both say that only
  the start came through and why is not known. Whether the cause is the
  length of what is written, characters in it, or the command itself is not
  known.
- **An outside review of the code, 2026-12-15: what of it stays.** Another
  agent read the code at `89b05f9` with the working tree of that day and
  listed twenty findings, with two scripts that show them. Sixteen were plain
  faults and are cured: what each was and the test that holds it is in
  [testing](testing.md#an-outside-review-of-the-code-december-15). These are
  not changed, because each touches something the person decided or needs a
  design first:
  - **A row that says `"breaks"` counts as the best.** That is decided: a
    result that breaks a rule of the task is valid and is labelled. Not
    decided: whether such a row may end a goal that names a score to stop at,
    as a result from outside may not. Nothing checks that two rows that are
    compared were measured the same way: a row that says its evaluation
    changed is the best when its number is better, and a trial whose check
    used another measure than its baseline is said to have improved.
  - **How alike two tasks are is counted in words.** "Evaluate logistic
    regression with family features" and the same "without family features"
    read as one task (distance 0), and "Average predictions with equal
    weights" and "Take the arithmetic mean of outputs" as far apart (distance
    1). The gate that holds back a path too like the line with the most
    attempts reads these distances.
  - **The judge runs outside the fence**, and an agent may write in the whole
    home, as said under "Behaviour to know about".
  - **Eight turns in a row with no logged attempt end a goal**, which is a
    count that ends work, as said there too.
  - **A time the person named, and a message written after it.** A goal's
    time is counted from the person's last message before the brief. Where
    the person wrote "work for 1h" and twenty minutes later "status?", and
    the brief is read after that, the hour counts from "status?": 80 minutes
    from the first message. A turn that is running when the time is up is
    not stopped: the goal ends when that turn does.
  - **The lead is told two things that a small task cannot both keep**: that
    how many paths to start is its own choice, and that every connected
    machine that costs nothing is to be at work. The second is the person's
    requirement.
  - **A verdict of the judge is kept in the running program only.** After a
    restart, a goal with a score to stop at whose best row the judge had
    confirmed is open again, and the judge runs on that row once more at the
    end of the next turn before the goal ends.
  - **Made with the cures, and not judged by the person yet**: a path's name
    longer than 24 letters ends in four letters made from the whole name
    (`gradient-boosted-tr-59uw`), which nobody would guess; "above 90%" is
    read as 0.90 only where the best score of the file lies between 0 and 1;
    the card of a request says "score of its job" in 16 of the 17 letters of
    its column, so one space stands before the next column.
  - **What the end of a goal does not end.** A goal that ends, in any way,
    ends its sub agents and stops their jobs since 2026-12-15 (the person's
    word, after a Titanic run in which ten jobs of a path ran on with every
    conversation idle). The jobs the lead itself started are not stopped. A
    job a sub agent started outside `roguescientist compute` (a process of
    its own shell) is not known as a job and is not stopped. A service at
    its usage limit that ends the lead's goal ends paths on other services
    with it. Where the person stops the research paths and no goal is kept,
    the paths end and the jobs they started run on: only the end of a goal
    stops jobs, and whether the stop alone should is not decided.
  - **The time of the tests on GitHub is shown and not compared.** Each
    run of the checks says on its page how long every file and the longest
    tests took, and how long it waited for a machine
    (`tools/test-times.ts`). It is not read against the run before it,
    because nothing is kept between runs there. On a computer at hand a run
    is read against the earlier runs of that computer. Not seen yet: the
    table on GitHub, and the wait as GitHub gives it.
  - **Not built**: the five things the review says are missing (which
    attempt came from which, a memory of research across runs, a measure of
    the harness itself, among them).

- **In a frame the pane with the keyboard is told by a colour only.** A
  pane of 52 columns or more stands in a frame, and of several the one
  with the keyboard has a lighter grey edge. Its bar has no
  `▌` and its reply field no bar, so nothing but the shade of
  the edge says where the keys go, and on a screen that draws the two greys
  alike nothing does. Narrower panes keep the `▌`: the test "marked by a
  shape, not only by a colour" in `tests/e2e.test.ts` holds it at 100
  columns. Found on 2026-12-09 when the tests were brought up to the
  frames. How a framed pane says it has the keyboard is not decided yet.

- **The score chart of a long run drew few of its attempts: cured on
  2026-12-09, with no test of its own.** The Board held the latest 20,000 rows of the
  score file, whatever they said. In the run of that day the file had
  72,359 rows and 211 held a score, and the latest 20,000 held 9, so the
  chart drew 9 dots. Every row that holds a score now stays:
  run on a copy of that file the chart's own code gives 133 points from row
  1, which are the attempts that count, with the same best (22.07714512 at
  row 56,956) and the same counts (211 tried, 6 failed). Still so: "with no
  score" over the chart is counted over the rows held (19,783 there) and
  the file has about 72,000 such rows. The tests of `src/board/feed.ts`
  pass with it; none of them holds `keepScored`.

- **Memory over a long run: fixed, and seen in a real run of 3 hours 45
  minutes** (the night of December 8 to 9: seven paths at work, 732 rows in
  the score file, between 450 and 690 MB throughout). On
  December 8, 2026 macOS ended Rogue Scientist after 2 hours 15 minutes with four
  agents at work, at 125 GB. React's development build kept a measurement
  of every render and Bun never freed them. `src/ui/no-render-log.ts` stops
  it; a seven-minute run with the scripted agent stays level. See "Memory" in
  [testing.md](testing.md).
- **Do not start Rogue Scientist with `NODE_ENV=production` as it is.** It was tried
  as a cure for the above. Bun 1.3.14 keeps its compiled copy of a source
  file over 50 KB (`board-pane.tsx`, `transcript.tsx`) without regard to that
  setting, so a copy made in a development start is used in a production
  one, where it calls a function React's production build does not have:
  both panes then say "This pane could not be drawn". It works with
  `BUN_RUNTIME_TRANSPILER_CACHE_PATH=0`.
- **A long run is heavy on the Laboratory screen, less than it was.** On a
  copy of a run of 4,166 jobs the window took a quarter of a processor core
  with nothing going on and four fifths of one while an agent replied, and
  held about 1 GB of resident memory. It now takes about 5% and 25%, and
  holds about 500 MB at rest and 630 MB while a reply arrives (the record is
  in [testing](testing.md), the rules in "The speed of a long run" of
  [architecture](architecture.md)). What is left:
  - While a reply arrives, most of the time is the terminal library drawing
    30 frames a second and React's development build. Neither was changed.
  - What holds the 500 MB was not looked into.
  - The gain was measured with the scripted agent on a copy of a run. A
    live run with a real agent ran on the changed code for 15 minutes with
    every pane right (the record is in [testing](testing.md)), but it held
    5 jobs. A long live run on this code has not been watched yet.
- **A file changed by something other than Rogue Scientist is on the Board
  late.** The charts of the jobs are read from disk again only when a record,
  a check or a checker's result was written. An artifact of an ended job
  that a hand edits has no such mark. It is found when the job's turn to be
  read again comes: the "Needs verification again" line can take up to
  about four minutes to show (the charts are made anew every 16 seconds at
  the least, and each job is read again once in 16 of those), where it took
  a second. A check written with `roguescientist research verify` is on the
  Board at the next look. The same holds for a record of a job changed by a
  hand: the list of jobs reads 64 records again at each look, in turn.
- **A view refused by a usage limit reads "answered".** The card of the
  views from outside reads how each model's conversation stands in the
  record, and a conversation whose service refused with a usage limit
  stands there as idle, not as failed. The card then says "answered in 5s"
  where the Sub agents pane says "failed: Codex said its usage limit is
  reached". Seen with GPT through Codex and with Z.ai in a live run on
  December 14.
- **A restart forgets which services are at their limit.** The Sub agents
  pane says "usage limit reached · back 10 Jan" of a service that said so
  while the window was open. Closed and opened again, it lists the service
  like any other, with its count of failures, until the service says it
  again. Seen in the same run.
- **The Board and the title bars lag a reply by a quarter of a second.**
  While pieces of a reply arrive, they are drawn at most four times a
  second. The conversation itself is drawn at every piece.
- **A background command of a Rogue Scientist that was killed.** When Rogue Scientist was killed
  while an agent ran a command in the background and the conversation was
  idle, the stored row still says the command runs. With no agent attached the
  row shows "?" and "no report", and the status row and the Agents pane count
  only the rows of the agent's current process.
- At very small sizes text is cropped rather than rearranged. A pane is never
  made smaller than 16 by 4 cells: a split that would not fit is refused with
  a reason ("No room for a pane to the right. Close a pane or make the
  terminal larger."), and a saved layout that no longer fits the terminal
  opens with its focused pane maximized, with nothing lost. Below about 60x16
  with two or more panes, panes are hard to use.
- In Settings at 80 columns the value of the Location row is cropped.
- The transcript shows the newest 120 items and loads older ones on request.
  An imported conversation of 12,000 items opens in about a second and adds
  about 120 MB of memory. Very large session files are shown from their most
  recent part only (see docs/providers.md).
- Memory grows slowly in a long session: 179 MB at start, 272 MB after 100
  turns, 314 MB after 1000 turns in one conversation (see docs/testing.md).
  No leak was found in Rogue Scientist's own objects.
- Seen once and not again: in one capture out of several hundred, a single
  cell of a narrow pane showed a letter left from an earlier layout where the
  mark of a cut title belongs (eleven panes side by side at 200x60). The same
  scenario ran thirteen more times, ten of them under load, without it. The
  cause is not known.
- Mouse text selection inside a pane depends on the terminal. Hold the
  terminal's own modifier (Option in Apple Terminal, Shift in most others) to
  select with the terminal instead.
- An agent's reply and a message can break a line after a full stop or a comma
  inside a number: "2.182889" at the end of a row is drawn as "2." and
  "182889" on the next. The wrapping is OpenTUI's own (0.9.13, the newest
  release), a word joiner does not keep the number together, and a character
  that only looks like a full stop would change what is copied. The cards,
  trees, tables and boards Rogue Scientist draws itself keep a number whole.
- **A row of a command says what the command was, not what came of it.**
  A row that says "Gave near-fit 3 cores of this Mac" or "Named a
  direction" is read from the command and from the fact that it ended
  well. An agent that pipes a command into `tail` hides how the command
  itself ended: where Rogue Scientist refused it, the row still reads as
  done. A job is the one case that is checked: it is said as started only
  when something the command printed names a job or what it printed went
  to a file, and as asked for otherwise. Opened, every row shows the
  command and what it printed.
- **Most commands of the one that leads still read as shell.** In the
  competition run 441 of its 641 commands read the run and also ran a
  script of the agent's own in the same line. Those are shown as written,
  as before. A search of the web, a page opened and a source noted keep
  the titles they had.
- **The card of research paths has not been seen at work in a real
  run.** The views from outside and the literature survey were watched
  while their agents worked. The research paths were seen as a card only
  on a copy of a real conversation after they had ended: a bar that fills
  was not watched. The model of a path is named as its conversation holds
  it ("sonnet-5-5"), not as the agent asked for it.
- **Some of what the mockup of the conversation showed is not built.**
  Older replies are not folded to their first lines (what passed between
  two of the person's messages is one row that opens, as before), the
  person's last message does not stay in sight when it has scrolled away,
  and a number in a reply that is the best score is not coloured.
- **Whether telling a model its drawback changes what it does is not
  known.** The one that leads and every research path are told, where
  they begin, that a model goes on from what it is shown and that
  countering it is theirs. No run has yet been read for what that changed:
  the share of directions from outside that get a try, whether a method of
  another kind is started, and the share of attempts that end with nothing
  to score are the figures to compare with the competition run of
  December 11 and 12 (17 of 164 tried, none that learns, 414 of 1,249).
- **Commands in words have not been seen in a turn that runs in a real
  run.** Seen on a copy of a real conversation and drawn in a test.

## Not yet used by an agent in a real run

- **`roguescientist score add`** (December 16). In run tt13 the lead wrote
  its rows with Python, as before. The instructions do not name the
  command; only `roguescientist --help` and `score --help` do. Rows other
  writers append are not under its lock.
- **The news of a path through `wait_for_job`.** The lead used the tool in
  tt13, but news is said only to a path, and no path used it while the run
  was watched. The instructions still tell paths to wait with
  `roguescientist compute wait`.
- **`delegate_paths` held back from a conversation that may not start
  paths.** Covered by `tests/primitives.test.ts` only.
- **The exploration space** (December 17). Replays of saved Santa,
  ShareChat and Titanic records check the calculations. Whether these
  changes help a live lead find better results remains open. The map
  approximates distances, and a path that changes direction without
  announcing another idea can still appear as one approach. Similar
  wording can hide different methods. The same method can have different
  descriptions. Task retrieval measures a separate question and is
  especially ambiguous when several paths receive identical tasks.
  Local semantic suggestions can still give false matches. Hosted
  embedding responses have been tested with substitutes. The earlier
  100,000-attempt screen test used repeated notes. Runs with that many
  distinct notes and long lists of shared terms could take much longer.
  The earlier real-pixel check was on a saved Santa run in Ghostty.
  The current checks use simulated agents and terminal captures.
- **Antigravity's windows** (December 17). On a throwaway home with the
  real `agy`, the four windows of `agy usage` were read at the start, and
  the status line showed "Antigravity 50% of Claude and GPT week" at 200
  and 120 columns (at 80 the line keeps the mode and lets the allowance go,
  as it does for Codex). One turn of `gemini-4-neon-low` (13,584 tokens in)
  ended at 14:10:46 and the windows were kept again at 14:10:54, the time
  `agy usage` took. No figure moved: one short turn is under a whole
  percent of a window. The bar now says only the windows of the model in
  use: "Antigravity 44% of Gemini 5 h" on a Gemini conversation restored
  and on the welcome screen, where it said "50% of Claude and GPT week"
  before. The windows reach the bar only once the services are checked,
  between 4 and 14 seconds after the start, even when the store holds them
  from before. The lead told of one group used up is covered by
  `tests/limits.test.ts` only.

## Untested

Linux, Windows, terminals without true colour, screen readers, SSH with high
latency, and each named terminal emulator by hand.

## Artwork

The welcome screen has two figures. On the stage the scientist is drawn by
code in half blocks (`src/ui/kit/welcome-art.ts`), the same in every
terminal, and does not move. In a pane too small for the stage the portrait
is pixel art drawn for Rogue Scientist, a picture file shown as a picture where
the terminal can. It has no magnifying glass pose yet. `mascot: false` turns
off both.

On the stage the conversations of other directories do not say which
directory: the two groups stand side by side and a row has no room for it.
The list of all conversations says it.
