import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { type CustomProviderConfig, withCustomProviders } from "./pi-custom-provider.js";
import { DEVICE_CODE_PROVIDERS, DEVICE_CODE_SIGN_IN, isDeviceCodeProvider } from "./pi-oauth.js";

export type PiCatalogAuth = "api-key" | "oauth" | "both";
export type PiCatalogSignIn = typeof DEVICE_CODE_SIGN_IN;

export type PiCatalogEntry = {
  provider: string;
  providerName: string;
  id: string;
  label: string;
  billing: string;
  auth: PiCatalogAuth;
  oauthLabel?: string;
  subscription: boolean;
  signIn?: PiCatalogSignIn;
};

export function listPiCatalog(providers?: CustomProviderConfig[] | null): PiCatalogEntry[] {
  const key = providers ? JSON.stringify(providers) : "env";
  if (cachedCatalog && cachedCatalogKey === key) return cachedCatalog;
  cachedCatalog = buildPiCatalog(providers);
  cachedCatalogKey = key;
  return cachedCatalog;
}

let cachedCatalog: PiCatalogEntry[] | undefined;
let cachedCatalogKey: string | undefined;

function buildPiCatalog(providers?: CustomProviderConfig[] | null): PiCatalogEntry[] {
  const models = withCustomProviders(builtinModels(), providers);
  const entries: PiCatalogEntry[] = [];
  for (const provider of models.getProviders()) {
    const apiKey = Boolean(provider.auth.apiKey);
    const oauth = Boolean(provider.auth.oauth);
    const auth: PiCatalogAuth = apiKey && oauth ? "both" : oauth ? "oauth" : "api-key";
    const device = DEVICE_CODE_PROVIDERS[provider.id];
    const oauthLabel =
      device?.loginLabel ?? provider.auth.oauth?.loginLabel ?? provider.auth.oauth?.name;
    const subscription = Boolean(provider.auth.oauth?.isSubscription);
    const signIn = isDeviceCodeProvider(provider.id) ? DEVICE_CODE_SIGN_IN : undefined;
    const billing = catalogBilling(provider.id, provider.name, {
      apiKey,
      oauth,
    });
    for (const model of provider.getModels()) {
      entries.push({
        provider: provider.id,
        providerName: provider.name,
        id: model.id,
        label: model.name || model.id,
        billing,
        auth,
        oauthLabel,
        subscription,
        signIn,
      });
    }
  }
  return entries;
}

function catalogBilling(
  providerId: string,
  name: string,
  opts: { apiKey: boolean; oauth: boolean },
) {
  const device = DEVICE_CODE_PROVIDERS[providerId];
  if (device) return device.billing;
  if (opts.oauth && !opts.apiKey) {
    return `${name} 的订阅登录暂未接入 Rakazo 界面。若部署已有凭据可跳过。`;
  }
  if (opts.apiKey) {
    return `使用你的 ${name} API key，费用由你的账号承担。`;
  }
  return `使用你的 ${name} 密钥，费用由你的账号承担。`;
}

export const scriptedCatalogEntry: PiCatalogEntry = {
  provider: "scripted",
  providerName: "Scripted",
  id: "scripted",
  label: "Scripted runtime (local verification)",
  billing: "No model charges. Deterministic fixture for tests.",
  auth: "api-key",
  subscription: false,
};
