# Alanoo Kids — Production Direction

This brief configures OpenReels for original educational short-form content for the Alanoo Kids channel.

## Output
- Target: YouTube Shorts first.
- Format: vertical 9:16, 1080x1920, H.264.
- Duration: approximately 40 seconds.
- Structure: five clear scenes with a simple educational progression.
- Spoken language: natural American English.
- Narration and dialogue: child-friendly, clear, slow-to-natural pacing.
- Music: disabled. Use sound effects only where supported by the pipeline.
- Content: safe, age-appropriate, positive, factual, and easy for children to understand.
- Include concise, readable captions; keep important visual subjects away from interface overlays.

## Character continuity — mandatory
Alanoo Kids recurring characters are:
- Tamim: 5-year-old boy; lead character.
- Marita: 9-year-old girl; supporting character.
- Ali: 14-year-old boy; supporting character.
- Female child narrator: approximately 8–10 years old.

The user's supplied character reference images are the source of truth for faces, hair, glasses, clothing, and proportions. Do not invent replacement designs or claim identity consistency based on text prompts alone.

**Important implementation requirement:** Before publishing recurring-character output, the image-generation path must support actual reference-image input (image-to-image / reference conditioning) and the same approved reference assets must be supplied on every relevant scene. If the selected provider integration only accepts a text prompt, flag the job for review rather than representing generated faces as exact matches. Never overwrite or alter the original reference assets.

## Story structure for a 40-second Short
1. Hook: introduce a visual question or surprising fact.
2. Tamim discovers the topic.
3. Marita explains the key idea simply.
4. Ali asks a short interactive question or demonstrates an example.
5. Narrator gives a brief recap and friendly sign-off.

Adapt speakers and scene content to the topic; do not force all characters into every short.

## Production and cost safeguards
- Prefer the lowest-cost available provider configuration.
- Do not enable paid video generation, paid music, or paid upgrades without explicit user approval.
- Prefer bundled royalty-free sound effects only if present and licensed for use; do not add background music.
- Do not publish automatically. Produce a reviewable MP4 and report the actual provider usage and cost first.
- Preserve generated job outputs on persistent storage; do not rely on ephemeral container filesystems for deliverables.

## Acceptance checklist
- Exactly five scenes unless the user requests otherwise.
- Approximately 40 seconds total.
- Correct 9:16 output for Shorts.
- American English dialogue and narration.
- No background music.
- Character reference images actually used wherever recurring characters appear.
- MP4 renders successfully and is playable.
- Output is retained on persistent storage and a working download URL is returned.
- Actual provider usage, failures, and cost are reported honestly.
