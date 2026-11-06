---
name: review
description: Help the learner review their Rotelo Languages flashcards: send them to the app's review (Again / Hard / Good / Easy buttons, FSRS spaced repetition), report how their deck is going, or run a quick practice round in chat (typed or spoken). Use when the learner says "let's review", "what's due today", "quiz me on my words", "how's my deck going", "practise my vocab", or asks about their last review. Also sets up, changes or stops a daily review reminder: "remind me to review at 7pm", "set up my Rotelo reminder", "turn off my Rotelo reminder".
---

# Reviews

Plugin root is two folders above this skill's base directory. Read `<plugin root>/shared/app-data.md` first.

## Real reviews happen in the app

The app schedules every card with FSRS and saves each tap, so scheduled reviews belong there. When the learner wants to review:

1. Find the app. Count the cards due today: state `review` with `due` ≤ today, plus up to `new_cards_per_day` cards in state `new`.
2. Reply in one or two lines: how many are due, and the link ("12 due today, about 5 minutes. Open Rotelo and tap Start review."). When they finish, the app gives them a short review itself.

## How's my deck going?

Read `cards` and the last week of `days/<date>` documents. Answer in three or four plain lines:
- words known
- cards well learned (`stability` ≥ 21)
- reviews this week, and roughly how many were remembered
- the top three struggling words

If struggling words are piling up, suggest a personalised quiz.

## Practice in chat (voice or text)

If they want to practise right here (on a walk, in voice mode), run a practice round:

- Pick up to 10 cards: struggling words first, then today's due cards.
- One card per turn.
  - **Cloze:** say the sentence with "blank" for the gap, without the translation; if they're stuck, give the translation, then the first letter.
  - **Basic:** ask how to say the meaning (or what the word means, if the profile says `recognition`).
- Spoken: plain sentences, no markdown or symbols, and be generous with spelling.
- After each answer, one line: ✓ or the answer plus a quick hook.
- At the end, a two-line summary.

Practice in chat **doesn't change the schedule**. Say so once at the start. If they missed words that aren't due yet, offer to pull them into today's app review: set only `due` to today on those cards.

## Daily reminder

The app can't notify anyone (it only runs while open), so the reminder is a scheduled task: each day at the chosen time, a run checks the app and sends a push notification only if reviews are still waiting.

To set it up ("Set up my Rotelo reminder for 7:00 pm"):
1. Find the app (see `app-data.md`). Take the time they said, or `reminder_time` from `coach/profile`, or ask. Work out their time zone; if you can't, ask.
2. Check for an existing reminder with the scheduling tools (list the scheduled tasks; look for one named "Rotelo review reminder"). Change that one rather than making a second.
3. Create a scheduled task named "Rotelo review reminder", daily at that local time (`CRON_TZ=<their zone> <mm> <hh> * * *`), with push notifications on and email off, and this standalone prompt, filling in the slug:

   > Check my Rotelo Languages app (artifact slug `<slug>`) with the artifact database tools. Read `coach/profile` (field `streak_goal`, default 10) and today's tally `days/<today's date in my time zone>` (field `reviewed`, missing means 0). Count the cards waiting: documents in `cards` with `state` "review" and `due` on or before today, plus any with `state` "new" (at most `new_cards_per_day`). If `reviewed` is at least the goal, or nothing is waiting, finish quietly with nothing to report. Otherwise end with one short, friendly line, for example: "12 Spanish cards are waiting. Keep your streak going: <app link>". Don't change anything in the app.
4. Save `reminder_time` and `reminder_on: true` to `coach/profile` (merge; read it first for its version).
5. Tell them in two lines: the time it's set for, that it only notifies when something's waiting, and whether runs need their approval (say what the tool reported).

To change the time, update that task's schedule and `reminder_time`. To stop it ("turn off my Rotelo reminder"), delete the task and set `reminder_on: false`.
