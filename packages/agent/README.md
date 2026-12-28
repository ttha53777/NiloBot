# @nilobot/agent

Loop stages (observe, identify, prioritize, plan, execute, evaluate, improve) and the playbook engine.

Status: the agent loop with its first tools, and the rule-based website check. The path of one
request: `postMessage` → `startDispatcher` → `createAgentRun` → tools and `createInference`. Read
[ADR-0007](../../docs/adr/0007-agent-loop-and-model-gateway.md) before changing it. See [docs/architecture.md](../../docs/architecture.md), §3 Intelligence loop.
