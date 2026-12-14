import { useState } from "react";
import { consumeKickedNotice } from "@/contexts/auth-context";
import { useNavigate, Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/lib/database";

export function LoginPage() {
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Aviso quando este aparelho foi desconectado porque o usuário entrou em outro
  const [kicked] = useState(() => consumeKickedNotice());

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    if (!supabase) {
      setError("Erro: Supabase não está configurado. Verifique o arquivo .env");
      setLoading(false);
      return;
    }

    try {
      // Busca o email pelo nome de usuário na tabela profiles
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("email")
        .ilike("name", username.trim())
        .maybeSingle();

      if (profileError) throw profileError;

      if (!profile?.email) {
        setError("Usuário não encontrado. Verifique o nome informado.");
        setLoading(false);
        return;
      }

      const { error: authError } = await supabase.auth.signInWithPassword({
        email: profile.email,
        password,
      });

      if (authError) throw authError;

      // Um login por vez: encerra as sessões deste usuário nos outros aparelhos
      await supabase.auth.signOut({ scope: "others" }).catch(() => {});

      navigate("/app");
    } catch (err: any) {
      console.error("Erro de login:", err);
      if (err.message === "Invalid login credentials") {
        setError("Usuário ou senha incorretos.");
      } else if (err.message === "Email not confirmed") {
        setError("Conta não confirmada. Entre em contato com o administrador.");
      } else if (err.message === "Failed to fetch" || err.name === "TypeError") {
        setError("Não foi possível conectar ao servidor. O banco de dados pode estar pausado — acesse supabase.com/dashboard e reative o projeto.");
      } else {
        setError(err.message || "Erro ao entrar no sistema. Tente novamente.");
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-4 md:p-8">
      <div className="grid w-full max-w-6xl overflow-hidden rounded-[36px] border border-white/70 bg-white shadow-panel lg:grid-cols-[0.95fr_1.05fr]">
        <div className="bg-[#74777F] p-6 text-white md:p-12">
          <div className="rounded-[32px] bg-white p-4 md:p-6">
            <img
              src="/logo.png"
              alt="Byzord Auto Vitrais"
              className="mx-auto w-full max-w-[160px] object-contain md:max-w-[280px]"
            />
          </div>
          <div className="mt-8 hidden space-y-4 lg:block">
            <p className="text-sm uppercase tracking-[0.28em] text-slate-200">Login</p>
            <h1 className="text-4xl font-bold text-white md:text-5xl">Byzord Auto Vitrais</h1>
            <p className="max-w-lg text-base leading-8 text-slate-100 md:text-lg">
              Acesse o sistema para atendimento, estoque, entrada, separação e gestão das lojas Taubaté e Pinda.
            </p>
          </div>
        </div>

        <div className="flex items-center p-8 md:p-12">
          <form onSubmit={handleLogin} className="mx-auto w-full max-w-xl space-y-8">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.22em] text-primary">
                Entrar no sistema
              </p>
              <h2 className="mt-3 text-4xl font-bold text-slate-950">Bem-vindo</h2>
              <p className="mt-2 text-base text-slate-500">
                Use seu usuário e senha para entrar no painel operacional.
              </p>
            </div>

            <div className="grid gap-5">
              <div>
                <p className="mb-2 text-sm font-medium text-slate-700">Usuário</p>
                <Input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Seu nome de usuário"
                  autoComplete="username"
                  required
                />
              </div>
              <div>
                <p className="mb-2 text-sm font-medium text-slate-700">Senha</p>
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                />
                <div className="mt-2 text-right">
                  <Link to="/forgot-password" className="text-xs text-primary hover:underline">
                    Esqueci minha senha
                  </Link>
                </div>
              </div>
            </div>

            {kicked && !error && (
              <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
                Você foi desconectado porque este usuário entrou no sistema em outro aparelho.
              </p>
            )}

            {error && (
              <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-600">
                {error}
              </p>
            )}

            <div className="space-y-4">
              <Button
                type="submit"
                size="lg"
                className="h-14 w-full rounded-2xl"
                disabled={loading}
              >
                {loading ? "Entrando..." : "Entrar"}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
