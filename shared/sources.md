# Getting the learner's new words in

The plugin never includes course content. Words always come from the learner: a paste, a file, a screenshot, or typing them out. Extract only the vocabulary (word or phrase plus meaning). Do not copy course dialogue or transcripts into cards or files.

Accept anything. If the learner just pastes words, start straight away. Only ask which source they used when it changes how you read the input.

## Pimsleur
- The lesson booklet, a reading-lesson PDF, or any word list the learner has for the lesson.
- Some learners keep their own text or Anki files per lesson, often with every pair listed twice (target→native and native→target). Keep each pair once.
- Batch label: `Pimsleur L<level> Lesson <n>`.

## Duolingo
- Duolingo has no official export. On some plans the app shows a **Words** list under Practice. Learners can screenshot it or copy and paste it.
- Third-party browser extensions can export that list as a text or CSV file. If the learner uses one, read the file they upload.
- Otherwise ask them to type or paste the words from today's lessons. Meanings can be filled in by you, but say so and let them correct anything.
- Batch label: `Duolingo <YYYY-MM-DD>`.

## Babbel, Busuu, Memrise, Drops, Language Transfer, Dreaming Spanish, textbooks, classes, tutors
- Paste, screenshot, photo of a textbook page, a file of notes, or a list typed from memory.
- Batch label: `<Source> <unit or date>`.

## Words met in the wild
- A word from a show, a conversation, a menu. One at a time is fine.
- Batch label: `Personal <YYYY-MM-DD>`.

## Reading the input

1. Pull out unique word–meaning pairs. Keep multi-word phrases together ("por eso", "de vez en cuando").
2. Keep nouns with their article where the language has gender.
3. If a meaning is missing, add the most likely meaning in context and mark it with "(added)" when you show the list.
4. Drop words already in their app's cards (match loosely: ignore capitals, accents, punctuation, a leading article and anything in brackets), and mention words the learner re-learned so they know you saw them.
5. If the input came from a photo or screenshot, show the extracted list and ask "Anything to fix before I make the cards?" Otherwise go straight to making cards.

## Importing vocabulary the learner already knows

New users often already know hundreds of words (earlier Pimsleur levels, a previous Anki deck, a textbook glossary). Offer to import these as **known words without cards** (`state: "known"`, see `app-data.md`). They then count as known for building cloze sentences, but do not flood the review queue. For a learner coming from Anki who wants to keep their **actual cards** (not just the words), point them to the app instead: **Add words → Cards I've already made**. It takes Anki deck packages (.apkg, keeping each card's schedule), Anki's "Notes in Plain Text" export, Quizlet exports and CSV files, keeps their sentences as they are, splits multi-blank cloze notes into one card per blank, and turns any matching known words into cards.
