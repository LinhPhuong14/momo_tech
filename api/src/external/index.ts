import type { Config } from '../config';
import { FxService, type FxProvider } from './fx';
import { parseDomains, WebSearchService, type WebSearch } from './webSearch';

/** Nguồn dữ liệu bên ngoài cho agent. Thiếu cấu hình → tool tương ứng không được đưa cho model. */
export interface ExternalSources {
  fx?: FxProvider;
  search?: WebSearch;
}

export function buildExternal(cfg: Pick<Config, 'FX_ENABLED' | 'WEB_SEARCH_PROVIDER' | 'WEB_SEARCH_API_KEY' | 'WEB_SEARCH_DOMAINS'>): ExternalSources {
  return {
    ...(cfg.FX_ENABLED ? { fx: new FxService() } : {}),
    ...(cfg.WEB_SEARCH_PROVIDER !== 'none' && cfg.WEB_SEARCH_API_KEY
      ? { search: new WebSearchService({ provider: cfg.WEB_SEARCH_PROVIDER, apiKey: cfg.WEB_SEARCH_API_KEY, domains: parseDomains(cfg.WEB_SEARCH_DOMAINS) }) }
      : {}),
  };
}
