import test from 'node:test'
import assert from 'node:assert/strict'
import {
  R1_EVALUATION_LIMITATIONS,
  evaluateRuns,
  formatReportMarkdown,
  validateRunsDocument,
  validateTaskPack,
} from '../../../scripts/r1-evaluate.mjs'

function samplePack() {
  return {
    schema: 1,
    packId: 'r1-eval-sample',
    title: 'R1 read-only sample pack',
    arms: [
      { id: 'fixed', role: 'baseline', label: 'Fixed baseline', executor: 'deepseek-v4.1-flash' },
      { id: 'routed', role: 'candidate', label: 'Routed policy' },
    ],
    tasks: [
      {
        id: 'c1-review',
        title: 'Compact spec-driven review',
        taskKind: 'compact-code-review',
        priority: 'balanced',
        promptFile: 'tasks/c1-review.txt',
        scoring: {
          kind: 'findings',
          seeds: [
            { id: 'F1', file: 'src/leaseStore.js', lineStart: 15, lineEnd: 16, allTerms: ['lease'], anyTerms: ['expiresAt', 'expiry'] },
            { id: 'F2', file: 'src/workflowRunner.js', lineStart: 44, lineEnd: 48 },
            { id: 'F4', file: 'src/tokenBucket.js', lineStart: 19, lineEnd: 21, anyTerms: ['Math.max', 'Math.min'] },
          ],
        },
      },
      {
        id: 'b2-spec',
        title: 'Spec consistency',
        taskKind: 'spec-consistency',
        prompt: 'Report direct contradictions only.',
        scoring: {
          kind: 'conflicts',
          seeds: [
            { id: 'C1', sections: ['1'], allTerms: ['60'] },
            { id: 'C3', sections: ['3'], anyTerms: ['approval', 'merge'] },
          ],
        },
      },
      {
        id: 'dense-manual',
        title: 'Dense review (manual rubric)',
        taskKind: 'dense-code-review',
        promptFile: 'tasks/dense.txt',
        scoring: { kind: 'manual' },
      },
    ],
  }
}

function sampleRuns() {
  return {
    schema: 1,
    packId: 'r1-eval-sample',
    runs: [
      {
        taskId: 'c1-review',
        armId: 'routed',
        status: 'completed',
        output: 'host-validated envelope',
        validation: {
          accepted: [
            {
              id: 'F1',
              file: 'src\\leaseStore.js',
              lineStart: 16,
              lineEnd: 16,
              title: 'Expired lease handling',
              evidence: 'now <= expiresAt rejects exact expiry',
            },
            {
              id: 'F-over',
              file: 'src/audit.js',
              lineStart: 1,
              lineEnd: 1,
              title: 'Extra finding outside seeds',
            },
          ],
          rejected: [{ index: 2, reason: 'malformed lineEnd' }],
        },
        trace: {
          elapsedMs: 22000,
          snapshot: { unchanged: true },
          boundary: { ownership: 'external-provider' },
        },
        elapsedMs: 33000,
        usage: { totalTokens: 10000, source: 'dsh-session-log' },
      },
      {
        taskId: 'b2-spec',
        armId: 'routed',
        status: 'completed',
        output: JSON.stringify({ conflicts: [
          { id: 'C1', sections: ['1', '1'], summary: 'Token lasts 60 minutes versus permanent login.' },
          { id: 'C3', sections: [3], summary: 'Only one approval can merge.' },
          { id: 'C2', sections: ['2'], summary: 'Overreach about visitor push.' },
        ] }),
        trace: { elapsedMs: 4000 },
        elapsedMs: 18000,
        usage: { totalTokens: 8500, source: 'dsh-session-log' },
      },
      {
        taskId: 'dense-manual',
        armId: 'routed',
        status: 'completed',
        output: 'src/tokenBucket.js line 20 should use Math.min.',
        trace: { elapsedMs: 900 },
        elapsedMs: 1250,
        usage: { totalTokens: 500, costUsd: 0.001, source: 'dsh-session-log', costSource: 'provider-rate-card' },
      },
      {
        taskId: 'c1-review',
        armId: 'fixed',
        status: 'completed',
        output: '```json\n' + JSON.stringify({ findings: [
          {
            id: 'B1',
            file: 'src/workflowRunner.js',
            lineStart: 45,
            lineEnd: 46,
            title: 'Completion lacks fence check',
          },
        ] }) + '\n```',
        trace: { elapsedMs: 40000 },
        elapsedMs: 46000,
        usage: { totalTokens: 9000, source: 'dsh-session-log' },
      },
      {
        taskId: 'b2-spec',
        armId: 'fixed',
        status: 'completed',
        output: JSON.stringify({ conflicts: [
          { sections: ['1'], summary: 'Validation token lifetime is unclear.' },
        ] }),
        elapsedMs: 11000,
        usage: { totalTokens: 8000, source: 'dsh-session-log' },
      },
      {
        taskId: 'dense-manual',
        armId: 'fixed',
        status: 'aborted',
        error: { code: 'RUNTIME_ABORTED', message: 'cancelled by evaluation driver' },
      },
    ],
  }
}

