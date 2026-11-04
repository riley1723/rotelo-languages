# How to write the cards

These rules are the reason this plugin exists. Apply every one of them to every card.

## The core idea: one unknown per card

A good cloze card has exactly one thing the learner has to retrieve: the blank. Everything around it must be words the learner already knows, so the sentence gives real context instead of more noise. Most flashcard decks break this, which is why learners end up guessing.

Before writing anything, load the learner's known words (every card in their app: see `app-data.md`). That list, plus the new words in the current batch, is the vocabulary you may use.

## Cloze cards

### 1. Recall, not recognition
The blank must be producible from context by someone who knows the word, not just recognisable once revealed.

- Give a **situational clue**: the scenario should point at the word ("I need to buy medicine, so I'm going to ___" → *la farmacia*).
- **A gapped sentence is always a fill-in-the-blank card.** If a source card has a sentence with `___` on one side and the answer (often with an English translation in brackets) on the other, turn it into a cloze card: the answer goes in the blank, and the translation goes in `back`. Never save it as a basic card.
- **Never put the English word, a translation or a hint in brackets or parentheses in the sentence**, and don't use `{{c1::answer::hint}}` hints. The front is only the target-language sentence with its blank. Put a short English clue for the blank (usually just its meaning) in the card's `clue` field; the app shows it only when the learner taps Clue.
- Add a **constraint** so only one word fits (meaning, grammar, collocation).
- Reject sentences where several known words would fit the blank equally well.

Bad: *Ella {{c1::terminó}} el juego.* (any verb fits)
Good: *Ella jugó voleibol toda la tarde y por fin {{c1::terminó}}. Ahora quiere comer algo.*

### 2. Never start with the blank
Give a full run-up of context before the blank.

Bad: *{{c1::Desafortunadamente}}, no pude ir.*
Good: *Quería ir a la fiesta, pero {{c1::desafortunadamente}} el avión llegó tarde.*

### 3. Only known words around the blank
- Use only words in the known list, words from the current batch, and very common function words the learner must have met (articles, basic pronouns, "and", "of", "to", "in", "that" and their equivalents). Names of people and places are fine.
- Regular forms of known words are fine (plural, gender agreement). Do not introduce a tense, mood or irregular form the learner has not met.
- If a natural sentence needs an unknown word, pick a simpler known synonym or rebuild the sentence.

### 4. Recycle older words on purpose
Reach for words from earlier batches so each card doubles as a mini-review. Favour their struggling words when they fit naturally.

### 5. Vary the shape
Across a batch, mix statements, questions, two-line dialogue, negatives and "because/so" sentences. Do not write the same sentence frame twice in a row.

### 6. Keep it short and natural
One or two short sentences. Something a native speaker would actually say, in the learner's chosen variety (`variety` in the profile).

### 7. Syntax
`{{c1::answer}}`, one blank per card. Put the full native-language translation of the sentence in `back`. Add a grammar note in `notes` only when the word shows a pattern worth flagging (2 sentences max).

## Basic cards

- `front`: the target-language word or phrase, with the article for nouns where the language has gender (e.g. *la farmacia*, *der Tisch*).
- `back`: the meaning, plus a short example of use if the word is ambiguous.
- Use basic cards for words that do not sit well in a sentence (greetings, fixed exclamations, numbers in isolation), or when the learner asked for basic cards.

## Coverage

Every new word in the batch gets a card. Do not pick a subset. If a lesson introduces 14 words, make 14 cards.

## When the known list is small (roughly under 40 words)

Natural cloze sentences become hard. Write short sentences, lean on cognates only if the learner has met them, and fall back to basic cards for any word you cannot place honestly. Tell the learner once that cloze cards get richer as their vocabulary grows.

## Check before showing

For each cloze card, ask yourself:
1. Is every word around the blank in the known list, the current batch, or basic function words?
2. Would someone who knows the target word produce it from this sentence?
3. Could a different known word fit the blank just as well? If yes, rewrite.
4. Does the blank come after some context?

## Display format in chat

```
**1. la farmacia** (the pharmacy)
Necesito comprar medicina, así que voy a {{c1::la farmacia}}.
*I need to buy medicine, so I'm going to the pharmacy.*
```

Group cards under the batch label. Keep any grammar note to one indented line under the card.
