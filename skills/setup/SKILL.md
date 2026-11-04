---
name: setup
description: Set up the learner's Rotelo Languages app (a private page in their Claude account where they add words, review flashcards and take personalised quizzes), find it again, update it, or change its settings. Use when the learner says "set up Rotelo", "start learning Spanish with you", "open Rotelo", "where's my Rotelo app", "change my card style", "back up my words", "turn on Notion backup", "restore my words", or when another Rotelo Languages skill can't find the app.
---

# Rotelo Languages setup

Plugin root is two folders above this skill's base directory. Read `<plugin root>/shared/app-data.md` first.

## Find or create the app

1. Look for the learner's **Rotelo Languages** artifact (see "Finding it").
2. **Found:** give them the link in one line ("Here's Rotelo."). If `coach/app` shows an older version than the plugin's app, offer the update in one line. If they asked to change a setting, change it in `coach/profile` and confirm in one line (or point them to the ⚙ Settings button in the app).
3. **Not found:** create it as described in "Creating it", then send the welcome message below.

## Welcome message

When you've just created the app, send exactly this (the link card for the page already shows above it), with no extra notes about permissions, capabilities or Notion:

> I've finished building the Rotelo Languages app for you.
>
> It's your own private page in Claude, and it also opens on your phone. Just navigate to "Artifacts" in Claude anytime you want to use it.
>
> The first time you open it, it asks a few setup questions: language, native language and new cards per day.
>
> Rotelo will help test you on basic and fill-in-the-blank flashcards and personalised quizzes with what you're struggling on!
>
> There's a feedback box in the bottom right to let the developer know of any issues you might be having, and you can change various settings in the settings tab. Feel free to ask Claude for any other help navigating the app.
>
> Have fun and get learning!

If the learner asks how to use it day to day: add words after each lesson, review most days, take a personalised quiz once a week. They can also do any of these from chat ("here are today's words", "make me a quiz").

## Words they already know

If the learner mentions earlier lessons, an old deck or a word list, offer once: "If you already know words from earlier lessons, an old Anki deck or a textbook list, send them and I'll add them as known words. Your sentences can use them without adding them to your reviews." Import as described in `<plugin root>/shared/sources.md`. If the learner keeps a vocab list in a connected app such as Notion, offer to read it from there.

Only write `coach/profile` from chat if the learner asks you to set them up entirely from chat. Otherwise the app's own setup screen handles it.

## Backups

Their words live in the artifact's storage. If the page is ever deleted, its data goes with it, so point them to **⚙ Settings → Backups** once they have a few dozen words:
- **Download backup file**: one JSON file they keep somewhere safe. **Restore from a backup file** puts it back.
- **Back up to Notion automatically**: only if they use Notion. The first time, they ask Claude "Turn on Notion backup for Rotelo" (see "Turning on Notion backup" in `app-data.md`), then switch it on. The app keeps a private page called "Rotelo Languages backup" up to date after each review, quiz or new batch of words. **Restore from Notion** reads it back.
- **Remind me to back up**: on by default; shows a reminder on Today if there's been no backup for a week.

If they lost their Rotelo page (the artifact is gone) and have a backup: create a new app as in "Creating it", then have them open ⚙ Settings → Restore. Don't rebuild cards by hand from a backup in chat.
