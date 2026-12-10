import React, { createContext, useContext, useState, useEffect } from 'react';
import { UserProfile } from '../types/financial';
import { getSupabase } from '../services/supabaseClient';
import { financialService } from '../services/financialService';
import { deveRemoverToken, deveIgnorarTokenSalvo } from '../utils/authSession';

interface User {
  id: string;
  email: string;
  full_name: string;
}

interface AuthContextType {
  user: User | null;
  profile: UserProfile | null;
  token: string | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (fullName: string, email: string, password: string) => Promise<boolean>;
  resendSignupConfirmation: (email: string) => Promise<void>;
  recoverPassword: (email: string, newPassword: string) => Promise<void>;
  logout: () => void;
  loginAsDemo: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [token, setToken] = useState<string | null>(() => {
    return typeof window !== 'undefined' ? localStorage.getItem('fin_token') : null;
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const establishSupabaseSession = async (accessToken: string) => {
    const res = await fetch('/api/auth/supabase/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: accessToken }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Não foi possível iniciar a sessão no aplicativo.');
    }

    localStorage.setItem('fin_token', data.token);
    setToken(data.token);
    setUser(data.user);
    setProfile(data.profile);
    financialService.syncToSupabase();
  };

  // Restore an existing app session without silently signing in a demo user.
  useEffect(() => {
    async function initAuth() {
      const savedToken = typeof window !== 'undefined' ? localStorage.getItem('fin_token') : null;

      // Descarta só quando não há token. Um token presente veio de um login
      // autenticado e é confirmado por /api/auth/me abaixo. O guard antigo
      // rejeitava o id da conta semente — que na produção É a conta do dono,
      // porque o vínculo do Supabase devolve o usuário do e-mail dele — e por
      // isso todo reload derrubava a sessão dele na tela de login.
      if (deveIgnorarTokenSalvo({ token: savedToken })) {
        setToken(null);
        setIsLoading(false);
        return;
      }

      // Devolve o status HTTP ou null (falha de rede), e restaura a sessão
      // quando o servidor confirmar.
      const consultarSessao = async (): Promise<number | null> => {
        try {
          const res = await fetch('/api/auth/me', {
            headers: { Authorization: `Bearer ${savedToken}` },
          });
          if (res.ok) {
            const data = await res.json();
            setUser(data.user);
            setProfile(data.profile);
            setToken(savedToken);
            return 200;
          }
          return res.status;
        } catch {
          return null;
        }
      };

      let status = await consultarSessao();

      // Transitório (rede, 5xx, instância sem banco): uma nova tentativa antes
      // de desistir. Só um 401 definitivo apaga a sessão salva.
      if (status !== 200 && !deveRemoverToken(status)) {
        status = await consultarSessao();
      }

      if (deveRemoverToken(status)) {
        localStorage.removeItem('fin_token');
        setToken(null);
      } else if (status !== 200) {
        // Banco indisponível: o token continua salvo e a próxima carga da
        // página recupera a sessão sozinha.
        setToken(null);
      }

      setIsLoading(false);
    }

    initAuth();
  }, []);

  const login = async (email: string, password: string) => {
    setIsLoading(true);
    try {
      const supabase = getSupabase();
      let supabaseError: string | null = null;

      if (supabase) {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) {
          const message = error.message.toLowerCase().includes('email not confirmed')
            ? 'E-mail ainda não confirmado. Reenvie o link de confirmação para liberar o acesso.'
            : error.message;
          throw new Error(message);
        }
        if (!data.session?.access_token) {
          throw new Error('O Supabase não retornou uma sessão válida. Confirme seu e-mail e tente novamente.');
        }
        await establishSupabaseSession(data.session.access_token);
        return;
      }

      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Falha ao autenticar.');
      }

      localStorage.setItem('fin_token', data.token);
      setToken(data.token);
      setUser(data.user);
      setProfile(data.profile);
    } finally {
      setIsLoading(false);
    }
  };

  const register = async (fullName: string, email: string, password: string): Promise<boolean> => {
    setIsLoading(true);
    try {
      const supabase = getSupabase();
      if (supabase) {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { full_name: fullName.trim() } },
        });
        if (error) throw new Error(error.message);
        if (!data.session?.access_token) return false;
        await establishSupabaseSession(data.session.access_token);
        return true;
      }

      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: fullName.trim(),
          email: email.trim(),
          password,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Falha ao realizar cadastro.');
      }

      localStorage.setItem('fin_token', data.token);
      setToken(data.token);
      setUser(data.user);
      setProfile(data.profile);
      return true;
    } finally {
      setIsLoading(false);
    }
  };

  const resendSignupConfirmation = async (email: string) => {
    const supabase = getSupabase();
    if (!supabase) {
      throw new Error('O Supabase não está configurado neste navegador.');
    }

    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: email.trim(),
    });
    if (error) throw new Error(error.message);
  };

  const recoverPassword = async (email: string, newPassword: string) => {
    const res = await fetch('/api/auth/recover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.trim(),
        new_password: newPassword,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Falha ao redefinir senha.');
    }
  };

  const loginAsDemo = async () => {
    const demoEmail = 'admin@gestorfinanceiro.com';
    const demoPassword = 'password123';
    const demoName = 'Henrique Rodrigues';

    try {
      await login(demoEmail, demoPassword);
    } catch {
      await register(demoName, demoEmail, demoPassword);
    }
  };

  const logout = () => {
    void getSupabase()?.auth.signOut();
    localStorage.removeItem('fin_token');
    setToken(null);
    setUser(null);
    setProfile(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        token,
        isLoading,
        login,
        register,
        resendSignupConfirmation,
        recoverPassword,
        logout,
        loginAsDemo,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
