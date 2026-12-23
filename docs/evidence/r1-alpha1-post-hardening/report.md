# R1 evaluation report: r1-alpha1-post-hardening-20261223

Post-hardening v0.2.0-alpha.1 real-model smoke: routed vs fixed single-agent baseline (synthetic lab tasks)

Descriptive lab comparison only; see Limitations below.

## Arms

| Arm | Role | Completed | Failed | Refused | Aborted | Missing | TP | FP | FN | Precision | Recall | Mean elapsed ms | Token samples |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| fixed (Fixed single-agent DSH baseline) | baseline | 3 | 0 | 0 | 0 | 0 | 11 | 0 | 0 | 100.0% | 100.0% | 22336.70 | 3/3 |
| routed (R1 routed readonly executor) | candidate | 3 | 0 | 0 | 0 | 0 | 11 | 3 | 0 | 78.6% | 100.0% | 32180.30 | 2/3 |

## Candidate vs baseline

### routed vs fixed

| Measure | Candidate | Baseline | Delta (candidate - baseline) |
|---|---:|---:|---:|
| Completed tasks | 3 | 3 | 0 |
| Failed / refused / aborted / missing | 0 | 0 | 0 |
| Paired quality tasks | 3 | 3 | 0 |
| TP / FP / FN (paired) | 11/3/0 | 11/0/0 | 0/+3/0 |
| Precision (paired) | 78.6% | 100.0% | -0.2143 |
| Recall (paired) | 100.0% | 100.0% | 0 |
| Elapsed ms (paired) | 32180.30 (3 pairs) | 22336.70 | +9843.7 ms mean |
| Tokens (paired) | 45766 (2 pairs) | 24228 | +21538 total |
| USD (paired) | — (0 pairs) | — | — |

## Task results

| Task | Kind | Arm | Status | Quality | Elapsed ms | Tokens |
|---|---|---|---|---|---:|---:|
| spec-b2 | spec-consistency | fixed | completed | TP 5 / FP 0 / FN 0 | 14718 | 8367 |
| spec-b2 | spec-consistency | routed | completed | TP 5 / FP 3 / FN 0 | 34511 | 20834 |
| c1-compact | compact-code-review | fixed | completed | TP 5 / FP 0 / FN 0 (unvalidated) | 38931 | 20987 |
| c1-compact | compact-code-review | routed | completed | TP 5 / FP 0 / FN 0 | 36533 | — |
| tokenbucket-dense | dense-code-review | fixed | completed | TP 1 / FP 0 / FN 0 (unvalidated) | 13361 | 15861 |
| tokenbucket-dense | dense-code-review | routed | completed | TP 1 / FP 0 / FN 0 | 25497 | 24932 |

## Limitations

- Lab/synthetic evidence only: quality deltas are descriptive, not statistical significance or proof of real-user demand.
- Token/cost deltas use only paired completed runs where both arms report numeric values with declared sources; missing values are never imputed.
- Findings are scored against the task seed list: unmatched candidates are false positives and missed seeds are false negatives.
- Host-validated findings use run.validation.accepted when present; otherwise parsed JSON findings are marked unvalidated.
- elapsedMs is the full recorded run time; trace.elapsedMs is route execution only. overheadProxyMs = elapsedMs - trace.elapsedMs is a coarse host/main-Agent overhead proxy, not pure routing cost.
- External ACP boundaries remain deployment prerequisites; trace observations do not prove native permission policy.
- Manual-scored tasks contribute status/timing/usage observations only and never quality metrics.
