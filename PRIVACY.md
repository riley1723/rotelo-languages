# Rotelo Languages privacy policy

Last updated: 6 November 2026

Rotelo Languages is a plugin for Claude, made by Riley Nicholson. This page explains what happens to your information when you use it. The short version: your words and progress stay in your own Claude account, and the developer never sees them.

## What Rotelo stores, and where

When you set up Rotelo, Claude creates a private page (an artifact) in your own Claude account. Everything the app keeps is saved in that page's built-in storage, inside your Claude account:

- your settings (the language you're learning, your native language, review preferences)
- your words, phrases and flashcards
- your review history and streak
- your personalised quizzes and their results

The developer has no access to this storage and can't see, collect or share it. It stays private to you unless you choose to share the page yourself. Anthropic's own privacy policy covers how Claude stores your account data.

## What is sent to Claude

When you ask the app to write cards, read a file you upload, build a quiz or give feedback, it sends the relevant words, quiz answers and file contents to Claude through Claude's built-in feature for pages. This uses your own Claude account and usage, and the app asks your permission the first time. Files are opened inside the page, and only their text (or page images, for scanned PDFs) is sent. This is handled under Anthropic's terms and privacy policy, the same as anything else you send to Claude.

## Other services

- **File readers.** When you upload a PDF, Word document, spreadsheet or zip, the page loads an open-source reader for it (pdf.js, mammoth, SheetJS or JSZip) from the cdnjs public library. Your file is not sent to cdnjs. As with any website, cdnjs can see that the library was requested.
- **Notion (optional, off by default).** The app can't reach Notion unless you ask Claude to turn on Notion backup and then switch it on in Settings. If you do, the app keeps one private page called "Rotelo Languages backup" in your own Notion, through your own Notion connection in Claude, and reads it back only when you press Restore. Notion's privacy policy covers that page.
- **Daily reminder (optional, off by default).** If you ask Claude for a review reminder, it creates a scheduled task in your own Claude account that reads your Rotelo progress once a day and sends you a notification if reviews are waiting. It runs entirely inside Claude and you can turn it off at any time.
- **Feedback (optional).** If you use the Feedback button, your message opens in the developer's Google Form in a new tab. Nothing is sent unless you press Submit on that form. If the "include app details" box is ticked, the app version and the language you're learning are added. The developer receives only what you submit. Google's privacy policy covers the form.

Rotelo has no analytics, no tracking and no advertising, and it sends nothing anywhere else.

## Keeping or deleting your data

- You can delete any word, or all of them, in the Words/Phrases tab.
- You can download a full backup file at any time from Settings.
- Deleting the Rotelo page from your Claude account deletes everything it stored.
- Feedback you submitted can be deleted on request: send a message through the feedback form.

## Changes

If this policy changes, the new version will be posted here with a new date.

## Contact

Questions about privacy or anything else: use the [feedback form](https://docs.google.com/forms/d/e/1FAIpQLScoqIvrz9x8AZUv9IiFfrPKXZPfoedhq6NBw_K8Mil2kNkSzA/viewform), or open an issue on [GitHub](https://github.com/riley1723/rotelo-languages/issues).
