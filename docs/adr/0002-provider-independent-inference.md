# ADR-0002: Provider-independent inference gateway

- **Status:** Proposed
- **Date:** 2026-12-27

## Context

Customers must be able to run models on their own hardware or use cloud providers. We
have no GPUs today, so development starts on hosted models. Coupling code to one vendor's
SDK would make local-first support expensive later.

## Decision

- All model calls go through `packages/inference`. No other package imports a vendor SDK.
- Callers request a **task class** (`reasoning`, `fast`, `vision`, `embedding`, `speech`),
  not a model name. A routing table maps classes to concrete models per deployment and per
  tenant.
- Provider adapters implement one interface covering chat, tool calling, structured
  output, streaming, embeddings and usage reporting.
- First adapters: hosted providers. Local adapters (Ollama, vLLM, llama.cpp via
  OpenAI-compatible endpoints) come later behind the same interface.
- The gateway handles fallback, retries, budget metering and data-residency rules.

## Owner-facing impact

A single choice, "Our cloud" (default) or "My own hardware", followed by a guided installer
(`apps/node-agent`) that detects the hardware and recommends models. No model names
are shown unless the owner asks.

## Consequences

- Prompts and evals must be validated per task class across several models.
- Provider-specific features are used only through capability flags with graceful fallback.
