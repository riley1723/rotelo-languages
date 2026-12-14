---
name: add-words
description: Turn the learner's newly learned words into flashcards in their Rotelo Languages app (fill-in-the-blank sentences built only from words they already know, or basic cards), from a chat. Use when the learner shares new vocabulary from Pimsleur, Duolingo, Babbel, a class or textbook, a screenshot of a word list, or a lesson file, or says "make cards for this lesson", "add these words", "I just finished lesson 12", or "add these to my known words". Start right away.
---

# Add new words from chat

Plugin root is two folders above this skill's base directory. Read first:
- `<plugin root>/shared/app-data.md`: finding the app and the card format
- `<plugin root>/shared/card-rules.md`: how to write the cards (essential)
- `<plugin root>/shared/sources.md`: reading words from each source

(The learner can also do this inside the app with **Add words**. That runs the same rules.)

## Workflow

1. **Find the app.** If it doesn't exist, run the setup skill first.
2. **Read** `coach/profile` and every document in `cards`. Every card's word and meaning is the known vocabulary. Note the struggling words, and the highest card id.
3. **Get the words** from what they gave you (paste, screenshot, file), as described in `sources.md`. Drop words already in `cards` and mention them. Match loosely: ignore capitals, accents, punctuation, a leading article ("el perro" = "perro") and anything in brackets. Pick a batch label.
4. **Write one card per new word** in the right card type. Count the learner's words (every `cards` document). Under about 60, recommend basic cards; 60 to 200, a mix; over 200, fill-in-the-blank, because fill-in-the-blank sentences can only use words they already know. Use the profile's `card_style` if they've chosen one, but say so in one line if it doesn't fit their vocabulary size. Write the cards following `card-rules.md` exactly, including "Check before showing": every word around the blank must be in the known list, the batch, or basic function words.
5. **Show the cards** in chat in the display format from `card-rules.md`.
6. **Save** them as new `cards/<id>` documents (format in `app-data.md`), ids continuing from the highest, `state: "new"`, `due` today. At most 50 per write.
7. **Close in one line**: how many were added, and that they're in today's review in the app (give the link if handy).

For "add these to my known words" (vocabulary they already know), save them as known words with no card (`state: "known"`). No sentences needed. (In the app, the same thing is "How well do you know these?" → "Already know it: no card".)

## Corrections

If a card is wrong or uses a word they don't know, rewrite it and save it over the same id (read it first for its version). If a "known" word isn't really known, they can delete it in the app's Words/Phrases tab (search or filter, then "Delete these" removes many at once), or you can delete that card.

## Never

- Skip a word from the batch.
- Use words outside the known list, the batch and basic function words in a cloze sentence.
- Copy course dialogue or transcripts. Vocabulary only.
- Touch a card's schedule fields.
