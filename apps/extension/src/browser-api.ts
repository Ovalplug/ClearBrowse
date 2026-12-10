import type { BrowserLocalStorageArea } from './state.js';
import type { DeclarativeNetRequestApi } from './types.js';

export interface RuntimeMessageEvent {
  addListener(
    listener: (
      message: unknown,
      sender: unknown,
      sendResponse: (response: unknown) => void,
    ) => boolean | void,
  ): void;
}

export interface WebExtensionNamespace {
  readonly declarativeNetRequest: DeclarativeNetRequestApi;
  readonly storage: { readonly local: BrowserLocalStorageArea };
  readonly tabs: {
    query(query: {
      readonly active?: boolean;
      readonly currentWindow?: boolean;
    }): Promise<readonly { readonly id?: number; readonly url?: string }[]>;
    remove(tabId: number): Promise<void>;
    sendMessage(tabId: number, message: unknown): Promise<unknown>;
    readonly onUpdated: {
      addListener(
        listener: (
          tabId: number,
          changeInfo: { readonly url?: string },
          tab: { readonly id?: number; readonly url?: string },
        ) => void,
      ): void;
    };
  };
  readonly runtime: {
    readonly onMessage: RuntimeMessageEvent;
    sendMessage(message: unknown): Promise<unknown>;
  };
}

export type WebExtensionFlavor = 'firefox' | 'chromium';

export interface WebExtensionApi {
  readonly flavor: WebExtensionFlavor;
  readonly namespace: WebExtensionNamespace;
}

export function getWebExtensionApi(): WebExtensionApi {
  const globals = globalThis as typeof globalThis & {
    readonly browser?: WebExtensionNamespace;
    readonly chrome?: WebExtensionNamespace;
  };
  if (globals.browser) return { flavor: 'firefox', namespace: globals.browser };
  if (globals.chrome) return { flavor: 'chromium', namespace: globals.chrome };
  throw new Error('No supported WebExtensions API namespace is available');
}
