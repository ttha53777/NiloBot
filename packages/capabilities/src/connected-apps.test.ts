import type { CompanyId } from "@nilobot/core";
import { PausedError } from "@nilobot/policy";
import { expect, it, vi } from "vitest";
import { combineApps } from "./connected-apps.js";
import type { VendorApps } from "./vendor/vendor-apps.js";

const COMPANY = "00000000-0000-4000-8000-00000000000a" as CompanyId;

it("reads an app only after the gate let it through", async () => {
  const admit = vi.fn<() => Promise<void>>().mockResolvedValue();
  const execute = vi.fn().mockResolvedValue("mail");
  const apps = combineApps({ admit }, null, { execute } as unknown as VendorApps);
  const read = () => apps.execute(COMPANY, "gmail", "search", { query: "secret" }, { runId: "r" });

  expect(await read()).toBe("mail");
  // What was searched for is private, so the gate and its log never see it.
  expect(admit).toHaveBeenCalledWith(COMPANY, { app: "gmail", action: "search", runId: "r" });
  admit.mockRejectedValueOnce(new PausedError());
  await expect(read()).rejects.toThrow(PausedError);
  expect(execute).toHaveBeenCalledTimes(1);
});
