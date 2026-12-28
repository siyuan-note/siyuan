# Writing the SiYuan user guide

[中文](USER-GUIDE-WRITING.zh-CN.md)

These guidelines apply to the bundled notebooks in [`app/guide/`](../app/guide/). Find the existing section for the task first. Update that section and link to it from related topics.

## What to include

Check coverage by listing what readers can accomplish. For each task, explain when to use the feature, what it affects and any prerequisites, non-obvious steps, limits or platform differences. Warn about data loss and irreversible actions before the risky step.

**Without this sentence, could readers still complete the task safely and understand the result?** If so, omit it. Skip routine steps and details the interface makes clear. Mention defaults or step order only when they affect a decision or prevent mistakes. Leave out implementation notes and changelog prose.

| Example | Decision | Reason |
|---|---|---|
| Both options are unchecked by default. You can enable either or both. | Omit | The checkboxes already show this |
| When revealing items one at a time, wait for all of them to appear before rating the card. | Omit | The review interface guides the sequence |
| Cards with the same scheduling preset share daily limits across decks. | Keep | This explains why fewer cards may appear |
| Rolling back a file replaces its current version. Save any edits you want to keep first. | Keep | The reader needs to know what could be lost |

## Structure and wording

- Use searchable headings. Answer questions immediately. For example, start the answer to “Why are there fewer cards than expected?” with the review scope, due dates and limits. Explain how a card inherits its preset separately.
- Put everyday use before advanced settings, format limits and configuration syntax. Keep any restriction that affects the task next to the relevant instruction.
- Match the surrounding tone and write naturally in each language. Reuse familiar examples, such as meeting notes and a project plan for references and backlinks, or a reading list for databases and flashcards. Give enough context for readers who land directly on the section.
- Use a short table when readers need help choosing. For a database mirror and a complete copy, compare how edits affect the original.

## Links and consistency

For a specific task, link directly to the relevant section or block. For example, “mobile shorthand” in *Web clipping* links to “Shorthand” in *Mobile app*. Link the whole document for an overview.

After renaming, moving or rewriting content, check incoming references and read the surrounding sentences. Update the title shown in dynamic references and keep custom link text when it still fits.

A working link can still point readers to a command the section no longer mentions. For example, a troubleshooting note about missing images on a phone can give the remedy directly.

> A `file://` link points to a file on your computer. On that computer, reinsert the image as an asset in the note. Then sync the note to your phone.

## Languages and file format

- Enumerate [`app/guide/`](../app/guide/) and use [`Constants.HELP_PATH`](../app/src/constants.ts) to identify the English, Simplified Chinese, Traditional Chinese, Japanese and Russian notebooks. Match coverage, level of detail and warnings across all five. Use each locale’s UI labels.
- Follow the [`.sy` format](SY-FORMAT.md). Preserve existing IDs, assign fresh IDs to new blocks and validate the edited JSON. Block references must resolve within the same language’s notebook.
- In paths such as <kbd>Settings</kbd> - <kbd>Flashcard</kbd> - <kbd>Review</kbd>, use one `NodeTextMark` per level and set `TextMarkType` to `"kbd"`. Separate levels with a `NodeText` containing a hyphen (`-`) with one ASCII space on each side. Leave one ASCII space between the path and prose except at block boundaries, after full-width punctuation or before punctuation.
- Omit final periods from guide list items. Punctuate prose, headings, labels, standalone links and technical syntax naturally.

## Verification

Review the diff. Check the behavior, labels and menu paths against the app on the affected platforms. Follow changed links and check that examples, screenshots and warnings still match the instructions.

From the repository root, run the [reference checks](../app/tests/guideIsolation.test.js) and [media checks](../app/tests/guideMediaAssets.test.js).

```sh
node --test app/tests/guideIsolation.test.js app/tests/guideMediaAssets.test.js
```

The tests check ID formats, block reference targets, titles shown in dynamic document references and local audio and video assets. Review the meaning of links and the accuracy of images separately.
