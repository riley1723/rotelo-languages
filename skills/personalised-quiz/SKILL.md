---
name: personalised-quiz
description: Personalised quiz for the learner's Rotelo Languages app. Asks what has been hardest to remember lately, then builds a quiz on exactly that plus their struggling words and puts it in their app (multiple choice, fill-in-the-blank, type the answer, pick the right form). The app marks it, moves missed words into review and gives a short review. Also talks through the last quiz's results. Use when the learner says "personalised quiz", "make me a quiz", "test me on what I'm struggling with", "weekly check-in", "run my weekly language quiz", "how did my quiz go", or when a scheduled quiz runs.
---

# Personalised quiz

Plugin root is two folders above this skill's base directory. Read `<plugin root>/shared/app-data.md` and `<plugin root>/shared/card-rules.md` first.

(The learner can also do it all inside the app: **Quiz** → type what's hard → **Build my quiz**. Mention this once if they seem to prefer it.)

## 1. Look first

Find the app. Read `cards` (known words; struggling words as defined in `app-data.md`: missed in the last three weeks and not yet right twice in a row), the end of `checkins/log`, and the newest done quiz (its `summary` and `feedback`).

## 2. Ask one question

"What's been hardest to remember lately?" Give examples: specific words, verb endings, gender, little linking words, phrases that come out wrong when speaking. Mention the last quiz's focus and a couple of struggling words.

If this is a scheduled run and nobody answers, build the quiz from the struggling words and the last quiz's focus, and say so.

## 3. Write 12 questions

- About **half** target what they said, and the rest the struggling words.
- **Mix the types:**
  - `mc`: 4 plausible options from the same word class
  - `blank`: a sentence with `{{c1::answer}}`, never starting with the blank
  - `type`: translate a short phrase into the target language
  - `form`: pick the right conjugation or agreement from 3–4 options
- Sentences use only known words around the tested item.
- Each question has a one-sentence `explain`, `word` (what's tested), `card_id` (when it tests a card; else empty), and `accept` (other correct answers; may be empty).
- Never put English, a translation or a hint in brackets in `prompt`. Put a short English clue in `hint` instead; the app shows it only when the learner taps Clue. (A `type` question's prompt is the English phrase to translate, which is fine.)
- Don't worry about where the right option sits in `options`: the app shuffles them, and it forgives small spelling slips in typed answers.

## 4. Put it in the app

Save a new document `quizzes/q-<unix milliseconds>` with:

```json
{"title": "Spanish quiz · 9 Nov", "focus": "ser vs estar, linking words",
 "hardest": "<what they said>", "created": "<ISO timestamp>", "status": "pending", "source": "chat",
 "questions": [{"type": "mc", "prompt": "...", "hint": "", "options": ["..."], "answer": "...", "accept": [],
                "explain": "...", "card_id": "", "word": "..."}]}
```

Then append their answer to `checkins/log` ("Hardest lately: …"). Reply in one line: the quiz is waiting in Rotelo (link), and it'll show at the top of the Today screen.

The app marks the quiz, moves missed words into today's review, logs the score and gives them a short review. Nothing more is needed from you.

## Talking through results

If they come back to chat about it ("how did I do?"), read the newest done quiz and reply in about five lines:
- the score
- the pattern behind the misses
- one concrete tip
- what to focus on next

Offer to add two or three cards that drill a repeated mistake (the add-words workflow).

## Scheduling

If this app can create scheduled tasks and none exists for this, offer once to set up a weekly one with the prompt "Run my weekly language quiz."
