export interface StoredTokens {
  idToken: string;
  accessToken: string;
  refreshToken?: string;
  accountId?: string;
}

export interface QuotaSummary {
  hourlyPercentage?: number;
  hourlyResetTime?: number;
  weeklyPercentage?: number;
  weeklyResetTime?: number;
  rawUpdatedAt: number;
}

export interface StoredAccount {
  id: string;
  email: string;
  accountId?: string;
  userId?: string;
  organizationId?: string;
  planType?: string;
  label?: string;
  tags?: string[];
  isActive: boolean;
  quota?: QuotaSummary;
  quotaError?: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
}

export interface AccountsIndex {
  version: 1;
  currentAccountId?: string;
  accounts: StoredAccount[];
}

export interface AuthClaims {
  email?: string;
  userId?: string;
  accountId?: string;
  organizationId?: string;
  planType?: string;
}

export interface CodexAuthFile {
  OPENAI_API_KEY: string | null;
  tokens: {
    id_token: string;
    access_token: string;
    refresh_token?: string;
    account_id?: string;
  };
  last_refresh?: string;
}

export interface AutoSwitchResult {
  switched: boolean;
  fromAccountId?: string;
  toAccountId?: string;
  reason: string;
}
