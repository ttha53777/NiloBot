// @nilobot/runtime: background work that survives crashes and deploys. DBOS does the
// checkpointing and stays hidden behind this interface (ADR-0003, ADR-0005).
import { randomUUID } from "node:crypto";
import { DBOS } from "@dbos-inc/dbos-sdk";
import type { CompanyId } from "@nilobot/core";

export interface StepOptions {
  /** Including the first attempt. Default 5, with growing delays. */
  maxAttempts?: number;
}

export interface StepContext {
  idempotencyKey: string;
  /** Aborts when the run is cancelled. Pass it to slow calls, which otherwise finish first. */
  signal: AbortSignal;
}

export interface WorkflowContext {
  readonly companyId: CompanyId;
  readonly workflowId: string;
  /**
   * Runs `fn` and saves its result. A saved step never runs again, but a crash before the
   * save, or a retry, runs it again. So side effects must be idempotent: pass
   * `idempotencyKey` to the outside service, or check whether the work already happened.
   *
   * Steps may run at the same time if they are all started in a fixed order before waiting for
   * any of them: `Promise.allSettled([ctx.step(...), ctx.step(...)])`.
   */
  step<T>(name: string, fn: (step: StepContext) => Promise<T>, options?: StepOptions): Promise<T>;
  sleep(ms: number): Promise<void>;
  /** Waits for `Runtime.signal`. Returns null if nothing arrives in time. */
  waitForSignal<T>(name: string, options: { timeoutMs: number }): Promise<T | null>;
}

export interface Workflow<Input, Output> {
  readonly name: string;
  run(ctx: WorkflowContext, input: Input): Promise<Output>;
}

/**
 * Code outside `ctx.step` runs again on recovery and must take the same path, so put all I/O,
 * clock reads and randomness in steps. Changing the order of steps breaks runs in progress:
 * register the new version under a new name, and keep the old one until its runs finish.
 */
export function defineWorkflow<Input, Output>(
  name: string,
  run: (ctx: WorkflowContext, input: Input) => Promise<Output>,
): Workflow<Input, Output> {
  if (!/^[a-z][a-z0-9.-]*$/.test(name)) throw new Error(`Invalid workflow name: ${name}`);
  return { name, run };
}

export interface RuntimeOptions {
  databaseUrl: string;
  workflows: Workflow<unknown, unknown>[];
  /** How often to look for changed schedules. */
  schedulePollMs?: number;
}

/** Which run, and which company it must belong to. */
export interface RunRef {
  companyId: CompanyId;
  workflowId: string;
}

export interface Runtime {
  /** Starts a run. Starting the same workflow, company and key again returns the first run. */
  start<Input>(
    workflow: Workflow<Input, unknown>,
    request: { companyId: CompanyId; key: string; input: Input },
  ): Promise<RunRef>;
  /** Waits for a run to finish. Throws the run's error if it failed. */
  result<Output>(run: RunRef): Promise<Output>;
  /** Delivers a value to `ctx.waitForSignal`. Repeating the same key has no effect. */
  signal(run: RunRef, name: string, value: unknown, options?: { key?: string }): Promise<void>;
  cancel(run: RunRef): Promise<void>;
  /** Runs a workflow on a cron schedule, in UTC. The same company and name replaces it. */
  schedule<Input>(
    workflow: Workflow<Input, unknown>,
    request: { companyId: CompanyId; name: string; cron: string; input: Input },
  ): Promise<void>;
  unschedule(request: { companyId: CompanyId; name: string }): Promise<void>;
  /** Stops this process. Unfinished runs continue at the next start. */
  stop(): Promise<void>;
}

interface Job {
  companyId: CompanyId;
  input: unknown;
}

// On start, DBOS resumes runs that have the same version and executor as this process. By
// default the version is a hash of the registered workflows, so a deploy that adds one would
// strand every run in progress.
const RUN_VERSION = "1";
const EXECUTOR_ID = "worker";

