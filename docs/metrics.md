# Product Metrics

These are core metrics. They get tracked from the first prototype and should be visible on
an internal dashboard. Every feature proposal should name which metric it moves.

## North-star metrics

| Metric | Definition | Direction | Early target |
| --- | --- | --- | --- |
| **Time to first value (TTFV)** | Time from entering a website to the first useful deliverable (an audit finding, a fixed issue, a drafted campaign) the owner views or approves | ↓ | < 10 min |
| **Onboarding completion rate** | Share of sign-ups that finish all 5 onboarding steps | ↑ | > 70% |
| **Manual interventions per task** | Average number of times a person had to act (approve, answer, fix, re-auth) per finished task | ↓ | < 0.5 |
| **Autonomous task completion rate** | Share of started tasks that reach a successful outcome with no human action beyond policy-required approvals | ↑ | > 80% |

## Supporting metrics

| Metric | Why it matters |
| --- | --- |
| Questions asked per company per week | Too many questions means we are not remembering or inferring enough |
| Repeat questions | Should be zero; each one is a memory bug |
| Approval acceptance rate | Low means we propose the wrong things; very high for a category means it could be auto-approved |
| Time to approval | Shows whether approval requests are clear and easy to act on |
| Proposed → executed conversion | Quality of opportunity identification |
| Realized vs. expected impact | Calibration of the prioritizer |
| Self-recovered failures / all failures | How well the system fixes itself |
| Cost per completed task (inference + tools) | Unit economics; budget compliance |
| Rollbacks and incidents | Safety guardrail: autonomy must not trade away trust |
| Weekly active owners / retained companies | Whether the value lasts |

## Instrumentation rules

- Every task, approval, question and intervention emits a structured event to the audit log
  ([architecture.md](architecture.md#8-audit--observability)); metrics are computed from
  those events, not from separate tracking code.
- An "intervention" is any human action the task needed in order to proceed. Optional
  feedback does not count.
- Track metrics per company, per task type (playbook) and per autonomy level.