test('task-pack validator rejects malformed protocols and duplicate ids', () => {
  assert.equal(validateTaskPack(samplePack()).packId, 'r1-eval-sample')
  for (const invalid of [
    { ...samplePack(), schema: 2 },
    { ...samplePack(), arms: [...samplePack().arms, { id: 'fixed', role: 'candidate' }] },
    { ...samplePack(), arms: [{ id: 'bad arm', role: 'candidate' }] },
    { ...samplePack(), arms: [{ id: 'fixed', role: 'other' }] },
    { ...samplePack(), tasks: [...samplePack().tasks, samplePack().tasks[0]] },
    { ...samplePack(), tasks: [{ ...samplePack().tasks[0], prompt: 'and a file too' }] },
    { ...samplePack(), tasks: [{ ...samplePack().tasks[0], promptFile: '../escape.txt' }] },
    { ...samplePack(), tasks: [{ ...samplePack().tasks[0], taskKind: 'write-something' }] },
    { ...samplePack(), tasks: [{ ...samplePack().tasks[0], scoring: { kind: 'manual', seeds: [] } }] },
    { ...samplePack(), tasks: [{ ...samplePack().tasks[0], scoring: { kind: 'findings', seeds: [] } }] },
    { ...samplePack(), tasks: [{ ...samplePack().tasks[0], scoring: { kind: 'findings', seeds: [
      { id: 'F1', file: 'src/a.js', lineStart: 2, lineEnd: 1 },
    ] } }] },
    { ...samplePack(), tasks: [{ ...samplePack().tasks[1], scoring: { kind: 'conflicts', seeds: [
      { id: 'C1', sections: [] },
    ] } }] },
    { ...samplePack(), tasks: [{ ...samplePack().tasks[0], scoring: { kind: 'findings', seeds: [
      { id: 'F1', file: 'src/a.js', lineStart: 1, lineEnd: 1 },
      { id: 'F1', file: 'src/b.js', lineStart: 1, lineEnd: 1 },
    ] } }] },
  ]) {
    assert.throws(() => validateTaskPack(invalid), /invalid R1 task pack/)
  }
})

test('runs validator rejects malformed records, unknown references, unattributed usage and bad validation', () => {
  const pack = samplePack()
  const base = sampleRuns()
  assert.equal(validateRunsDocument(pack, base).packId, 'r1-eval-sample')
  for (const invalid of [
    { ...base, schema: 2 },
    { ...base, packId: 'another-pack' },
    { ...base, runs: [...base.runs, base.runs[0]] },
    { ...base, runs: [{ ...base.runs[0], taskId: 'unknown' }] },
    { ...base, runs: [{ ...base.runs[0], armId: 'unknown' }] },
    { ...base, runs: [{ ...base.runs[0], status: 'missing' }] },
    { ...base, runs: [{ ...base.runs[0], output: undefined }] },
    { ...base, runs: [{ ...base.runs[0], elapsedMs: -1 }] },
    { ...base, runs: [{ ...base.runs[0], usage: { totalTokens: 4 } }] },
    { ...base, runs: [{ ...base.runs[0], usage: { totalTokens: -1, source: 'dsh-session-log' } }] },
    { ...base, runs: [{ ...base.runs[0], usage: { costUsd: 0.01, source: 'dsh-session-log' } }] },
    { ...base, runs: [{ ...base.runs[0], validation: { accepted: [] } }] },
    { ...base, runs: [{ ...base.runs[2], trace: { elapsedMs: -5 } }] },
  ]) {
    assert.throws(() => validateRunsDocument(pack, invalid), /invalid R1 runs document/)
  }
})

