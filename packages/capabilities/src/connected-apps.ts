// One way to read any connected app, however it is connected.
import type { CompanyId } from "@nilobot/core";
import type { ReadGate } from "@nilobot/policy";
import { googleApps, isGoogleApp, type GoogleAppName } from "./composio/apps.js";
import { NotConnectedError, type LinkedApps } from "./composio/linked-apps.js";
import { isVendorApp, vendorApps, type VendorAppName } from "./vendor/apps.js";
import type { VendorApps } from "./vendor/vendor-apps.js";

export type ConnectableApp = GoogleAppName | VendorAppName;

export const appLabel = (app: ConnectableApp): string =>
  isGoogleApp(app) ? googleApps[app].label : vendorApps[app].label;

export interface ConnectedApps {
  connected(companyId: CompanyId): Promise<ConnectableApp[]>;
  /** `action` must be one that the app's list allows. Every read passes the gate first. */
  execute(
    companyId: CompanyId,
    app: ConnectableApp,
    action: string,
    args: Record<string, unknown>,
    options?: { signal?: AbortSignal; runId?: string | undefined },
  ): Promise<unknown>;
}

/** `google` is null when Composio is not set up. */
export function combineApps(
  gate: ReadGate,
  google: LinkedApps | null,
  vendors: VendorApps,
): ConnectedApps {
  return {
    async connected(companyId) {
      const [fromGoogle, fromVendors] = await Promise.all([
        google ? google.connected(companyId) : Promise.resolve([]),
        vendors.connected(companyId),
      ]);
      return [...fromGoogle, ...fromVendors];
    },
    async execute(companyId, app, action, args, { signal, runId } = {}) {
      await gate.admit(companyId, { app, action, runId });
      if (isVendorApp(app)) return vendors.execute(companyId, app, action, args, signal);
      if (!google) throw new NotConnectedError(`${appLabel(app)} is not connected.`);
      return google.execute(companyId, app, action, args, signal);
    },
  };
}
