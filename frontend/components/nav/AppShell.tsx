"use client";

// AppShell owns the session: one /api/auth/me probe shared through context.

import { createContext, useContext } from "react";

import { Header } from "@/components/nav/Header";
import { useAuth, type AuthState } from "@/lib/useAuth";

const AuthContext = createContext<AuthState>({
  me: null,
  loading: true,
  refresh: () => {},
});

// useAuthContext reads the shared session state anywhere under AppShell.
export function useAuthContext(): AuthState {
  return useContext(AuthContext);
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const auth = useAuth();

  return (
    <AuthContext.Provider value={auth}>
      <div className="flex h-full flex-col">
        <Header me={auth.me} />
        <div className="min-h-0 flex-1">{children}</div>
      </div>
    </AuthContext.Provider>
  );
}
