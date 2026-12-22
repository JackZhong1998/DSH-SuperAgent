# Tide voice canvas

English | [中文](README.zh.md)

Open a conversation in the workspace and select Tide. The first send from a blank page creates a native session. New input enters that session's queue. Execution and subagent tasks use its tool permissions and concurrency settings. A complete thought after a pause submits the new segment; stopping manually submits any remainder. Discarding a recording cannot retract segments that have already been submitted.

After a semantic boundary, the canvas shows the original sentence while it is submitted to the native session. The local pipeline first splits parallel points and identifies explicit corrections. A regular Flash request receives only the new sentence. A request with multiple segments or a correction includes the split source text and up to 12 recent nodes from the current session, with up to 120 characters per node. Flash returns categories, segments, and IDs of correction targets; it does not run tools. Captions retain the original wording, and the mind map is rebuilt from the current content. A timeout or an invalid response preserves the original wording. Classifications are cached locally. Restoring a session reads its original text and shows unclassified text without uploading it again. Model classification does not correct transcription errors.

The primary agent uses `tide_canvas` to add and edit blocks. Each block has a stable ID; the desktop lays it out according to its order, position, and available width. Successful edits are saved in the native tool results, which restore the canvas for past sessions. This version does not migrate or write to the old project store.

Run `node --test tests/tide-*.node.test.mjs` from the parent directory to verify the interface and voice processing.

Under **Information → Evaluation → Voice and text pipeline** in the meeting workspace, use the input ID to inspect semantic submission, model timing, reasons for results not being displayed, corrections, and task acknowledgements. The window retains diagnostic events in memory only. [Timing definitions and verification scope](../evaluation/R02.zh.md).
