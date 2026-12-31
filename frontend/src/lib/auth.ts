"use client";

import { useState, useEffect, useCallback } from "react";
import { authApi, DemoStore, TokenStore, type User } from "./api";

interface AuthState {
  user: User | null;
  token: string | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isDemo: boolean;
}

interface UseAuth extends AuthState {
  login: (email: string, password: string) => Promise<void>;
  register: (data: {
    email: string;
    password: string;
    full_name: string;
    organization_name: string;
  }) => Promise<void>;
  enterDemo: () => void;
  logout: () => void;
  error: string | null;
  clearError: () => void;
}

export function useAuth(): UseAuth {
  const [state, setState] = useState<AuthState>({
    user: null,
    token: null,
    isLoading: true,
    isAuthenticated: false,
    isDemo: false,
  });
  const [error, setError] = useState<string | null>(null);

  // Restore session from localStorage (JWT or Demo Mode) & listen for token clears
  useEffect(() => {
    if (DemoStore.isEnabled()) {
      setState({
        user: null,
        token: "demo-mode",
        isLoading: false,
        isAuthenticated: true,
        isDemo: true,
      });
    } else {
      const token = TokenStore.get();
      if (token) {
        setState({
          user: null,
          token,
          isLoading: false,
          isAuthenticated: true,
          isDemo: false,
        });
      } else {
        setState((s) => ({ ...s, isLoading: false }));
      }
    }

    return TokenStore.onCleared(() => {
      if (!DemoStore.isEnabled()) {
        setState({ user: null, token: null, isLoading: false, isAuthenticated: false, isDemo: false });
      }
    });
  }, []);

  const enterDemo = useCallback(() => {
    setError(null);
    TokenStore.clear();
    DemoStore.enable();
    setState({
      user: null,
      token: "demo-mode",
      isLoading: false,
      isAuthenticated: true,
      isDemo: true,
    });
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    setError(null);
    DemoStore.disable();
    try {
      const tokenRes = await authApi.login(email, password);
      TokenStore.set(tokenRes.access_token);
      setState({
        user: null,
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
        // Auto-login after successful registration
        await login(data.email, data.password);
      } catch (err: any) {
        setError(err?.message || "Registration failed. Please try again.");
        throw err;
      }
    },
    [login]
  );

  const logout = useCallback(() => {
    if (DemoStore.isEnabled()) {
      DemoStore.disable();
    } else {
      authApi.logout().catch(() => {}); // Clear backend cookie
    }
    TokenStore.clear();
    setState({ user: null, token: null, isLoading: false, isAuthenticated: false, isDemo: false });
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return { ...state, login, register, enterDemo, logout, error, clearError };
}
