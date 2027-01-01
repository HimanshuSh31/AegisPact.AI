"use client";

import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  authApi,
  DemoStore,
  SESSION_HINT_KEY,
  TokenStore,
  isTokenExpired,
  tryRefreshAccessToken,
  type User,
} from "./api";

export interface AuthState {
  user: User | null;
  token: string | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isDemo: boolean;
}

export interface UseAuth extends AuthState {
  login: (email: string, password: string) => Promise<void>;
  register: (data: {
    email: string;
    password: string;
    full_name: string;
    organization_name: string;
  }) => Promise<void>;
  enterDemo: () => void;
  logout: () => void;
  refreshUser: () => Promise<void>;
  error: string | null;
  clearError: () => void;
}

const AuthContext = createContext<UseAuth | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>({
    user: null,
    token: null,
    isLoading: true,
    isAuthenticated: false,
    isDemo: false,
  });
  const [error, setError] = useState<string | null>(null);
  const hydrateRunIdRef = useRef(0);

  const hydrateFromStorage = useCallback(async () => {
    const runId = ++hydrateRunIdRef.current;

    if (DemoStore.isEnabled()) {
      setState({
        user: DemoStore.getMe(),
        token: "demo-mode",
        isLoading: false,
        isAuthenticated: true,
        isDemo: true,
      });
      return;
    }

    let token = TokenStore.get();
    if (!token) {
      if (!TokenStore.hasSessionHint()) {
        setState({ user: null, token: null, isLoading: false, isAuthenticated: false, isDemo: false });
        return;
      }
      token = await tryRefreshAccessToken();
      if (hydrateRunIdRef.current !== runId || DemoStore.isEnabled()) {
        return;
      }
      if (!token) {
        setState({ user: null, token: null, isLoading: false, isAuthenticated: false, isDemo: false });
        return;
      }
    } else if (isTokenExpired(token)) {
      token = await tryRefreshAccessToken();
      if (hydrateRunIdRef.current !== runId || DemoStore.isEnabled()) {
        return;
      }
      if (!token) {
        setState({ user: null, token: null, isLoading: false, isAuthenticated: false, isDemo: false });
        return;
      }
    }

    setState({
      user: null,
      token,
      isLoading: false,
      isAuthenticated: true,
      isDemo: false,
    });

    try {
      const profile = await authApi.me(token);
      if (hydrateRunIdRef.current !== runId || DemoStore.isEnabled()) {
        return;
      }
      setState((prev) =>
        prev.token === token && TokenStore.get() === token && !prev.isDemo
          ? { ...prev, user: profile }
          : prev
      );
    } catch {
      // Keep authenticated state unless API rejected via TokenStore.clear()
    }
  }, []);

  useEffect(() => {
    hydrateFromStorage();

    const unsubClear = TokenStore.onCleared(() => {
      if (!DemoStore.isEnabled()) {
        hydrateRunIdRef.current += 1;
        setState({ user: null, token: null, isLoading: false, isAuthenticated: false, isDemo: false });
      }
    });

    const unsubChange = TokenStore.onChanged((nextToken) => {
      if (!DemoStore.isEnabled() && nextToken) {
        setState((prev) => ({
          ...prev,
          token: nextToken,
          isAuthenticated: true,
          isLoading: false,
          isDemo: false,
        }));
      }
    });

    const handleStorage = (e: StorageEvent) => {
      if (e.key === SESSION_HINT_KEY || e.key === "aegispact_demo_mode" || e.key === null) {
        hydrateFromStorage();
      }
    };
    window.addEventListener("storage", handleStorage);

    return () => {
      hydrateRunIdRef.current += 1;
      unsubClear();
      unsubChange();
      window.removeEventListener("storage", handleStorage);
    };
  }, [hydrateFromStorage]);

  const enterDemo = useCallback(() => {
    hydrateRunIdRef.current += 1;
    setError(null);
    DemoStore.enable();
    TokenStore.clear();
    setState({
      user: DemoStore.getMe(),
      token: "demo-mode",
      isLoading: false,
      isAuthenticated: true,
      isDemo: true,
    });
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    hydrateRunIdRef.current += 1;
    setError(null);
    DemoStore.disable();
    try {
      const tokenRes = await authApi.login(email, password);
      let profile: User | null = null;
      let lastProfileErr: unknown = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          profile = await authApi.me(tokenRes.access_token);
          break;
        } catch (err) {
          lastProfileErr = err;
        }
      }
      if (!profile) {
        TokenStore.clear();
        throw lastProfileErr || new Error("Signed in, but failed to load user profile. Please try again.");
      }
      TokenStore.set(tokenRes.access_token);
      setState({
        user: profile,
        token: tokenRes.access_token,
        isLoading: false,
        isAuthenticated: true,
        isDemo: false,
      });
    } catch (err: any) {
      setError(err?.message || "Login failed. Check your credentials.");
      throw err;
    }
  }, []);

  const register = useCallback(
    async (data: {
      email: string;
      password: string;
      full_name: string;
      organization_name: string;
    }) => {
      setError(null);
      DemoStore.disable();
      try {
        await authApi.register(data);
        await login(data.email, data.password);
      } catch (err: any) {
        setError(err?.message || "Registration failed. Please try again.");
        throw err;
      }
    },
    [login]
  );

  const logout = useCallback(() => {
    hydrateRunIdRef.current += 1;
    if (DemoStore.isEnabled()) {
      DemoStore.disable();
    } else {
      authApi.logout().catch(() => {});
    }
    TokenStore.clear();
    setState({ user: null, token: null, isLoading: false, isAuthenticated: false, isDemo: false });
  }, []);

  const refreshUser = useCallback(async () => {
    if (DemoStore.isEnabled()) {
      setState((prev) => ({ ...prev, user: DemoStore.getMe() }));
      return;
    }
    if (!TokenStore.get()) return;
    try {
      const profile = await authApi.me();
      setState((prev) => ({ ...prev, user: profile }));
    } catch {
      // handled by apiFetch
    }
  }, []);

  const clearError = useCallback(() => setError(null), []);

  const value = useMemo<UseAuth>(
    () => ({
      ...state,
      login,
      register,
      enterDemo,
      logout,
      refreshUser,
      error,
      clearError,
    }),
    [state, login, register, enterDemo, logout, refreshUser, error, clearError]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): UseAuth {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside <AuthProvider>");
  }
  return ctx;
}
