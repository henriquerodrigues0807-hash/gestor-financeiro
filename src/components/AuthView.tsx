import React, { useState } from 'react';
import {
  Sparkles,
  Lock,
  Mail,
  User,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Database,
  HardDrive,
  ShieldCheck,
  Eye,
  EyeOff
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { isSupabaseConfigured } from '../services/supabaseClient';
import { lerLembrarMe, salvarLembrarMe, storagesDoNavegador } from '../utils/authSession';

const PENDING_CONFIRMATION_EMAIL = 'fin_pending_confirmation_email';

export const AuthView: React.FC = () => {
  const { login, register, resendSignupConfirmation, recoverPassword, loginAsDemo } = useAuth();
  const [mode, setMode] = useState<'login' | 'register' | 'recover'>(() =>
    typeof window !== 'undefined' && sessionStorage.getItem(PENDING_CONFIRMATION_EMAIL) ? 'login' : 'register'
  );

  const [fullName, setFullName] = useState('Henrique Rodrigues');
  const [email, setEmail] = useState(() =>
    (typeof window !== 'undefined' && sessionStorage.getItem(PENDING_CONFIRMATION_EMAIL)) || 'Henriquerodrigues0807@gmail.com'
  );
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmationPending, setConfirmationPending] = useState(() =>
    typeof window !== 'undefined' && Boolean(sessionStorage.getItem(PENDING_CONFIRMATION_EMAIL))
  );
  const [isResendingConfirmation, setIsResendingConfirmation] = useState(false);
  // "Lembrar-me": marcado (padrão) a sessão fica salva no navegador; desmarcado
  // vale só para esta aba. A preferência é guardada para a próxima entrada.
  const [lembrar, setLembrar] = useState(() => {
    const s = storagesDoNavegador();
    return s ? lerLembrarMe(s.permanente) : true;
  });

  const handleResendConfirmation = async () => {
    setIsResendingConfirmation(true);
    setError(null);
    try {
      await resendSignupConfirmation(email);
      setSuccessMsg('Reenviamos o link de confirmação. Verifique sua caixa de entrada e o spam.');
    } catch (err: any) {
      setError(err.message || 'Não foi possível reenviar o link de confirmação.');
    } finally {
      setIsResendingConfirmation(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (mode === 'register') {
      if (!fullName.trim() || !email.trim() || !password) {
        setError('Preencha todos os campos obrigatórios.');
        return;
      }
      if (password.length < 6) {
        setError('A senha deve conter no mínimo 6 caracteres.');
        return;
      }
      if (password !== confirmPassword) {
        setError('As senhas não coincidem.');
        return;
      }

      setIsSubmitting(true);
      try {
        const signedIn = await register(fullName.trim(), email.trim(), password);
        if (!signedIn) {
          sessionStorage.setItem(PENDING_CONFIRMATION_EMAIL, email.trim());
          setConfirmationPending(true);
          setSuccessMsg('Conta criada no Supabase. Confirme seu e-mail pelo link enviado antes de entrar.');
          setMode('login');
          setConfirmPassword('');
        } else {
          setConfirmationPending(false);
        }
      } catch (err: any) {
        const message = err.message || 'Falha ao criar sua conta.';
        if (message.toLowerCase().includes('already registered')) {
          sessionStorage.setItem(PENDING_CONFIRMATION_EMAIL, email.trim());
          setConfirmationPending(true);
          setSuccessMsg('Esta conta já existe. Entre com sua senha; se ainda não confirmou o e-mail, reenvie o link.');
          setMode('login');
          setConfirmPassword('');
        } else {
          setError(message);
        }
      } finally {
        setIsSubmitting(false);
      }
    } else if (mode === 'login') {
      if (!email.trim() || !password) {
        setError('Informe seu e-mail e senha.');
        return;
      }

      setIsSubmitting(true);
      try {
        const s = storagesDoNavegador();
        if (s) salvarLembrarMe(s.permanente, lembrar);
        await login(email.trim(), password);
        sessionStorage.removeItem(PENDING_CONFIRMATION_EMAIL);
        setConfirmationPending(false);
      } catch (err: any) {
        const message = err.message || 'E-mail ou senha incorretos.';
        if (
          message.toLowerCase().includes('email not confirmed') ||
          message.toLowerCase().includes('e-mail ainda não confirmado')
        ) {
          sessionStorage.setItem(PENDING_CONFIRMATION_EMAIL, email.trim());
          setConfirmationPending(true);
          setError('Confirme seu e-mail pelo link enviado antes de entrar.');
        } else {
          setError(message);
        }
      } finally {
        setIsSubmitting(false);
      }
    } else if (mode === 'recover') {
      if (!email.trim() || !password) {
        setError('Informe o e-mail e a nova senha.');
        return;
      }
      if (password.length < 6) {
        setError('A nova senha deve ter pelo menos 6 caracteres.');
        return;
      }

      setIsSubmitting(true);
      try {
        await recoverPassword(email.trim(), password);
        setSuccessMsg('Senha redefinida com sucesso no banco local! Você já pode entrar.');
        setTimeout(() => setMode('login'), 2000);
      } catch (err: any) {
        setError(err.message || 'Não foi possível redefinir a senha.');
      } finally {
        setIsSubmitting(false);
      }
    }
  };

  return (
    <div className="min-h-screen bg-[#080C10] flex items-center justify-center p-4 relative overflow-hidden">
      {/* Background ambient lighting */}
      <div className="absolute top-1/4 -left-20 w-96 h-96 bg-[#a3e635]/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-1/4 -right-20 w-96 h-96 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

      <div className="w-full max-w-md bg-[#0D131C] border border-[#192434] rounded-3xl p-6 sm:p-8 shadow-2xl relative z-10 space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-[#84cc16] to-[#a3e635] flex items-center justify-center mx-auto shadow-lg shadow-[#84cc16]/20">
            <Sparkles className="w-6 h-6 text-[#090D12]" />
          </div>
          <h1 className="text-xl font-extrabold text-white tracking-tight">
            Gestor Financeiro Pessoal
          </h1>
          <p className="text-xs text-slate-400">
            {mode === 'login'
              ? 'Acesse sua conta para visualizar seu controle financeiro'
              : mode === 'register'
              ? 'Cadastre-se livremente para iniciar seu controle financeiro real'
              : 'Redefinição direta de senha'}
          </p>
        </div>

        {/* Local Persistent Database Banner */}
        <div className="p-3.5 rounded-2xl bg-[#111824] border border-[#1F2C3F] space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-[#a3e635] shadow-[0_0_8px_#a3e635]" />
              <span className="text-xs font-bold text-white flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-[#a3e635]" />
                Banco de Dados Local Permanente
              </span>
            </div>
            <span
              className={`text-[10px] uppercase tracking-wider font-bold px-2 py-0.5 rounded-full border ${
                isSupabaseConfigured()
                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                  : 'bg-[#a3e635]/15 text-[#a3e635] border-[#a3e635]/20'
              }`}
            >
              {isSupabaseConfigured() ? 'Supabase Auth configurado' : 'Autenticação local'}
            </span>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            {isSupabaseConfigured()
              ? 'Cadastro e login são validados pelo Supabase. Confirme o e-mail se solicitado; os dados financeiros são carregados pelo servidor do aplicativo.'
              : 'Cadastro e login usam o servidor local do aplicativo, com persistência dos dados em disco.'}
          </p>
        </div>

        {/* Mode Switcher Tabs */}
        <div className="grid grid-cols-2 p-1 bg-[#090D14] border border-[#1A2536] rounded-2xl">
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError(null);
              setSuccessMsg(null);
              sessionStorage.removeItem(PENDING_CONFIRMATION_EMAIL);
              setConfirmationPending(false);
            }}
            className={`py-2 text-xs font-bold rounded-xl transition-all ${
              mode === 'register'
                ? 'bg-[#a3e635] text-[#090D12] shadow-md shadow-[#a3e635]/20'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Criar Conta
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
              setSuccessMsg(null);
            }}
            className={`py-2 text-xs font-bold rounded-xl transition-all ${
              mode === 'login'
                ? 'bg-[#a3e635] text-[#090D12] shadow-md shadow-[#a3e635]/20'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Já Tenho Conta
          </button>
        </div>

        {/* Error / Success Notifications */}
        {error && (
          <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2.5 animate-fadeIn">
            <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5 text-rose-400" />
            <div className="flex-1 leading-relaxed">{error}</div>
          </div>
        )}

        {successMsg && (
          <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-start gap-2.5 animate-fadeIn">
            <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5 text-emerald-400" />
            <div className="flex-1 leading-relaxed">{successMsg}</div>
          </div>
        )}

        {confirmationPending && (
          <div className="-mt-3 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-400">Link não chegou? Verifique o spam.</span>
              <button
                type="button"
                onClick={handleResendConfirmation}
                disabled={isResendingConfirmation}
                className="font-semibold text-[#a3e635] hover:underline disabled:opacity-60"
              >
                {isResendingConfirmation ? 'Enviando...' : 'Reenviar e-mail'}
              </button>
            </div>
            <p className="text-slate-500">
              Se não chegar, configure SMTP próprio em Authentication &gt; SMTP Settings no Supabase, ou autorize este e-mail na equipe do projeto.
            </p>
          </div>
        )}

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-slate-400" />
                Nome Completo
              </label>
              <input
                type="text"
                placeholder="Ex.: Henrique Rodrigues"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                className="w-full bg-[#111824] border border-[#1E2C3F] focus:border-[#a3e635] focus:outline-none rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 transition-colors"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5 text-slate-400" />
              E-mail
            </label>
            <input
              type="email"
              placeholder="seuemail@exemplo.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="w-full bg-[#111824] border border-[#1E2C3F] focus:border-[#a3e635] focus:outline-none rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 transition-colors"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-slate-400" />
                {mode === 'recover' ? 'Nova Senha' : 'Senha'}
              </label>
              {mode === 'login' && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('recover');
                    setError(null);
                    setSuccessMsg(null);
                  }}
                  className="text-[11px] text-[#a3e635] hover:underline"
                >
                  Esqueceu a senha?
                </button>
              )}
            </div>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                placeholder="Mínimo de 6 caracteres"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                className="w-full bg-[#111824] border border-[#1E2C3F] focus:border-[#a3e635] focus:outline-none rounded-xl px-3.5 py-2.5 pr-10 text-xs text-white placeholder-slate-500 transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                tabIndex={-1}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {mode === 'login' && (
            <label className="flex items-start gap-2 cursor-pointer select-none pt-0.5">
              <input
                type="checkbox"
                checked={lembrar}
                onChange={(e) => setLembrar(e.target.checked)}
                className="w-4 h-4 mt-px accent-[#a3e635] cursor-pointer"
              />
              <span className="text-[11px] text-slate-400 leading-relaxed">
                <strong className="text-slate-300 font-semibold">Lembrar-me</strong> — manter minha
                sessão salva neste navegador, sem digitar de novo. Desmarcado, a sessão vale só
                nesta aba.
              </span>
            </label>
          )}

          {mode === 'register' && (
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-slate-400" />
                Confirmar Senha
              </label>
              <input
                type={showPassword ? 'text' : 'password'}
                placeholder="Repita a senha digitada"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                minLength={6}
                className="w-full bg-[#111824] border border-[#1E2C3F] focus:border-[#a3e635] focus:outline-none rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-slate-500 transition-colors"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-3 px-4 rounded-xl text-xs font-bold bg-[#a3e635] text-[#090D12] hover:bg-[#90cf2c] active:scale-[0.99] transition-all flex items-center justify-center gap-2 shadow-lg shadow-[#a3e635]/20 disabled:opacity-60 cursor-pointer"
          >
            {isSubmitting ? (
              <span>Processando...</span>
            ) : mode === 'register' ? (
              <>
                <span>Criar Conta</span>
                <ArrowRight className="w-4 h-4" />
              </>
            ) : mode === 'login' ? (
              <>
                <span>Acessar Meu Painel Financeiro</span>
                <ArrowRight className="w-4 h-4" />
              </>
            ) : (
              <>
                <span>Redefinir Senha Local</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

        {mode === 'recover' && (
          <div className="text-center pt-2">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
                setSuccessMsg(null);
              }}
              className="text-xs text-slate-400 hover:text-white transition-colors"
            >
              Voltar para o login
            </button>
          </div>
        )}

        {/* Demo Fast Access Option */}
        <div className="pt-2 border-t border-[#192434] text-center">
          <p className="text-[11px] text-slate-500 mb-2">Quer apenas testar rapidamente as telas?</p>
          <button
            type="button"
            onClick={loginAsDemo}
            className="w-full py-2 px-3 rounded-xl text-xs font-medium text-slate-300 bg-[#121924] hover:bg-[#182333] border border-[#1E2C3F] transition-colors flex items-center justify-center gap-2"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-[#a3e635]" />
            <span>Entrar com Conta de Demonstração</span>
          </button>
        </div>
      </div>
    </div>
  );
};
