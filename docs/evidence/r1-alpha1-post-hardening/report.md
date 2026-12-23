# R1 evaluation report: r1-alpha1-post-hardening-20261223

Post-hardening v0.2.0-alpha.1 routed real-model smoke (synthetic lab tasks; candidate arm only)

Descriptive lab comparison only; see Limitations below.

## Arms

| Arm | Role | Completed | Failed | Refused | Aborted | Missing | TP | FP | FN | Precision | Recall | Mean elapsed ms | Token samples |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| routed (R1 routed readonly executor) | candidate | 3 | 0 | 0 | 0 | 0 | 11 | 3 | 0 | 78.6% | 100.0% | 32180.30 | 2/3 |

## Candidate vs baseline

No candidate/baseline arm pair was declared.

## Task results

| Task | Kind | Arm | Status | Quality | Elapsed ms | Tokens |
|---|---|---|---|---|---:|---:|
| spec-b2 | spec-consistency | routed | completed | TP 5 / FP 3 / FN 0 | 34511 | 20834 |
| c1-compact | compact-code-review | routed | completed | TP 5 / FP 0 / FN 0 | 36533 | — |
| tokenbucket-dense | dense-code-review | routed | completed | TP 1 / FP 0 / FN 0 | 25497 | 24932 |

## Limitations

- Lab/synthetic evidence only: quality deltas are descriptive, not statistical significance or proof of real-user demand.
- Token/cost deltas use only paired completed runs where both arms report numeric values with declared sources; missing values are never imputed.
- Findings are scored against the task seed list: unmatched candidates are false positives and missed seeds are false negatives.
- Host-validated findings use run.validation.accepted when present; otherwise parsed JSON findings are marked unvalidated.
- elapsedMs is the full recorded run time; trace.elapsedMs is route execution only. overheadProxyMs = elapsedMs - trace.elapsedMs is a coarse host/main-Agent overhead proxy, not pure routing cost.
- External ACP boundaries remain deployment prerequisites; trace observations do not prove native permission policy.
- Manual-scored tasks contribute status/timing/usage observations only and never quality metrics.
