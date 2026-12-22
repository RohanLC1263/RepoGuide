# S5 claim set: raw material (T-026)

Pre-registration: `../claims_S5_prereg.md`. The scripts that produced these files are in `scripts/claims_s5/`.

- `answers/`: the 75 Claude Code answers, one JSON file per run. `A_*` is condition A (reads the clone, 40 runs) and `B_*` is condition B (from memory, 35 runs). Each file holds the prompt, result, model, turns and permission denials.
- `report_passages.json`: the 9 verbatim passages from the T-021 to T-025 reports, with their source line ranges.
- `extraction/`: Appendix A extraction output for each answer and passage, plus `_template.txt`.
- `grader/`: the blind second grader's raw output. `bNNN.json` holds one batch of at most 12 claims; `_batches.json` maps each batch to its claim ids; `_prompt_example.txt` is one prompt as sent.

The files derived from these:

- `../claims_S5.jsonl`: 1,315 claims. Each has its id, source, condition (A / B / report / synthetic), structured claim and verbatim `source_text`. Synthetic claims also carry `perturbation` and `perturbed_from`.
- `../claims_S5_labels.jsonl`: the final labels, the frozen primary label, the grader's label and the adjudication note.
- `../claims_S5_adjudication.json`: every primary/grader disagreement and how it was decided.
- `../claims_S5_meta.json`: counts, agreement before adjudication, the SHA-256 of the primary labels frozen before the grader output was read, and the spot-check draws.
