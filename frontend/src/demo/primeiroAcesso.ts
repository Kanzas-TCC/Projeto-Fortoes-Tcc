// Demonstração do primeiro acesso, para tirar os prints do manual do usuário.
//
// O primeiro acesso de verdade só acontece com a tabela configuracao_sistema vazia, o que não dá
// para reproduzir no servidor sem apagar a configuração real (senha, credenciais e tokens do
// Mercado Livre). Aqui o app inteiro roda normalmente, mas toda chamada a /api/* é respondida
// no próprio navegador, simulando um sistema recém-instalado. Nada chega ao backend.
//
// Liga ao abrir /demo/primeiro-acesso (recomeça do zero) e desliga em /demo/sair. O estado fica
// no sessionStorage: vale só para a aba, sobrevive aos reloads que o app faz (logout, retorno do
// OAuth) e some ao fechar a aba.

const CHAVE_ATIVA = "demoPrimeiroAcesso";
const CHAVE_ESTADO = "demoPrimeiroAcessoEstado";
const ROTA_INICIO = "/demo/primeiro-acesso";
const ROTA_SAIDA = "/demo/sair";

type EstadoDemo = {
  senha: string;
  configurado: boolean;
  logado: boolean;
  clientId: string | null;
  clientSecretConfigurado: boolean;
  redirectUri: string | null;
  conectado: boolean;
  modoHomologacao: boolean;
};

const estadoInicial = (): EstadoDemo => ({
  senha: "admin",
  configurado: false,
  logado: false,
  clientId: null,
  clientSecretConfigurado: false,
  redirectUri: null,
  conectado: false,
  modoHomologacao: false,
});

const lerEstado = (): EstadoDemo => {
  try {
    const salvo = sessionStorage.getItem(CHAVE_ESTADO);
    return salvo ? { ...estadoInicial(), ...JSON.parse(salvo) } : estadoInicial();
  } catch {
    return estadoInicial();
  }
};

const gravarEstado = (estado: EstadoDemo) => {
  sessionStorage.setItem(CHAVE_ESTADO, JSON.stringify(estado));
};

// Mesmo formato do gerarCodigoRecuperacao() do backend.
const gerarCodigoRecuperacao = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(15));
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  return `MODAMYM-${hex.match(/.{1,5}/g)!.join("-")}`;
};

const responder = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const lerCorpo = async (init?: RequestInit) => {
  try {
    return typeof init?.body === "string" ? JSON.parse(init.body) : {};
  } catch {
    return {};
  }
};

