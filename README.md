# Rotelo Languages

A language learning app that sits alongside whatever you learn from (Duolingo, Pimsleur, Babbel, a class or a textbook).

1. Your course teaches the words.
2. Add or upload them to Rotelo Languages to make smart flashcards and personalised quizzes.

## Install

Add it from this GitHub repository:

1. In Claude (claude.ai or the desktop app), open **Customize** in the sidebar, or go to [claude.ai/customize](https://claude.ai/customize), and open the **Plugins** tab.
2. Click **Add**, then **Add marketplace**, then **Add from a repository**, and enter `riley1723/rotelo-languages`.
3. Install **Rotelo Languages** from that marketplace, then say "Set up Rotelo" in a chat.

In Claude Code: `/plugin marketplace add riley1723/rotelo-languages`, then `/plugin install rotelo-languages@rotelo`.

Updates arrive when the version number in this repository goes up.

## What you get

Download this plugin and ask Claude to set up Rotelo in a new chat. That's it!

Claude will build your own **Rotelo Languages app**: a private page in your Claude account that works in the Claude desktop app, on the web and on your phone. It will sit in the 'Artifacts' section within Claude.

Some features:

- **Add words.** Paste the words from today's lesson, or drag in files: screenshots, PDFs, Word documents, whatever format you like. Claude turns every new word into a card. Choose basic cards or fill-in-the-blank cards, and Rotelo recommends one based on how many words you know. Fill-in-the-blank sentences use **only words you already know** around the blank, so you'll actually be able to guess! There are clues as well, if you're struggling.
- **Tell Rotelo how well you already know words you are importing.** Mark words as new, seen a few times, fairly well or well, and they start at the right point in the schedule instead of all landing in today's review. Or add them as known words with no card.
- **Move from Anki without losing progress.** Import an Anki deck package (.apkg) and every card keeps its review history and next due date. Quizlet exports and spreadsheets work too!
- **Streak.** A daily streak on the home screen for every day you hit your review goal! Clearing everything due counts too, and days with nothing due don't break it.
- **Daily reminder.** Ask Claude to remind you at a time you choose, and you'll get a notification only if you haven't reviewed yet.
- **Review.** Flashcards with Again / Hard / Good / Easy buttons, each showing when you'll see the card next. Scheduling uses FSRS-6, the open-source scientifically backed memory algorithm used by other flashcard apps like Anki. When you finish, Claude gives you a short note on the words you missed.
- **Choose how you review.** Change in settings so that you say what cards mean in your native language, translate to your target language, or mix it up!
- **Personalised quiz.** Say what's been hardest to remember. Claude builds a quiz on exactly that plus your most-missed words. When you finish, it marks it, moves missed words into today's review, and gives you a short review of the pattern behind your mistakes. Past quizzes stay in a Previous quizzes tab.
- **Backups.** Download a backup file, and optionally keep an automatic backup page in your Notion. Restore from either in Settings.
- **Export** to Anki, Quizlet, or most other flashcard apps.

## Screenshots

![Today screen with reviews due, a 7-day streak and the words that keep tripping you up](https://raw.githubusercontent.com/riley1723/rotelo-languages/assets/screenshots/today.png)

![New fill-in-the-blank cards built only from words you already know, ready to check before saving](https://raw.githubusercontent.com/riley1723/rotelo-languages/assets/screenshots/new-cards.png)

![Reviewing a card: you typed the answer right, and each rating shows when you'll see it next](https://raw.githubusercontent.com/riley1723/rotelo-languages/assets/screenshots/review.png)

![A personalised quiz question with instant feedback](https://raw.githubusercontent.com/riley1723/rotelo-languages/assets/screenshots/quiz.png)

## A note from the developer

Hi, I'm Riley! I'm currently trying (and struggling) to learn Spanish and found that I was using Claude to help me make flashcards for a clunky external app and then quiz me weekly. I made Rotelo to package all of this in one app that sits within Claude, hopefully it helps you too!

Riley Nicholson, developer of Rotelo · [LinkedIn](https://www.linkedin.com/in/riley-nicholson1723)

## What it runs, stores and sends

- **Runs** no programs on your computer. The app (`app/`: an HTML page, plain readable JavaScript and CSS files, and three images) is a readable web page that Claude publishes as a private artifact in your own Claude account. The scheduler, the sentence check and the exports all run inside that page.
- **Stores** your settings, words, review history, quizzes and quiz notes in that artifact's built-in storage, in your Claude account. Only you can change it, and it stays private unless you share the page yourself.
- **Sends** your words and quiz answers to Claude (via the artifact's built-in "ask Claude" feature) when you ask the app to write cards, build a quiz or give feedback, and the text or images from files you choose to upload (files are opened inside the page; only the text, or page images for scanned PDFs, is sent). This uses your own Claude account and usage, and the app asks your permission the first time.
- **Loads** open-source file readers (pdf.js, mammoth, SheetJS, JSZip) from the cdnjs public library, only when you upload a PDF, Word file, spreadsheet or zip.
- **Notion (optional, off by default).** The app has no access to Notion unless you ask Claude to turn on Notion backup. If you do, and switch on "Back up to Notion" in Settings, the app writes a copy of your data (settings, words, review history, quizzes) to one private page called "Rotelo Languages backup" in your Notion, through your own Notion connection in Claude, and reads it back only when you press Restore. Claude asks your permission first.
- **Daily reminder (optional, off by default).** If you ask for one, Claude creates a scheduled task in your Claude account that checks the app's storage once a day and notifies you if reviews are waiting. Nothing is sent outside Claude.
- **Feedback (optional).** There's a small Feedback button in the corner and a box in Settings. Pressing Send opens the developer's Google Form in a new tab with your message (and, if you leave the box ticked, the app version and the language you're learning) filled in. Nothing is sent unless you press Submit on that form.

Nothing is sent anywhere else: no other services, no analytics. Full details are in the [privacy policy](PRIVACY.md).

## Third-party code

The app bundles [fzstd](https://github.com/101arrowz/fzstd) (MIT, © 2020 Arjun Barrett) to open newer Anki deck files, and loads pdf.js, mammoth, SheetJS and JSZip from cdnjs when needed.

## Course content

The plugin contains no course material. It only works with the words you give it, and it stores vocabulary (word and meaning), never lesson dialogue or transcripts.

## Requirements

A paid Claude plan (Pro, Max, Team or Enterprise), which plugins need. It works in claude.ai, the Claude desktop app and the mobile apps.

## Scheduling details

FSRS-6 with its published default parameters, 90% target retention and whole-day intervals (no same-day learning steps, no fuzz on review intervals). Verified to give the same schedules as the official `py-fsrs` library configured the same way.

## License

MIT. See `LICENSE`.
