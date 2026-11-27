const preferenceKey = (userId: string) => `thought-diary.organization-preference:${userId}`;

export function readOrganizationPreference(userId: string): string | null {
  try {
    return window.sessionStorage.getItem(preferenceKey(userId));
  } catch {
    return null;
  }
}

export function writeOrganizationPreference(userId: string, organizationId: string | null) {
  try {
    const key = preferenceKey(userId);
    if (organizationId === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, organizationId);
  } catch {
    // A storage restriction must not prevent context selection in this tab.
  }
}
