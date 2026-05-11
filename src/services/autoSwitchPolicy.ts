import { StoredAccount } from "../types";
import { quotaIsLow, quotaIsSafe } from "./quota";

export function shouldSwitchActive(active: StoredAccount | undefined, threshold: number): boolean {
  return Boolean(active && quotaIsLow(active.quota, threshold));
}

export function pickNextSafeAccount(accounts: StoredAccount[], activeId: string, threshold: number): StoredAccount | undefined {
  return rotateAfter(accounts, activeId).find((account) => quotaIsSafe(account.quota, threshold));
}

export function rotateAfter(accounts: StoredAccount[], activeId: string): StoredAccount[] {
  const activeIndex = accounts.findIndex((account) => account.id === activeId);
  if (activeIndex < 0) {
    return accounts.filter((account) => account.id !== activeId);
  }
  const after = accounts.slice(activeIndex + 1).filter((account) => account.id !== activeId);
  const before = accounts.slice(0, activeIndex).filter((account) => account.id !== activeId);
  return [...after, ...before];
}