test('evaluateRuns scores findings/conflicts, statuses, paired metrics and observations without mutating inputs', () => {
  const pack = samplePack()
  const runs = sampleRuns()
  const packSnapshot = JSON.stringify(pack)
  const runsSnapshot = JSON.stringify(runs)
  const report = evaluateRuns(pack, runs)
  assert.equal(JSON.stringify(pack), packSnapshot)
  assert.equal(JSON.stringify(runs), runsSnapshot)
  assert.equal(report.packId, 'r1-eval-sample')
  assert.deepEqual(report.limitations, [...R1_EVALUATION_LIMITATIONS])

  const routed = report.arms.find((arm) => arm.id === 'routed')
  const fixed = report.arms.find((arm) => arm.id === 'fixed')
  assert.equal(routed.role, 'candidate')
  assert.deepEqual(routed.statuses, { completed: 3, failed: 0, refused: 0, aborted: 0, missing: 0 })
  assert.deepEqual(fixed.statuses, { completed: 2, failed: 0, refused: 0, aborted: 1, missing: 0 })
  assert.equal(routed.quality.scoredTasks, 2)
  assert.equal(routed.quality.truePositives, 3)
  assert.equal(routed.quality.falsePositives, 2)
  assert.equal(routed.quality.falseNegatives, 2)
  assert.equal(routed.quality.precision, 0.6)
  assert.equal(routed.quality.recall, 0.6)
  assert.equal(routed.quality.hostValidatedTasks, 1)
  assert.equal(routed.quality.unvalidatedTasks, 0)
  assert.equal(routed.quality.rejectedFindings, 1)
  assert.equal(routed.quality.invalidCandidates, 0)
  assert.equal(routed.quality.manualTasks, 1)
  assert.equal(routed.usage.tokenSamples, 3)
  assert.equal(routed.usage.totalTokens, 19000)
  assert.equal(routed.usage.costSamples, 1)
  assert.equal(routed.usage.totalCostUsd, 0.001)
  assert.deepEqual(routed.usage.sources, ['dsh-session-log', 'provider-rate-card'])
  assert.equal(routed.timing.elapsedSamples, 3)
  assert.equal(routed.timing.meanElapsedMs, 17416.7)
  assert.equal(routed.timing.overheadProxySamples, 3)
  assert.equal(routed.observations.externalBoundaryUnverified, 1)
  assert.equal(routed.observations.snapshotChanged, 0)

  assert.equal(fixed.quality.truePositives, 1)
  assert.equal(fixed.quality.falsePositives, 1)
  assert.equal(fixed.quality.falseNegatives, 4)
  assert.equal(fixed.quality.precision, 0.5)
  assert.equal(fixed.quality.recall, 0.2)
  assert.equal(fixed.quality.unvalidatedTasks, 1)
  assert.equal(fixed.quality.manualTasks, 0)
  assert.equal(fixed.quality.incompleteTasks, 1)
  assert.equal(fixed.usage.tokenSamples, 2)
  assert.equal(fixed.usage.missingTokenSamples, 1)

  const c1 = report.tasks.find((task) => task.id === 'c1-review')
  assert.equal(c1.arms.routed.quality.hostValidated, true)
  assert.deepEqual(c1.arms.routed.quality.matchedSeeds, ['F1'])
  assert.deepEqual(c1.arms.routed.quality.missedSeeds, ['F2', 'F4'])
  assert.equal(c1.arms.fixed.quality.hostValidated, false)
  assert.equal(c1.arms.fixed.quality.unvalidated, true)
  assert.deepEqual(c1.arms.fixed.quality.matchedSeeds, ['F2'])
  const b2 = report.tasks.find((task) => task.id === 'b2-spec')
  assert.deepEqual(b2.arms.routed.quality.matchedSeeds, ['C1', 'C3'])
  assert.equal(b2.arms.routed.quality.falsePositives, 1)
  assert.equal(b2.arms.fixed.quality.truePositives, 0)
  assert.equal(b2.arms.fixed.quality.falsePositives, 1)
  assert.deepEqual(report.tasks.find((task) => task.id === 'dense-manual').arms.routed.quality, {
    kind: 'manual', scored: false, code: 'manual', reason: 'manual scoring',
  })

  assert.equal(report.comparisons.length, 1)
  const comparison = report.comparisons[0]
  assert.equal(comparison.candidate, 'routed')
  assert.equal(comparison.baseline, 'fixed')
  assert.equal(comparison.deltaConvention, 'candidate - baseline')
  assert.equal(comparison.statusDelta.completed.delta, 1)
  assert.equal(comparison.statusDelta.aborted.delta, -1)
  assert.deepEqual(comparison.quality, {
    pairedTasks: 2,
    candidate: { truePositives: 3, falsePositives: 2, falseNegatives: 2, precision: 0.6, recall: 0.6 },
    baseline: { truePositives: 1, falsePositives: 1, falseNegatives: 4, precision: 0.5, recall: 0.2 },
    delta: { truePositives: 2, falsePositives: 1, falseNegatives: -2, precision: 0.1, recall: 0.4 },
  })
  assert.equal(comparison.elapsed.pairs, 2)
  assert.equal(comparison.elapsed.deltaMeanMs, -3000)
  assert.equal(comparison.tokens.pairs, 2)
  assert.equal(comparison.tokens.deltaTotalTokens, 1500)
  assert.equal(comparison.tokens.deltaMeanTokens, 750)
  assert.equal(comparison.cost.pairs, 0)
  assert.equal(comparison.cost.deltaTotalUsd, null)
})

