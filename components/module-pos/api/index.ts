import { Api } from './api';
import { noteWrite } from '@/lib/revisit-cache';

const basePosUrl = process.env.NEXT_PUBLIC_API_URL || '';

// NOTE: withCredentials is intentionally false. api-pos authenticates via Bearer
// tokens (not the NextAuth session cookie), so sending credentials only forces the
// large multi-chunk NextAuth session cookie onto every api-pos request. For cashier
// accounts with a big token that pushes the request headers past the proxy/Kestrel
// limit and causes HTTP 431 (Request Header Fields Too Large). Omitting the cookie
// keeps api-pos requests small and avoids the 431.
export const apiClient = new Api({
  baseURL: basePosUrl,
  withCredentials: false,
});

// api-pos#94: every settled write invalidates the kept page data it can change (lib/revisit-cache.ts WRITE_EFFECTS),
// in this tab and in other tabs, so a revisit never shows data from before the write as current.
apiClient.instance.interceptors.response.use(
  (response) => {
    noteWrite(response.config?.method, response.config?.url, response.status);
    return response;
  },
  (error) => {
    noteWrite(error?.config?.method, error?.config?.url, error?.response?.status);
    return Promise.reject(error);
  },
);
