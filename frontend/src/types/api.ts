export type ApiSuccess<T> = { success: true; data: T };
export type ApiFailure = { success: false; error: { code: string; message: string } };

export type Account = {
  id: string;
  username: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  role: 'ADMIN' | 'USER';
  lastLoginAt: string | null;
  createdAt: string;
};

export type TokenResponse = {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: Account;
};

export type SessionInfo = {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: string;
  createdAt: string;
  current: boolean;
};

export type ResultOk = { ok: boolean };