async function responderApi(caminho: string, metodo: string, init?: RequestInit): Promise<Response> {
  const estado = lerEstado();
  const rota = caminho.replace(/\/+$/, "");

  if (rota === "/api/autenticacao/sessao") {
    return estado.logado
      ? responder(200, { message: "Token válido" })
      : responder(401, { error: "Token nao informado" });
  }

  if (rota === "/api/autenticacao/login" && metodo === "POST") {
    const { senha } = await lerCorpo(init);
    if (!senha) return responder(400, { error: "Informe a senha" });
    if (senha !== estado.senha) return responder(401, { error: "Credenciais invalidas" });

    const primeiroAcesso = !estado.configurado;
    gravarEstado({ ...estado, configurado: true, logado: true });
    return responder(200, {
      success: true,
      message: "Autenticacao realizada com sucesso",
      usuario: { id: "1", nome: "Administrador", email: null, perfil: "admin" },
      primeiroAcesso,
      codigoRecuperacao: primeiroAcesso ? gerarCodigoRecuperacao() : null,
    });
  }

  if (rota === "/api/autenticacao/logout") {
    gravarEstado({ ...estado, logado: false });
    return responder(200, "Logout realizado com sucesso");
  }

  if (rota.startsWith("/api/autenticacao/")) {
    return responder(400, { error: "Recuperação de senha não disponível na demonstração." });
  }

  // Daqui em diante tudo exige sessão, como no backend.
  if (!estado.logado) {
    return responder(401, { error: "Sessão inválida", codigo: "SESSAO_INVALIDA" });
  }

  if (rota === "/api/configuracoes") {
    return responder(200, {
      mercadoLivre: estado.conectado
        ? {
            status: "conectado",
            idUsuario: 123456789,
            dataExpiracao: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(),
          }
        : { status: "desconectado", idUsuario: null, dataExpiracao: null },
      modoHomologacaoML: estado.modoHomologacao,
    });
  }

  if (rota === "/api/configuracoes/mercado-livre/credenciais") {
    if (metodo === "PUT") {
      const { clientId, clientSecret, redirectUri } = await lerCorpo(init);
      if (!clientId) return responder(400, { error: "clientId é obrigatório" });
      if (!clientSecret && !estado.clientSecretConfigurado) {
        return responder(400, { error: "clientSecret é obrigatório" });
      }
      gravarEstado({
        ...estado,
        clientId,
        clientSecretConfigurado: true,
        redirectUri: redirectUri || null,
      });
      return responder(200, { message: "Credenciais salvas com sucesso" });
    }
    return responder(200, {
      clientId: estado.clientId,
      clientSecretConfigurado: estado.clientSecretConfigurado,
      redirectUri: estado.redirectUri,
    });
  }

  if (rota === "/api/anuncios/autorizacao") {
    if (!estado.clientId || !estado.clientSecretConfigurado || !estado.redirectUri) {
      return responder(400, { error: "Configure as credenciais do Mercado Livre primeiro." });
    }
    // A tela de autorização é do próprio Mercado Livre e não é simulada: a demonstração
    // considera o acesso autorizado e volta direto, como o callback real faz.
    gravarEstado({ ...estado, conectado: true });
    return responder(200, { urlAutorizacao: "/configuracoes?ml=conectado" });
  }

  if (rota === "/api/configuracoes/mercado-livre/desconectar") {
    gravarEstado({ ...estado, conectado: false });
    return responder(200, { message: "Mercado Livre desconectado com sucesso" });
  }

  if (rota === "/api/configuracoes/mercado-livre/homologacao") {
    const { ativo } = await lerCorpo(init);
    gravarEstado({ ...estado, modoHomologacao: ativo === true });
    return responder(200, {
      message: ativo ? "Modo homologação ativado" : "Modo homologação desativado",
    });
  }

  if (rota === "/api/configuracoes/senha") {
    const { senhaAtual, novaSenha } = await lerCorpo(init);
    if (senhaAtual !== estado.senha) return responder(401, { error: "Senha atual incorreta" });
    if (!novaSenha || novaSenha.length < 6) {
      return responder(400, { error: "A nova senha deve ter pelo menos 6 caracteres" });
    }
    gravarEstado({ ...estado, senha: novaSenha });
    return responder(200, {
      message: "Senha alterada com sucesso",
      codigoRecuperacao: gerarCodigoRecuperacao(),
    });
  }

  // Sistema recém-instalado: listas vazias. Os contexts leem `produtos`, `categorias`,
  // `families` e `anuncios` com fallback para [], então um objeto vazio basta.
  if (metodo === "GET") return responder(200, {});

  return responder(400, { error: "Ação não disponível na demonstração." });
}

export function iniciarDemoPrimeiroAcesso() {
  const { pathname } = window.location;

  if (pathname === ROTA_SAIDA) {
    sessionStorage.removeItem(CHAVE_ATIVA);
    sessionStorage.removeItem(CHAVE_ESTADO);
    window.history.replaceState(null, "", "/login");
    return;
  }

  if (pathname === ROTA_INICIO) {
    sessionStorage.setItem(CHAVE_ATIVA, "1");
    gravarEstado(estadoInicial());
    // O assistente do Mercado Livre não reabre depois de dispensado; na demonstração ele
    // precisa aparecer de novo a cada recomeço.
    localStorage.removeItem("onboarding_ml_dispensado");
    window.history.replaceState(null, "", "/login");
  }

  if (sessionStorage.getItem(CHAVE_ATIVA) !== "1") return;

  const fetchOriginal = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
    const caminho = new URL(url, window.location.origin).pathname;

    if (!caminho.startsWith("/api/")) return fetchOriginal(input, init);

    const metodo = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    // Um pequeno atraso para os estados de carregamento aparecerem como no sistema real.
    await new Promise((r) => setTimeout(r, 250));
    return responderApi(caminho, metodo, init);
  };
}