test('failed, refused, missing and invalid-output runs are reported without invented quality', () => {
  const pack = {
    schema: 1,
    packId: 'status-pack',
    arms: [
      { id: 'fixed', role: 'baseline' },
      { id: 'routed', role: 'candidate' },
    ],
    tasks: [
      {
        id: 'review', taskKind: 'compact-code-review', prompt: 'Review.',
        scoring: { kind: 'findings', seeds: [{ id: 'F1', file: 'src/a.js', lineStart: 1, lineEnd: 2 }] },
      },
      {
        id: 'manual', taskKind: 'dense-code-review', prompt: 'Review.',
        scoring: { kind: 'manual' },
      },
    ],
  }
  const runs = {
    schema: 1,
    packId: 'status-pack',
    runs: [
      {
        taskId: 'review', armId: 'routed', status: 'completed', output: 'Prose only, no JSON.',
        elapsedMs: 100,
        usage: { totalTokens: 50, source: 'dsh-session-log' },
      },
      {
        taskId: 'review', armId: 'fixed', status: 'failed',
        error: { code: 'REVIEW_NOT_COMPLETED', message: 'provider failure' },
      },
      { taskId: 'manual', armId: 'routed', status: 'refused', error: { code: 'DELEGATION_BUDGET_EXCEEDED' } },
    ],
  }
  const report = evaluateRuns(pack, runs)
  const routed = report.arms.find((arm) => arm.id === 'routed')
  const fixed = report.arms.find((arm) => arm.id === 'fixed')
  assert.deepEqual(routed.statuses, { completed: 1, failed: 0, refused: 1, aborted: 0, missing: 0 })
  assert.deepEqual(fixed.statuses, { completed: 0, failed: 1, refused: 0, aborted: 0, missing: 1 })
  assert.equal(routed.quality.scoredTasks, 0)
  assert.equal(routed.quality.invalidOutputTasks, 1)
  assert.equal(routed.quality.incompleteTasks, 1)
  assert.equal(fixed.quality.scoredTasks, 0)
  assert.equal(fixed.quality.incompleteTasks, 2)
  assert.equal(report.tasks[0].arms.routed.quality.code, 'invalid-output')
  assert.equal(report.tasks[0].arms.fixed.quality.code, 'run-not-completed')
  assert.equal(report.tasks[1].arms.fixed.quality.code, 'missing-run')
  const comparison = report.comparisons[0]
  assert.equal(comparison.quality, null)
  assert.equal(comparison.elapsed.pairs, 0)
  assert.equal(comparison.elapsed.deltaMeanMs, null)
  assert.equal(comparison.tokens.pairs, 0)
  assert.equal(comparison.unpairedTasks, 1)
})

test('report markdown renders arm, comparison, task and limitation sections with explicit missing data', () => {
  const report = evaluateRuns(samplePack(), sampleRuns())
  const markdown = formatReportMarkdown(report)
  assert.match(markdown, /^# R1 evaluation report: r1-eval-sample/m)
  assert.match(markdown, /\| routed \(Routed policy\) \| candidate \|/)
  assert.match(markdown, /### routed vs fixed/)
  assert.match(markdown, /\| Precision \(paired\) \| 60\.0% \| 50\.0% \| \+0\.1 \|/)
  assert.match(markdown, /\| Elapsed ms \(paired\) \| 25500 \(2 pairs\) \| 28500 \| -3000 ms mean \|/)
  assert.match(markdown, /\| Tokens \(paired\) \| 18500 \(2 pairs\) \| 17000 \| \+1500 total \|/)
  assert.match(markdown, /\| dense-manual \| dense-code-review \| fixed \| aborted \| run-not-completed \| — \| — \|/)
  assert.match(markdown, /## Limitations[\s\S]*never imputed/)
  assert.doesNotMatch(markdown, /statistically significant;/)
})