/** Starts background work in this process. Only one may run at a time (ADR-0005). */
export async function startRuntime({
  databaseUrl,
  workflows,
  schedulePollMs = 30_000,
}: RuntimeOptions): Promise<Runtime> {
  DBOS.setConfig({
    name: "nilobot",
    systemDatabaseUrl: databaseUrl,
    systemDatabaseSchemaName: "dbos",
    applicationVersion: RUN_VERSION,
    executorID: EXECUTOR_ID,
    schedulerPollingIntervalMs: schedulePollMs,
    logLevel: "warn",
  });

  const registered = new Map<string, ReturnType<typeof register>>();
  for (const workflow of workflows) {
    if (registered.has(workflow.name)) throw new Error(`Duplicate workflow: ${workflow.name}`);
    registered.set(workflow.name, register(workflow));
  }
  const find = (name: string) => {
    const found = registered.get(name);
    if (!found) throw new Error(`Workflow is not registered: ${name}`);
    return found;
  };

  await DBOS.launch();

  return {
    async start(workflow, { companyId, key, input }) {
      const workflowId = runId(companyId, workflow.name, key);
      await DBOS.startWorkflow(find(workflow.name).run, { workflowID: workflowId })({
        companyId,
        input,
      });
      return { companyId, workflowId };
    },
    async result<Output>(run: RunRef) {
      assertOwned(run);
      return (await DBOS.retrieveWorkflow(run.workflowId).getResult()) as Output;
    },
    async signal(run, name, value, { key = randomUUID() } = {}) {
      assertOwned(run);
      await DBOS.send(run.workflowId, value, name, `${run.workflowId}:${name}:${key}`);
    },
    async cancel(run) {
      assertOwned(run);
      await DBOS.cancelWorkflow(run.workflowId);
    },
    async schedule(workflow, { companyId, name, cron, input }) {
      await DBOS.applySchedules([
        {
          scheduleName: `${companyId}:${name}`,
          workflowFn: find(workflow.name).runScheduled,
          schedule: cron,
          cronTimezone: "UTC",
          context: { companyId, input } satisfies Job,
        },
      ]);
    },
    async unschedule({ companyId, name }) {
      await DBOS.deleteSchedule(`${companyId}:${name}`);
    },
    async stop() {
      await DBOS.shutdown({ deregister: true });
    },
  };
}

function register(workflow: Workflow<unknown, unknown>) {
  const run = DBOS.registerWorkflow(
    ({ companyId, input }: Job) => workflow.run(createContext(companyId), input),
    { name: workflow.name },
  );
  // Starts a normal run, so scheduled runs get the same company-scoped IDs as any other.
  const runScheduled = DBOS.registerWorkflow(
    async (scheduledAt: Date, context: unknown) => {
      const job = context as Job;
      const key = `scheduled:${DBOS.workflowID}:${scheduledAt.toISOString()}`;
      await DBOS.startWorkflow(run, { workflowID: runId(job.companyId, workflow.name, key) })(job);
    },
    { name: `${workflow.name}:scheduled` },
  );
  return { run, runScheduled };
}

function createContext(companyId: CompanyId): WorkflowContext {
  const workflowId = DBOS.workflowID;
  if (!workflowId) throw new Error("Not inside a workflow");
  return {
    companyId,
    workflowId,
    step: (name, fn, { maxAttempts = 5 } = {}) =>
      DBOS.runStep(
        () => {
          const signal = DBOS.stepStatus?.cancelSignal ?? new AbortController().signal;
          return fn({ idempotencyKey: `${workflowId}:${DBOS.stepID}`, signal });
        },
        { name, retriesAllowed: maxAttempts > 1, maxAttempts, maxIntervalSeconds: 60 },
      ),
    sleep: (ms) => DBOS.sleep(ms),
    waitForSignal: (name, { timeoutMs }) => DBOS.recv(name, { timeoutSeconds: timeoutMs / 1000 }),
  };
}

const runId = (companyId: CompanyId, workflow: string, key: string) =>
  `${companyId}:${workflow}:${key}`;

function assertOwned({ companyId, workflowId }: RunRef): void {
  // Same answer as for a run that does not exist, so IDs reveal nothing about other companies.
  if (!workflowId.startsWith(`${companyId}:`)) throw new Error("Run not found");
}
