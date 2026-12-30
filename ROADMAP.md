# Grasp development order

The first goal is a reliable path from a PDF or lecture video to a lesson a student can check against the source. Prioritize the following work in order. Each step has a concrete check before the next one starts.

## 1. Source selection and Course Mode · implemented

- Start with a PDF, notes, YouTube or a typed topic. Keep a ready-made sample accessible without setting up a model.
- Inspect PDFs locally. Let the student correct the type, choose the scope, preview text and edit chapter boundaries. Save one course and generate individual lessons on demand.
- **Check** a 500-page document end to end. Confirm that the last page is reachable, preview and saving make zero model requests, and re-opening a generated chapter preserves progress.

## 2. PDF accuracy and usage control · implemented

- Show the pages supporting each room and link them to the saved excerpts. Reject references outside the selected chapter. Flag missing text, broken reading order, tables and formulas that need review.
- Show the input size before generating. Estimate tokens where the active provider has a suitable tokenizer. Offer a smaller selection for limited context windows.
- Cover Turkish and English document signals, missing bookmarks, physical page numbers, incorrect quotes, budget limits and retries with repeatable local tests.
- **Check** that students can verify a claim, locate a misread passage and retry only the affected lesson.
- **Ongoing evaluation** should compare results across real course materials and models. Matching an excerpt cannot establish whether an explanation faithfully interprets it.

## 3. YouTube transcript accuracy and input budgets · implemented

- Keep one video as one lesson. Preview transcript language, coverage and timestamps before generation. Offer creator chapters and manual ranges as optional scope controls.
- Let the student paste a transcript if captions are missing. Keep the original timestamps and link lesson sources to playback.
- **Check** a long lecture and a video without captions. Verify the chosen time range in the model request and the playback links.

## 4. Adapt video prediction questions · implemented

- Use the amount of teaching material and available caption times to vary the number of stops. Avoid clustering predictions around a single passage.
- **Check** short, sparse and long lectures, including material with breaks and several original chapters.

## 5. Playlist Course Mode · implemented

- Preview an ordered list of videos without fetching all transcripts. Generate just the video a learner opens, with its own caption preview, budget and progress.
- **Check** a playlist with missing videos, duplicates and a lesson already in the library.

## 6. Simplify the study screen and library · implemented

- Reading Mode puts the source and lesson in one column. The room list shows progress and locked rooms. Gate results lead with feedback and keep the score breakdown and discussion one click away. The Boss shows one phase at a time and keeps the answer editable after a missed Strike.
- My library puts the last unfinished lesson and due reviews up front. Search opens saved chapters or takes students to the matching entry in the course outline. Export and model settings stay in the menu.
- **Check** that a first-time student can open a sample, create a lesson, answer a question and return to the right chapter on a phone and desktop.

## 7. Improve the animation engine · in progress

- Room visuals share playback, stepping, scrubbing, reset, speed and full-screen controls. Linked clips and labs share supported values. The local selector adds interactive examples to matching rooms that have no authored visual.
- Live Labs now support graphs, hierarchies, timelines, flows, comparisons, matrices and simulations. A room can present two views together. The original eight templates and structured text fallbacks work on saved rooms without regeneration.
- Next, compare generated labs against the source across different subjects. Check relation direction, units, row order and whether both views help answer the prediction.
- **Check** reduced motion, keyboard controls, narrow screens and a readable fallback when a visual fails. Verify important frames against the source.

## 8. Extend practice and recovery

- Bring due mistakes and weak concepts back into the course outline. Let students revisit the source before a new attempt.
- Add portable course backup and restore with explicit choices about including extracted source text and progress.
- **Check** that a restored course resumes at the right chapter without regenerating saved lessons or including source text in a curriculum-only export.
