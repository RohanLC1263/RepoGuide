# RQ-12 Voice questions, later (U3)

**Task:** T-010 Part B. **Date:** 2026-12-01. **Feeds:** a later U3 decision (after U1 is reliable). **Requirements:** U3, C1 (nothing leaves the machine in local mode), C2 (must fit beside the 7B), P1/P2.

**Labels:** [peer], [docs], [pract], [mkt] as in RQ-01. **Not legal advice:** the consent section only states that legal review is needed and why.

## Problem

U3: speak a question in a meeting and get the U1 answer. Speech must be transcribed locally in local mode, fit within 8 GB VRAM and 2-4 GB free RAM next to the 7B, and be fast enough that the whole round trip stays near P1/P2. Code identifiers are hard for speech recognisers ("isValidStatusCode", "_sender"), and recording other people raises consent issues.

## Options

**A. whisper.cpp (ggml) on CPU or GPU.** Local Whisper models from tiny to large-v3-turbo; quantised variants.

**B. faster-whisper (CTranslate2).** Python runtime; int8 quantisation.

**C. NVIDIA Parakeet (TDT 0.6B).** Strong English ASR; GPU-oriented.

**D. Operating-system dictation** (Windows voice typing, macOS dictation): no model to ship, but behaviour and privacy depend on the OS (some modes send audio to the vendor's cloud).

## Published evidence

- **whisper.cpp:** maintained (v1.9.6 "23 Nov", MIT) [docs] https://github.com/ggml-org/whisper.cpp. Model files: tiny ~75 MiB, base 142 MiB, small 466 MiB, medium 1.5 GiB, large 2.9 GiB; large-v3-turbo 1.5 GiB, or 547 MiB at q5_0 [docs] https://huggingface.co/ggerganov/whisper.cpp. Runtime memory roughly 0.3 GB (tiny) to 2 GB (medium) and ~4 GB (large) per community tables that disagree by up to ~20% [pract]. CPU latency on our laptop class: not found in primary sources; Unknown.
- **faster-whisper:** maintained (1.2.1 "31 Oct", MIT) [docs] https://github.com/SYSTRAN/faster-whisper. Adds a Python runtime to a TypeScript extension.
- **Parakeet TDT 0.6B:** licence statements conflict between NVIDIA's own pages (CC-BY-4.0 on Hugging Face for v2; "NVIDIA Community/Open Model License" on build.nvidia.com) [docs] https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2; GPU-optimised; CPU use not documented. Licence must be checked per version.
- **Consent:** US federal law is one-party consent, but around 11-12 states require all parties' consent (California, Florida, Illinois, Massachusetts, Washington and others), and for calls across states the stricter rule is generally advised [pract, legal publishers] https://www.justia.com/50-state-surveys/recording-phone-calls-and-conversations; https://www.rcfp.org/introduction-to-reporters-recording-guide/. Other countries (for example GDPR jurisdictions) add data-protection rules. Employer policies were not found in this search. **The product needs legal review before any capture of other people's voices.**

## Fit with constraints

| | C2 next to the 7B | C1 | Identifier accuracy | Packaging |
|---|---|---|---|---|
| A whisper.cpp base/small, CPU | ~0.4-0.9 GB RAM; no VRAM | Local | Unknown; bias with a prompt of repo identifiers is possible (Whisper's initial-prompt feature) | Native binary per platform |
| A large-v3-turbo q5, GPU | ~1 GB+ VRAM on top of the 7B's ~5 GB: tight | Local | Better | Same |
| B faster-whisper | Similar | Local | Similar | Python runtime |
| C Parakeet | GPU memory; CPU Unknown | Local | Unknown | NeMo/Python; licence unclear |
| D OS dictation | None | Depends on OS settings; may leave the machine | Poor on identifiers | None |

## Design principles (from U3 and the evidence)

- **Push-to-talk only**, the user's own voice, never always-listening, nothing recorded or stored by default; the transcript is shown and editable before it is sent as a question.
- Transcribe locally even in cloud mode unless the user enables cloud speech separately.
- Map spoken words to identifiers with the index (the same slot filling as RQ-01: "is valid status code" → `isValidStatusCode`), not by trusting the transcript.

## What to measure to decide

Later spike (after U1): word error rate on 30 spoken developer questions containing identifiers, latency and peak memory for whisper.cpp base/small (CPU) and turbo-q5 (GPU) on the hardware floor with the 7B loaded, and how often index-based identifier mapping recovers the right symbol.

## Tentative recommendation

**whisper.cpp with a small model on CPU, push-to-talk, transcript shown before sending, identifiers resolved against the index**, and a legal review of consent before anything beyond the user's own voice. **Confidence: medium** on the engine (maintained, MIT, small); latency on the laptop is **unknown**.
