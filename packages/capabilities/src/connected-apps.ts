// One way to read any connected app, however it is connected.
import type { CompanyId } from "@nilobot/core";
import { googleApps, isGoogleApp, type GoogleAppName } from "./composio/apps.js";
import { NotConnectedError, type LinkedApps } from "./composio/linked-apps.js";
import { isVendorApp, vendorApps, type VendorAppName } from "./vendor/apps.js";
import type { VendorApps } from "./vendor/vendor-apps.js";

export type ConnectableApp = GoogleAppName | VendorAppName;

export const appLabel = (app: ConnectableApp): string =>
  isGoogleApp(app) ? googleApps[app].label : vendorApps[app].label;

export interface ConnectedApps {
  connected(companyId: CompanyId): Promise<ConnectableApp[]>;
  /** `action` must be one that the app's list allows. */
  execute(
    companyId: CompanyId,
    app: ConnectableApp,
    action: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown>;
}

/** `google` is null when Composio is not set up. */
export function combineApps(google: LinkedApps | null, vendors: VendorApps): ConnectedApps {
  return {
    async connected(companyId) {
      const [fromGoogle, fromVendors] = await Promise.all([
        google ? google.connected(companyId) : Promise.resolve([]),
        vendors.connected(companyId),
      ]);
      return [...fromGoogle, ...fromVendors];
    },
    async execute(companyId, app, ...call) {
      if (isVendorApp(app)) return vendors.execute(companyId, app, ...call);
      if (!google) throw new NotConnectedError(`${appLabel(app)} is not connected.`);
      return google.execute(companyId, app, ...call);
    },
  };
}
