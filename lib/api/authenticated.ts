import { apiFetch, type ApiRequestOptions, ApiError } from "./client";
import { clearSession, getAccessToken, getSessionGeneration, readVerifiedIdentity, reconcileSession, refreshSession } from "@/lib/auth/session";

export async function authenticatedFetch<T>(
  path: string,
  { replayAfterRefresh = true, ...options }: ApiRequestOptions & { replayAfterRefresh?: boolean } = {},
) {
  const accessToken = options.accessToken ?? getAccessToken();
  const generation = getSessionGeneration();
  const isCurrent = () => generation === getSessionGeneration();
  const request = async (token: string | undefined) => {
    try {
      const result = await apiFetch<T>(path, { ...options, accessToken: token });
      if (!isCurrent()) throw new DOMException("The session changed.", "AbortError");
      return result;
    } catch (error) {
      if (isCurrent() && error instanceof ApiError && error.status === 403) {
        void reconcileSession();
      }
      throw error;
    }
  };

  try {
    return await request(accessToken);
  } catch (error) {
    if (!isCurrent() || !(error instanceof ApiError) || error.status !== 401) throw error;

    const currentToken = getAccessToken();
    const rotated = currentToken && currentToken !== accessToken
      ? (readVerifiedIdentity().currentUser ?? await reconcileSession()) && getAccessToken()
      : (await refreshSession())?.accessToken;
    if (!rotated || !isCurrent() || !replayAfterRefresh) throw error;

    try {
      return await request(rotated);
    } catch (retryError) {
      if (isCurrent() && getAccessToken() === rotated &&
          retryError instanceof ApiError && retryError.status === 401) clearSession();
      throw retryError;
    }
  }
}
