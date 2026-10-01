import { createContext, useCallback, useContext, useEffect, useState } from "react";

// Estado da conexão com o Mercado Livre, compartilhado por toda a área autenticada.
//
// Praticamente tudo que o sistema faz de útil depende dessa conta: os anúncios são dela, as vendas
// são dela, e o Financeiro é a leitura dessas vendas. Desconectada, a tela precisa parar de
// oferecer ações que o backend vai recusar (middlewares/mercadoLivre.ts) e dizer o porquê — daí o
// status viver num contexto, e não em cada página.
//
// `conectado === null` é "ainda carregando", não "desconectado": sem essa distinção a tela piscaria
// o aviso de reconectar a cada navegação.

type EstadoMercadoLivre = {
  conectado: boolean | null;
  // A conta já esteve conectada alguma vez. Instalação nova (nunca integrada) não tem anúncio nem
  // venda para proteger, e quem cuida dela é o onboarding — nela o aviso de reconectar seria só
  // um alarme sobre algo que nunca existiu.
  jaIntegrado: boolean;
  // Verdadeiro só no caso que interessa: já integrou e perdeu a conexão.
  desconectadoComAcervo: boolean;
  idUsuario: number | null;
  recarregar: () => Promise<void>;
};

const MercadoLivreContext = createContext<EstadoMercadoLivre | undefined>(undefined);

export const MercadoLivreProvider = ({ children }: { children: React.ReactNode }) => {
  const [conectado, setConectado] = useState<boolean | null>(null);
  const [jaIntegrado, setJaIntegrado] = useState(false);
  const [idUsuario, setIdUsuario] = useState<number | null>(null);

  const recarregar = useCallback(async () => {
    try {
      const res = await fetch("/api/configuracoes/", { credentials: "include" });
      if (!res.ok) throw new Error("status indisponível");
      const data = await res.json();
      setConectado(data?.mercadoLivre?.status === "conectado");
      setJaIntegrado(data?.mercadoLivre?.jaIntegrado === true);
      setIdUsuario(data?.mercadoLivre?.idUsuario ?? null);
    } catch {
      // Falha de rede não é desconexão: manter o último estado conhecido evita travar a tela
      // inteira por causa de uma requisição perdida. Só o primeiro carregamento assume o pior,
      // porque aí não há estado anterior em que confiar.
      setConectado((atual) => (atual === null ? false : atual));
    }
  }, []);

  useEffect(() => {
    recarregar();
  }, [recarregar]);

  return (
    <MercadoLivreContext.Provider
      value={{
        conectado,
        jaIntegrado,
        desconectadoComAcervo: conectado === false && jaIntegrado,
        idUsuario,
        recarregar,
      }}
    >
      {children}
    </MercadoLivreContext.Provider>
  );
};

export const useMercadoLivre = () => {
  const contexto = useContext(MercadoLivreContext);
  if (!contexto) throw new Error("useMercadoLivre precisa estar dentro de MercadoLivreProvider");
  return contexto;
};
