'use client';

import type { LoginRequestDto, RegisterRequestDto, UserProfile } from '@eventx/shared-types';
import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { refreshAccessTokenSingleFlight, setAccessToken } from '@/lib/api-client';
import {
  fetchCurrentUser,
  loginUser,
  logoutUser,
  registerUser,
  restoreSession,
} from '@/lib/auth-api';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

interface AuthContextValue {
  user: UserProfile | null;
  status: AuthStatus;
  isAuthenticated: boolean;
  login: (input: LoginRequestDto) => Promise<UserProfile>;
  register: (input: RegisterRequestDto) => Promise<UserProfile>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<UserProfile | null>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');

  useEffect(() => {
    let active = true;

    async function initSession() {
      try {
        const restored = await restoreSession();
        if (!active) return;
        if (restored) {
          setUser(restored);
          setStatus('authenticated');
        } else {
          setUser(null);
          setStatus('unauthenticated');
        }
      } catch {
        if (!active) return;
        setAccessToken(null);
        setUser(null);
        setStatus('unauthenticated');
      }
    }

    void initSession();
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (input: LoginRequestDto): Promise<UserProfile> => {
    const session = await loginUser(input);
    setUser(session.user);
    setStatus('authenticated');
    return session.user;
  }, []);

  const register = useCallback(async (input: RegisterRequestDto): Promise<UserProfile> => {
    const session = await registerUser(input);
    setUser(session.user);
    setStatus('authenticated');
    return session.user;
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    await logoutUser();
    setUser(null);
    setStatus('unauthenticated');
    queryClient.clear();
  }, [queryClient]);

  const refreshProfile = useCallback(async (): Promise<UserProfile | null> => {
    try {
      const profile = await fetchCurrentUser();
      if (user && profile.role !== user.role) {
        await refreshAccessTokenSingleFlight();
      }
      setUser(profile);
      setStatus('authenticated');
      return profile;
    } catch {
      setAccessToken(null);
      setUser(null);
      setStatus('unauthenticated');
      return null;
    }
  }, [user]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      status,
      isAuthenticated: status === 'authenticated' && user !== null,
      login,
      register,
      logout,
      refreshProfile,
    }),
    [user, status, login, register, logout, refreshProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
