import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { AuthContextModel } from "@/model/authModel";
import { Copy, Check } from "@phosphor-icons/react";
import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import toast from "react-hot-toast";
import { useNavigate } from "react-router-dom";

type AuthProviderProps = {
  children: ReactNode;
};

const AuthContext = createContext<AuthContextModel | null>(null);

// Chave do aviso de sessão expirada, gravado antes do reload e consumido pela tela de login.
export const AVISO_SESSAO_EXPIRADA = "sessaoExpirada";

export const useAuthContext = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuthContext deve ser usado dentro de <AuthProvider>.");
  }
  return ctx;
};

export const AuthProvider = ({ children }: AuthProviderProps) => {
  const navigate = useNavigate();

  const [senha, setSenha] = useState<string>("");
  const [session, setSession] = useState<boolean | null>(null);
  const [alterarSenha, setAlterarSenha] = useState<boolean>(false);
  const [codigoRecuperacao, setCodigoRecuperacao] = useState<string | null>(null);
  // Código digitado na etapa de validação, guardado para ser reenviado na hora de gravar a senha:
  // o backend confere o código de novo, então o "liberou" da tela anterior não basta sozinho.
  const [codigoValidado, setCodigoValidado] = useState<string>("");
  const [copiado, setCopiado] = useState(false);
  const [pendingNavigate, setPendingNavigate] = useState(false);
  const [tempoEspera, setTempoEspera] = useState<number>(0);
  // Evita disparar o toast/redirect de sessão expirada mais de uma vez quando várias
  // requisições em paralelo (páginas com múltiplos fetches) recebem 401 ao mesmo tempo.
  const sessaoExpiradaTratadaRef = useRef(false);

  useEffect(() => {
    if (tempoEspera <= 0) return;
    const id = setTimeout(() => setTempoEspera((t) => Math.max(0, t - 1)), 1000);
    return () => clearTimeout(id);
  }, [tempoEspera]);

  // Interceptor global de fetch: um 401 de sessão inválida em qualquer chamada força logout do
  // estado local e redireciona para o login. Sem isso, cada página tratava o erro por conta
  // própria e só exibia a mensagem do backend na tela, sem nunca redirecionar.
  //
  // Quem decide se o 401 é de sessão é o backend, pelo `codigo` no corpo (CODIGO_SESSAO_INVALIDA
  // em middlewares/autenticacao.ts) — não o caminho da URL. A API usa 401 para outras coisas
  // legítimas, como "Senha atual incorreta" em PUT /configuracoes/senha, e adivinhar pela rota
  // fazia um erro de digitação na troca de senha derrubar a sessão.
  useEffect(() => {
    const fetchOriginal = window.fetch;
    // As telas de autenticação tratam o próprio 401 e não devem disparar o aviso global: a
    // checagem silenciosa de /sessao na abertura do site é justamente um 401 esperado.
    const rotaDeAutenticacao = (caminho: string) =>
      caminho.startsWith("/api/autenticacao/");

    window.fetch = async (...args) => {
      const resposta = await fetchOriginal(...args);

      const input = args[0];
      const url =
        typeof input === "string"
          ? input
          : input instanceof Request
            ? input.url
            : String(input);
      const caminho = url.startsWith("http") ? new URL(url).pathname : url;

      if (resposta.status !== 401 || rotaDeAutenticacao(caminho)) return resposta;

      // clone(): ler o corpo consome o stream, e o chamador ainda precisa do dele intacto.
      const corpo = await resposta
        .clone()
        .json()
        .catch(() => null);

      if (corpo?.codigo !== "SESSAO_INVALIDA") return resposta;

      if (!sessaoExpiradaTratadaRef.current) {
        sessaoExpiradaTratadaRef.current = true;
        setSession(false);
        // Recarrega de verdade em vez de navegar pelo router: a sessão morreu e tudo que os
        // contexts (produtos, famílias, categorias, anúncios) têm em memória é lixo de uma
        // sessão que não existe mais. `replace` para o botão voltar não trazer de volta a tela
        // vazia. O aviso vai por sessionStorage porque o toast não sobrevive ao carregamento.
        sessionStorage.setItem(AVISO_SESSAO_EXPIRADA, "1");
        window.location.replace("/login");
      }

      // A promessa fica pendente de propósito: a sessão acabou, estamos indo para o login e a
      // tela que fez a chamada vai desmontar. Devolver a resposta faria cada página exibir o
      // próprio toast de erro por cima do aviso acima — era o segundo toast, com a mensagem
      // técnica do token.
      return new Promise<Response>(() => {});
    };

    return () => {
      window.fetch = fetchOriginal;
    };
  }, []);

  function copiarCodigo() {
    if (!codigoRecuperacao) return;
    navigator.clipboard.writeText(codigoRecuperacao).then(() => {
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    });
  }

  function fecharDialogCodigo() {
    setCodigoRecuperacao(null);
    if (pendingNavigate) {
      setPendingNavigate(false);
      sessaoExpiradaTratadaRef.current = false;
      setSession(true);
      navigate("/");
    }
  }

  async function logout() {
    const requestOptions: RequestInit = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
    };

    fetch("/api/autenticacao/logout", requestOptions)
      .then(async (res) => {
        const data = await res.json();
        console.log(data);
        window.location.reload();
      });
  }

  async function handleLogin() {
    const requestOptions: RequestInit = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ senha }),
    };

    fetch("/api/autenticacao/login", requestOptions)
      .then(async (res) => {
        const data = await res.json();

        if (res.status === 429) {
          const segundos = data.details?.aguardeSegundos ?? 30;
          setTempoEspera(segundos);
          toast.error(data.error);
          return;
        }

        if (res.status !== 200) {
          toast.error(data.error);
          return;
        }

        sessionStorage.setItem("id", data.usuario.id);

        sessaoExpiradaTratadaRef.current = false;

        if (data.codigoRecuperacao !== null) {
          // Mostra o dialog do código ANTES de redirecionar ao dashboard
          setCodigoRecuperacao(data.codigoRecuperacao);
          setPendingNavigate(true);
        } else {
          setSession(true);
          navigate("/");
          toast.success(data.message);
        }
      })
      .catch((err) => {
        console.log(err);
      });
  }

  async function verificaAutenticacao() {
    try {
      // no-store: a resposta do Express vem sem Cache-Control, e uma sessão validada não pode
      // correr o risco de ser respondida por nenhuma camada de cache no caminho.
      const res = await fetch("/api/autenticacao/sessao", {
        credentials: "include",
        cache: "no-store",
      });

      if (res.status === 200) {
        // Sessão boa de novo: o interceptor de 401 volta a poder disparar. Sem isso a flag ficaria
        // presa em true depois de uma expiração e a próxima nunca redirecionaria.
        sessaoExpiradaTratadaRef.current = false;
        setSession(true);
        return;
      }

      setSession(false);
    } catch (error) {
      console.log(error);
      setSession(false);
    }
  }

  async function verificaCodigoRecuperacao(codigoRecuperacao: string, e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    const id = sessionStorage.getItem("id") || "";

    const requestOptions: RequestInit = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ codigoRecuperacao, id }),
    };

    fetch("/api/autenticacao/verifica-codigo", requestOptions)
      .then(async (res) => {
        const data = await res.json();
        if (res.status === 200) {
          toast.success(data.message ?? "Código verificado com sucesso.");
          setCodigoValidado(codigoRecuperacao);
          setAlterarSenha(true);
          navigate("/alterar-senha");
        } else {
          toast.error(data.error ?? "Código inválido.");
        }
      });
  }

  async function salvaNovaSenha(confirmacaoSenha: string, e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (!codigoValidado) {
      toast.error("Valide o código de recuperação antes de definir a nova senha.");
      setAlterarSenha(false);
      navigate("/recuperar-senha");
      return;
    }

    const requestOptions: RequestInit = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ codigoRecuperacao: codigoValidado, senha, confirmacaoSenha }),
    };

    fetch("/api/autenticacao/alterar-senha", requestOptions)
      .then(async (res) => {
        const data = await res.json();

        if (res.status !== 200) {
          toast.error(data.error);
          return;
        }

        // Código consumido: some da memória junto com a senha digitada, e a rota protegida por
        // alterarSenha volta a ficar fechada.
        setCodigoValidado("");
        setSenha("");
        setAlterarSenha(false);

        navigate("/login");
        setCodigoRecuperacao(data.codigoRecuperacao);
      })
      .catch((err) => {
        console.log(err);
      });
  }

  useEffect(() => {
    verificaAutenticacao();
  }, []);

  // O mount é um gatilho só, e ele não acontece quando a aba volta do bfcache ou da restauração de
  // sessão do navegador: o React não remonta, `session` continua o `true` da vida anterior e o app
  // segue navegável mostrando só erros de 401 em cada tela. Revalidar quando a aba volta a ficar
  // visível (e no `pageshow` restaurado, que o Safari dispara sem mudar visibilidade) fecha esse
  // caminho — é exatamente o "fechei o site, o token venceu, abri de novo".
  useEffect(() => {
    const revalidar = () => {
      if (document.visibilityState !== "visible") return;
      verificaAutenticacao();
    };

    const aoRestaurar = (evento: PageTransitionEvent) => {
      if (evento.persisted) verificaAutenticacao();
    };

    document.addEventListener("visibilitychange", revalidar);
    window.addEventListener("pageshow", aoRestaurar);

    return () => {
      document.removeEventListener("visibilitychange", revalidar);
      window.removeEventListener("pageshow", aoRestaurar);
    };
  }, []);

  const value: AuthContextModel = {
    handleLogin,
    setSenha,
    senha,
    session,
    setSession,
    logout,
    verificaCodigoRecuperacao,
    setAlterarSenha,
    alterarSenha,
    salvaNovaSenha,
    tempoEspera,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}

      <Dialog
        open={codigoRecuperacao !== null}
        onOpenChange={(open) => { if (!open) fecharDialogCodigo(); }}
      >
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Guarde seu código de recuperação</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2">
                <p>
                  Anote este código em um lugar seguro. Ele é a única forma de
                  recuperar o acesso ao sistema caso você esqueça a senha.
                </p>
                <p className="font-semibold text-destructive">
                  Se perder este código, perderá o acesso ao sistema permanentemente.
                </p>
              </div>
            </DialogDescription>
          </DialogHeader>

          <div className="flex items-center gap-2 rounded-lg border bg-muted/50 px-4 py-3">
            <code className="flex-1 font-mono text-sm tracking-widest select-all">
              {codigoRecuperacao}
            </code>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={copiarCodigo}
              title="Copiar código"
            >
              {copiado ? (
                <Check className="h-4 w-4 text-green-500" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
            </Button>
          </div>

          <DialogFooter>
            <Button onClick={fecharDialogCodigo}>
              Já salvei o código
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AuthContext.Provider>
  );
};

export default AuthContext;
