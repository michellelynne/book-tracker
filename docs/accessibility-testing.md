# Testing Sequel Keeper with people

The automated scan (`npm test`) catches contrast, labels and structure problems, roughly a third of
what real people run into. These two checks cover the rest. Plan about an hour for each.

## 1. Try it yourself with VoiceOver (Mac or iPhone)

Turn VoiceOver on and off with **Command + F5** on a Mac, or **Settings > Accessibility > VoiceOver**
on an iPhone (triple-click the side button to toggle once it's set up).

On a Mac, move with **Control + Option + arrow keys** and press **Control + Option + Space** to click.
On an iPhone, swipe right and left to move, double-tap to click.

Check each item and note anything confusing:

- [ ] On the shelves, can you tell which bookcase you're in (Ready to read, Coming soon...) from what's read aloud?
- [ ] Does each book say its full title, number and whether you've read it?
- [ ] Does the "skip to" link let you jump to the next bookcase?
- [ ] In List view, does each row read as one clear sentence-like item?
- [ ] Open a book: does focus land in the pop-up, and does Escape close it and put you back where you were?
- [ ] In Settings, are every checkbox and choice read with its label?
- [ ] Import a file: do you hear the progress and when it's done?

Also try **keyboard only** (no mouse): Tab moves between controls, the arrow keys move between books on a
shelf, Enter opens, Escape closes.

## 2. Watch two or three people use it

Pick people who aren't developers, ideally including someone who uses large text, someone over 60, and
someone who mostly uses their phone. Use their own phone or computer.

Give them tasks, then stay quiet and watch. Don't explain the screen; where they hesitate is the finding.

1. "Find a series you have a book ready to read in, and tell me the next book."
2. "Mark a book as read."
3. "Show only audiobooks."
4. "Make the books bigger." (or "Switch to the list.")
5. "Find out when the next book in a series comes out."
6. "Change which store buttons you see."

After each task ask: "What did you expect to happen?" and "Was anything hard to read?"

Write down where they paused, tapped the wrong thing or squinted. Three people find most of the big problems.
