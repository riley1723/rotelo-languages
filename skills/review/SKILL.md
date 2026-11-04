---
name: review
description: Help the learner review their Rotelo Languages flashcards: send them to the app's review (Again / Hard / Good / Easy buttons, FSRS spaced repetition), report how their deck is going, or run a quick practice round in chat (typed or spoken). Use when the learner says "let's review", "what's due today", "quiz me on my words", "how's my deck going", "practise my vocab", or asks about their last review.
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
