# Local personal voice wake

English | [中文](README.zh.md)

## Use

Open **Voice wake** on Tide, enter a complete Chinese or English phrase, and click **Start enrollment** to record the first sample immediately. Local Silero stops capture after speech followed by a pause, then the phrase and speaker are checked. Successful first and second samples expose only **Record sample 2** and **Record sample 3**. Failure retries the current sample, keeping earlier successes. The third accepted sample saves automatically. **Enable voice wake** starts listening and returns to Tide. A save failure exposes **Retry saving**, without repeating enrollment.

Each sample is capped at eight seconds. The prototype ends capture approximately 0.95 seconds after speech (including VAD trailing silence); this is an adjustable acoustic endpoint, not semantic understanding. Cancel remains available. Pause, reset and delete live on the management view, not alongside enrollment steps. Saved registration resumes local listening at next launch. Pause, workspace switching and quitting release microphone capture.

Only a keyword match followed by a matching speaker embedding starts recording. Recording uses the existing microphone stream and retains buffered post-keyword speech during verification. Stop exposes local WAV playback and saving. Enrollment audio is transient; `userData/voice-wake/profile.json` stores only the phrase and normalized speaker features with owner-only file permissions. Delete removes the registration. Registration and wake processing do not make network calls. The optional outline integration owns any transcription requests after recording; it must state its separate data policy.

## Test voice wake

After enrollment, go to **Settings → Voice wake** on the home page and select **Test voice wake**. Start the test and say the enrolled phrase once, at your usual distance and volume. The results show sound capture, streaming keyword detection, phrase localization, speaker verification, and timeouts. The test does not start a normal recording, transcribe audio, or change enrollment. Run it again to keep and summarize the last ten attempts. Details show the microphone, volume, speaker similarity, and candidate computation time. Similarity is not a probability, and computation time is not end-to-end latency. Without a candidate, speaker verification does not run and cannot be the cause of failure.

After the test, the full-audio recheck uses the same in-memory sample to locate the phrase and verify the speaker again. Its result is separate from real-time detection. If only the recheck succeeds, investigate streaming processing first. If both miss, check pronunciation, audio capture, and the models. Localization reports clips that are too short or too quiet, or phrases it could not find again. The recheck cannot trigger voice wake or change thresholds, and its successes do not count toward the real-time success rate.

If it finds a keyword candidate but cannot locate a usable clip because it is missing, too short, or too quiet, normal detection can collect up to about 320 ms of additional audio, retrying the candidate every 160 ms. A located clip must still meet the existing speaker threshold. A speaker mismatch does not retry or lower that threshold. The additional wait and computation time are shown separately; neither establishes end-to-end latency. This retry addresses truncated endings, not an initial keyword miss. Compare results under the same conditions to measure improvement.

Test audio stays in local memory until the test finishes or is cancelled; it is not saved or uploaded. Results stay in the current page session. A pass validates only the detection chain, not the start of recording. Return to the home page to resume normal listening.

## Prepare and test

Dependencies are declared in the desktop package. Run `node voice/prepare-models.mjs` from `apps/desktop` to download and hash-check the pinned resources in `assets.json`. Models live in `resources/voice-models`, which is ignored by Git and included by desktop packaging. Runtime does not download missing resources or fall back to cloud models.

Run `node --test tests/tide-wake.node.test.mjs tests/tide-wake-ui.node.test.mjs` from `apps/desktop`. Native tests use the upstream audio fixtures. They cover keyword conversion, recent audio localization after silence, matching and unrelated speaker features, registration persistence, cancellation, PCM resampling, WAV generation and the renderer transition. They do not establish live-microphone accuracy or application response latency.

## Integration

`renderer/tide-wake.js` owns one microphone capture. `dshWake.control()` and `dshWake.audio()` are narrow, primary-frame-only preload methods. Main owns `WakeService`; one worker owns the sherpa-onnx native models. The three enrolled embeddings are averaged and normalized. The runtime uses Zipformer KWS zh-en 3M, ERes2Net-base and Silero to locate speech in the bounded cached candidate. The KWS decoder resets token timestamps after silence, so candidates are re-localized in the recent audio window before speaker verification. No new audio is awaited for this check. An older keyword outside the freshness window cannot authorize a later speaker.

Events emitted on the document are `tide:recording-start` with `{source, verificationMs, samples}`, `tide:recording-audio` with `{samples}`, `tide:recording-stop` with `{source, blob, audioSeconds}`, and `tide:recording-discard`. Samples are mono Float32 PCM at 16 kHz. A downstream consumer requests stop using `tide:finish-recording`; it must not acquire a second microphone stream. `tide:open-voice-settings` opens enrollment. Downstream code must release subscriptions and cancel pending processing when a recording is discarded.

## Limitations and configuration

Use a sufficiently long phrase rather than a bare, common name. The first version accepts 4–40 characters and requires at least 0.65 seconds of voice for verification; the keyword must fit the six-second candidate window. English words must be present in the packaged pronunciation lexicon. Chinese names with ambiguous pronunciation may need a different phrase. Noise, distance, overlap, short phrases and replay attacks require live validation. A voiceprint is not a secure credential for payments or unlocking. This feature wakes an already-running application's recording mode; it does not wake a sleeping Mac or launch a quit application, and it does not verify every subsequent instruction.

`DSH_WAKE_SPEAKER_THRESHOLD` sets the speaker cosine threshold for wake and diagnostics (default 0.50, range 0.4–0.95). Enrollment requires at least 0.65. Lower wake thresholds can accept more unintended speakers and start recording accidentally. `DSH_WAKE_VERIFY_DEADLINE_MS` sets the candidate computation deadline (default 500; allowed 100–1000 ms). These are uncalibrated prototype settings. A missed deadline rejects the candidate; a worker timeout stops listening. Report model computation separately from end-to-end latency. Measure wake-word end to visible recording feedback, false accepts, false rejects and idle resource use on the target Mac before making an accuracy or latency promise.
