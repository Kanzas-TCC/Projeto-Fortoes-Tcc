import axios, { AxiosError } from "axios";
import { gunzipSync } from "node:zlib";
import { db } from "./banco.js";
import { criptografarTexto, descriptografarTexto } from "./criptografia.js";
import { AtributoCategoriaMercadoLivre, DadosTokenMercadoLivre, ConfiguracaoMercadoLivre, ErroMercadoLivre, GradeMercadoLivre, NoArvoreCategoriaMercadoLivre, PagamentoMercadoPago, PedidoMercadoLivre, TokensMercadoLivre } from "../models/mercadoLivre.js";
import { ConfiguracaoSistema } from "../models/configuracao.js";

const mercadoLivreApiUrl = "https://api.mercadolibre.com";
// Pagamentos vivem em outra API (Mercado Pago), em outro domínio — o access_token do vendedor é
// o mesmo, mas a URL base não: montar /v1/payments sobre mercadoLivreApiUrl devolve 404.
const mercadoPagoApiUrl = "https://api.mercadopago.com";
const mercadoLivreAuthUrl = "https://auth.mercadolivre.com.br/authorization";

// ======================= TIPAGENS =====================


// ====================================================================================
// ======================= FUNÇÕES DE AUTENTICAÇÃO E CONFIGURAÇÃO =====================
// ====================================================================================

// As credenciais da aplicação ML vivem só no banco (tela de Configurações).
// Nada de variável de ambiente aqui: o .env cuida apenas de banco, JWT e infraestrutura.
const obterConfiguracaoToken = async (): Promise<DadosTokenMercadoLivre> => {
  const linhas = (await db.query(
    `select
       client_id_ml_configuracao_sistema,
       client_secret_ml_configuracao_sistema,
       redirect_uri_ml_configuracao_sistema
     from configuracao_sistema where id_configuracao_sistema = 1`,
  )) as Pick<
    ConfiguracaoSistema,
    | "client_id_ml_configuracao_sistema"
    | "client_secret_ml_configuracao_sistema"
    | "redirect_uri_ml_configuracao_sistema"
  >[];

  const linha = linhas[0];
  const clientId = linha?.client_id_ml_configuracao_sistema;
  const secretCriptografado = linha?.client_secret_ml_configuracao_sistema;
  const clientSecret = secretCriptografado ? descriptografarTexto(secretCriptografado) : null;
  const redirectUri = linha?.redirect_uri_ml_configuracao_sistema || undefined;

  if (!clientId || !clientSecret) {
    throw new Error("Cadastre o Client ID e o Client Secret do Mercado Livre em Configurações");
  }

  return { clientId, clientSecret, redirectUri };
};

// Converte erros do Axios em um erro padronizado para os controllers responderem corretamente.
// Num 400 de validação o campo "message" traz só a chave interna do ML ("body.required_fields",
// "validation_error"), que não diz nada a quem está cadastrando: o motivo real está em "cause", uma
// lista com uma entrada por problema encontrado. Junta essas entradas numa frase — é isso que o
// frontend mostra. Sem isso o usuário via "body.required_fields" e não tinha como saber o que
// faltava.
const descreverErroMercadoLivre = (dados: unknown): string | null => {
  const corpo = dados as { message?: unknown; cause?: unknown } | undefined;
  const causa = corpo?.cause;

  const motivos = (Array.isArray(causa) ? causa : causa ? [causa] : [])
    .map((item) => {
      if (typeof item === "string") return item;
      const obj = item as { message?: unknown; code?: unknown } | null;
      const texto = [obj?.message, obj?.code].find((v) => typeof v === "string" && v.trim());
      return typeof texto === "string" ? texto.trim() : null;
    })
    .filter((texto): texto is string => !!texto);

  // Repetido é comum: um campo faltando gera uma entrada por variação do anúncio.
  const unicos = [...new Set(motivos)];
  if (unicos.length > 0) return unicos.join(" | ");

  return typeof corpo?.message === "string" && corpo.message.trim() ? corpo.message : null;
};

const tratarErroMercadoLivre = (error: unknown): never => {
  const axiosError = error as AxiosError;

  if (axiosError.response) {
    const dados = axiosError.response.data;
    const descricao = descreverErroMercadoLivre(dados);
    const mensagem = traduzirMensagemErroML(descricao) ?? descricao ?? "Erro na API do Mercado Livre";

    // O corpo inteiro no log: a frase montada perde campos do "cause" (references, cause_id) que
    // são o que permite descobrir qual atributo o ML recusou.
    console.error("Erro do Mercado Livre:", JSON.stringify(dados));

    const erro: ErroMercadoLivre = {
      status: axiosError.response.status,
      message: mensagem,
      // details.message é o que o frontend exibe — vai a frase legível, não a chave interna.
      details: dados && typeof dados === "object" ? { ...dados, message: mensagem } : dados,
    };

    throw erro;
  }

  throw error;
};

// Monta o body no formato exigido pelo OAuth do Mercado Livre: application/x-www-form-urlencoded.
const criarCorpoFormulario = (dados: Record<string, string>) => {
  const corpo = new URLSearchParams();

  Object.entries(dados).forEach(([chave, valor]) => {
    corpo.append(chave, valor);
  });

  return corpo;
};

const calcularDataExpiracao = (expiresIn: number) => {
  return new Date(Date.now() + expiresIn * 1000);
};

const tokenEstaValido = (expiresAt: Date | string | null) => {
  if (!expiresAt) {
    return false;
  }

  const dataExpiracao = new Date(expiresAt).getTime();
  const margemSeguranca = 60 * 1000;

  return dataExpiracao > Date.now() + margemSeguranca;
};

// Faz a requisição base de token; authorization_code e refresh_token usam o mesmo endpoint.
const requisitarTokenMercadoLivre = async (
  corpo: URLSearchParams,
): Promise<TokensMercadoLivre> => {
  try {
    const resposta = await axios.post<TokensMercadoLivre>(
      `${mercadoLivreApiUrl}/oauth/token`,
      corpo,
      {
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
      },
    );

    return resposta.data;
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

// Os tokens do ML são gravados cifrados (AES-256-GCM, mesma chave do client_secret). Até a
// implementação disso eles ficavam em texto puro, então a leitura aceita os dois formatos: só o que
// tem o prefixo "v1:" do criptografarTexto passa pelo decrypt; valor legado volta como está e é
// regravado cifrado no próximo refresh, sem exigir reconectar o Mercado Livre na mão.
const lerTokenArmazenado = (valor: string | null): string | null => {
  if (!valor) return null;
  if (!valor.startsWith("v1:")) return valor;
  return descriptografarTexto(valor);
};

// Salva o token novo no banco e apaga o antigo caso ele exista.
export const salvarTokensMercadoLivre = async (tokens: TokensMercadoLivre) => {
  const expiresAt = calcularDataExpiracao(tokens.expires_in);

  await db.query(
    `insert into token_mercado_livre (
      id_token_mercado_livre,
      id_usuario_token_mercado_livre,
      access_key_token_mercado_livre,
      refresh_key_token_mercado_livre,
      tipo_token_mercado_livre,
      escopo_token_mercado_livre,
      data_expiracao_token_mercado_livre,
      status_token_mercado_livre
    ) values (?, ?, ?, ?, ?, ?, ?, 'conectado')
    on duplicate key update
      id_usuario_token_mercado_livre = values(id_usuario_token_mercado_livre),
      access_key_token_mercado_livre = values(access_key_token_mercado_livre),
      refresh_key_token_mercado_livre = values(refresh_key_token_mercado_livre),
      tipo_token_mercado_livre = values(tipo_token_mercado_livre),
      escopo_token_mercado_livre = values(escopo_token_mercado_livre),
      data_expiracao_token_mercado_livre = values(data_expiracao_token_mercado_livre),
      status_token_mercado_livre = values(status_token_mercado_livre)`,
    [
      1,
      tokens.user_id,
      criptografarTexto(tokens.access_token),
      criptografarTexto(tokens.refresh_token),
      tokens.token_type,
      tokens.scope,
      expiresAt,
    ],
  );

  return { ...tokens, expires_at: expiresAt };
};

export const buscarConfiguracaoMercadoLivre = async () => {
  const linhas = (await db.query(
    `select
      id_token_mercado_livre,
      id_usuario_token_mercado_livre,
      access_key_token_mercado_livre,
      refresh_key_token_mercado_livre,
      tipo_token_mercado_livre,
      escopo_token_mercado_livre,
      data_expiracao_token_mercado_livre,
      status_token_mercado_livre
    from token_mercado_livre
    where id_token_mercado_livre = ?`,
    [1],
  )) as ConfiguracaoMercadoLivre[];

  const linha = linhas[0];
  if (!linha) return null;

  return {
    ...linha,
    access_key_token_mercado_livre: lerTokenArmazenado(linha.access_key_token_mercado_livre),
    refresh_key_token_mercado_livre: lerTokenArmazenado(linha.refresh_key_token_mercado_livre),
  };
};

// Gera o link que o vendedor tem que abrir pra liberar a aplicação de usar sua conta através da api. ( A aplicação é configurada no ML, é lá também que o escopo de uso é definido, além dos endpoints que o mercado livre vai enviar os dados )
export const gerarUrlAutorizacaoMercadoLivre = async (state?: string) => {
  const { clientId, redirectUri } = await obterConfiguracaoToken();

  if (!redirectUri) {
    throw new Error("Cadastre a Redirect URI do Mercado Livre em Configurações");
  }

  const parametros = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
  });

  if (state) {
    parametros.append("state", state);
  }

  return `${mercadoLivreAuthUrl}?${parametros.toString()}`;
};

// O mercado livre, depois que o usuário permite o uso de sua conta, retorna um code via url, ele deve ser trocado pelo token de acesso que será usado em todas as requisições à API
export const trocarCodigoPorTokenMercadoLivre = async (
  codigoAutorizacao: string,
) => {
  const { clientId, clientSecret, redirectUri } = await obterConfiguracaoToken();

  if (!redirectUri) {
    throw new Error("Configure ML_REDIRECT_URI no .env");
  }

  const corpo = criarCorpoFormulario({
    grant_type: "authorization_code",
    client_id: clientId,
    client_secret: clientSecret,
    code: codigoAutorizacao,
    redirect_uri: redirectUri,
  });

  const tokens = await requisitarTokenMercadoLivre(corpo);
  return salvarTokensMercadoLivre(tokens);
};

export const renovarTokenMercadoLivre = async (refreshToken: string) => {
  const { clientId, clientSecret } = await obterConfiguracaoToken();

  const corpo = criarCorpoFormulario({
    grant_type: "refresh_token",
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
  });

  const tokens = await requisitarTokenMercadoLivre(corpo);
  return salvarTokensMercadoLivre(tokens);
};

// Refresh token já guardado, para a renovação manual não precisar recebê-lo do cliente.
export const obterRefreshTokenArmazenado = async () => {
  const configuracao = await buscarConfiguracaoMercadoLivre();
  const refreshToken = configuracao?.refresh_key_token_mercado_livre;

  if (!refreshToken) {
    throw { status: 400, message: "Conecte o Mercado Livre pelo OAuth em Configurações" };
  }

  return refreshToken;
};

// Usa access_token válido do banco; se expirou, renova e salva novo refresh_token.
export const obterTokenAcessoMercadoLivre = async (refreshToken?: string) => {
  const configuracao = await buscarConfiguracaoMercadoLivre();

  if (
    configuracao?.access_key_token_mercado_livre &&
    !refreshToken &&
    tokenEstaValido(configuracao.data_expiracao_token_mercado_livre)
  ) {
    return configuracao.access_key_token_mercado_livre;
  }

  const refreshTokenAtual = refreshToken || configuracao?.refresh_key_token_mercado_livre;

  if (!refreshTokenAtual) {
    throw new Error("Conecte o Mercado Livre pelo OAuth em Configurações");
  }

  const tokens = await renovarTokenMercadoLivre(refreshTokenAtual);
  return tokens.access_token;
};

export const buscarUsuarioMercadoLivre = async (accessToken: string) => {
  try {
    const resposta = await axios.get(`${mercadoLivreApiUrl}/users/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    return resposta.data;
  } catch (error) {
    tratarErroMercadoLivre(error);
  }
};

// =============================================================
// ======================= FUNÇÕES DE AÇÃO =====================
// =============================================================

// Busca todos os IDs de anúncios do vendedor para um dado status, com paginação automática.
const listarIdsPorStatus = async (
  accessToken: string,
  idUsuario: string | number,
  status: "active" | "paused" | "closed",
): Promise<string[]> => {
  const ids: string[] = [];
  const LIMITE = 50;
  let offset = 0;

  while (true) {
    const resposta = await axios.get(
      `${mercadoLivreApiUrl}/users/${idUsuario}/items/search`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        params: { status, limit: LIMITE, offset },
      },
    );

    const resultados: string[] = resposta.data?.results ?? [];
    ids.push(...resultados);

    const total: number = resposta.data?.paging?.total ?? 0;
    offset += LIMITE;

    if (offset >= total || resultados.length === 0) break;
  }

  return ids;
};

// Lista todos os anúncios do vendedor (ativos, pausados e encerrados) com paginação completa.
export const listarAnunciosMercadoLivre = async (
  accessToken: string,
  idUsuario: string | number,
) => {
  try {
    const [ativos, pausados, encerrados] = await Promise.all([
      listarIdsPorStatus(accessToken, idUsuario, "active"),
      listarIdsPorStatus(accessToken, idUsuario, "paused"),
      listarIdsPorStatus(accessToken, idUsuario, "closed"),
    ]);

    const todos = [...ativos, ...pausados, ...encerrados];
    return { results: todos };
  } catch (error) {
    tratarErroMercadoLivre(error);
  }
};

// Busca pedidos do vendedor via GET /orders/search, paginado (limit 50, igual ao resto do
// arquivo). Ao contrário de /items/search, aqui os resultados já vêm completos (order_items,
// shipping, total_amount) — não é preciso um segundo GET por pedido.
// order.status filtra no servidor; usado para trazer só "paid" e "cancelled" (as únicas situações
// que #23/#38 tratam — os demais status são etapas intermediárias do pedido, sem baixa de estoque).
export const buscarPedidosMercadoLivre = async (
  accessToken: string,
  idUsuario: string | number,
  status: "paid" | "cancelled",
): Promise<PedidoMercadoLivre[]> => {
  try {
    const pedidos: PedidoMercadoLivre[] = [];
    const LIMITE = 50;
    let offset = 0;

    while (true) {
      const resposta = await axios.get(`${mercadoLivreApiUrl}/orders/search`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        params: {
          seller: idUsuario,
          "order.status": status,
          sort: "date_desc",
          limit: LIMITE,
          offset,
        },
      });

      const resultados: PedidoMercadoLivre[] = resposta.data?.results ?? [];
      pedidos.push(...resultados);

      const total: number = resposta.data?.paging?.total ?? 0;
      offset += LIMITE;

      if (offset >= total || resultados.length === 0) break;
    }

    return pedidos;
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

// Busca um único pedido pelo id (GET /orders/{id}) — usado pelo webhook de notificações (#43), que
// só recebe a referência do recurso ("resource": "/orders/123"), nunca o pedido completo.
export const buscarPedidoMercadoLivrePorId = async (
  accessToken: string,
  idPedido: string | number,
): Promise<PedidoMercadoLivre> => {
  try {
    const resposta = await axios.get<PedidoMercadoLivre>(`${mercadoLivreApiUrl}/orders/${idPedido}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    return resposta.data;
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

// Busca um pagamento na API do Mercado Pago (GET /v1/payments/{id}) — usado pelo webhook do tópico
// "payments" (#44), que só recebe a referência "/collections/{id}". O id da collection é o id do
// pagamento.
export const buscarPagamentoMercadoPago = async (
  accessToken: string,
  idPagamento: string | number,
): Promise<PagamentoMercadoPago> => {
  try {
    const resposta = await axios.get<PagamentoMercadoPago>(`${mercadoPagoApiUrl}/v1/payments/${idPagamento}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    return resposta.data;
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

// Busca os dados completos de um anúncio pelo código MLB-XXXXXX retornado pelo Mercado Livre.
export const buscarAnuncioMercadoLivre = async (
  accessToken: string,
  codigoAnuncio: string,
) => {
  try {
    const resposta = await axios.get(
      `${mercadoLivreApiUrl}/items/${codigoAnuncio}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    );

    return resposta.data;
  } catch (error) {
    tratarErroMercadoLivre(error);
  }
};

// Atualiza um anúncio existente no Mercado Livre. PUT /items/{id} aceita title, price,
// available_quantity, status e variations. ML exige enviar TODOS os ids de variação no array,
// senão as ausentes são removidas. Sucesso retorna {} com status 200.
export const atualizarAnuncioMercadoLivre = async (
  accessToken: string,
  codigoAnuncio: string,
  payload: Record<string, unknown>,
) => {
  try {
    const resposta = await axios.put(
      `${mercadoLivreApiUrl}/items/${codigoAnuncio}`,
      payload,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
      },
    );

    return resposta.data;
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

// Exclui de vez um item no Mercado Livre. A API não tem DELETE /items: a exclusão é um PUT com
// { deleted: "true" }, e só é aceita depois que o item já está com status "closed" — encerrar e
// excluir são duas chamadas separadas, nessa ordem. É irreversível.
//
// O 409 "item optimistic locking error" é esperado quando o encerramento ainda não terminou de
// propagar do lado do ML; a própria documentação manda esperar alguns segundos e repetir, então a
// retentativa acontece aqui e não vira erro para o usuário.
export const excluirAnuncioMercadoLivre = async (
  accessToken: string,
  codigoAnuncio: string,
): Promise<void> => {
  const TENTATIVAS = 3;
  const ESPERA_MS = 3000;

  for (let tentativa = 1; ; tentativa++) {
    try {
      await axios.put(
        `${mercadoLivreApiUrl}/items/${codigoAnuncio}`,
        { deleted: "true" },
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
        },
      );
      return;
    } catch (error) {
      const status = (error as AxiosError).response?.status;

      // Já não existe no ML (o próprio ML descarta itens encerrados depois de um tempo): o efeito
      // desejado está alcançado, não há o que excluir.
      if (status === 404) return;

      if (status === 409 && tentativa < TENTATIVAS) {
        await new Promise((resolver) => setTimeout(resolver, ESPERA_MS));
        continue;
      }

      return tratarErroMercadoLivre(error);
    }
  }
};

// Cria um anúncio novo no Mercado Livre (POST /items). Aceita os mesmos campos usados em
// atualizarAnuncioMercadoLivre mais os obrigatórios de criação (category_id, currency_id,
// buying_mode, condition, listing_type_id). Sucesso retorna o item completo, incluindo "id" (MLB),
// "permalink" e, se houver variações, "variations[].id" (usados para persistir localmente).
export const criarAnuncioMercadoLivre = async (
  accessToken: string,
  payload: Record<string, unknown>,
) => {
  try {
    const resposta = await axios.post(
      `${mercadoLivreApiUrl}/items`,
      payload,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
      },
    );

    return resposta.data;
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

// Tarifa real de venda, direto do ML: GET /sites/MLB/listing_prices?price=&listing_type_id=.
// Responde com sale_fee_amount já composto (percentual da categoria + parcela fixa por unidade),
// que é o que a conta local com percentual chumbado errava — o fixo pesa justamente nos itens
// baratos, onde a margem é mais apertada. category_id importa: o percentual varia por categoria.
export const buscarTarifaMercadoLivre = async (
  accessToken: string,
  preco: number,
  listingTypeId: string,
  categoryId?: string | null,
) => {
  try {
    const resposta = await axios.get(`${mercadoLivreApiUrl}/sites/MLB/listing_prices`, {
      params: {
        price: preco,
        listing_type_id: listingTypeId,
        ...(categoryId ? { category_id: categoryId } : {}),
      },
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    // Com listing_type_id o ML responde um objeto; sem ele, um array com todos os tipos.
    const dados = Array.isArray(resposta.data) ? resposta.data[0] : resposta.data;

    if (!dados || typeof dados.sale_fee_amount !== "number") {
      throw { status: 502, message: "Mercado Livre não retornou a tarifa de venda" };
    }

    return {
      tarifa: dados.sale_fee_amount as number,
      detalhes: dados.sale_fee_details ?? null,
    };
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

// Pergunta ao ML se o payload de criação passaria, sem criar nada (POST /items/validate). Responde
// 204 quando passaria; 400 traz a mesma lista de causas que um POST /items devolveria.
// Vale só para criação: não existe dry-run para PUT /items/{id} nem para mudança de status.
//
// Um 400 nem sempre é reprovação: o validate devolve 400 também quando todas as causas são
// "type": "warning" (atributo read-only ignorado, frete grátis obrigatório adicionado, conta sem
// modo de envio me1) — coisas que o POST /items aceitaria, apenas avisando. Verificado contra a
// conta em 28/08/2026. Tratar isso como erro reprovaria em homologação um anúncio que publicaria
// sem problema, então só as causas com "type": "error" derrubam a validação; as demais voltam como
// avisos para serem mostrados junto do "passaria".
export const validarAnuncioMercadoLivre = async (
  accessToken: string,
  payload: Record<string, unknown>,
): Promise<AvisoMercadoLivre[]> => {
  try {
    await axios.post(
      `${mercadoLivreApiUrl}/items/validate`,
      payload,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
      },
    );

    return [];
  } catch (error) {
    const dados = (error as AxiosError).response?.data as { cause?: unknown } | undefined;
    const causas = Array.isArray(dados?.cause) ? dados.cause : [];

    const somenteAvisos =
      causas.length > 0 &&
      causas.every((c) => (c as { type?: unknown })?.type === "warning");

    if (somenteAvisos) {
      console.warn("Validação do Mercado Livre com avisos:", JSON.stringify(dados));
      return causas
        .map(normalizarAviso)
        .filter((a): a is AvisoMercadoLivre => a !== null);
    }

    // Reprovação de verdade — mesmo formato de erro do POST /items.
    return tratarErroMercadoLivre(error);
  }
};

// Envia uma imagem ao Mercado Livre (POST /pictures/items/upload, multipart). Retorna o id da
// imagem e uma URL segura hospedada no ML, que pode ser usada como "source" no array pictures.
// A API do Mercado Livre não localiza mensagens de erro. Verificado contra a API em 24/08/2026
// com o token de produção: /pictures/items/upload responde SEMPRE em espanhol, com ou sem
// Accept-Language (pt-BR, pt_BR e até en-US devolvem o mesmo texto em espanhol), e /items/validate
// responde sempre em inglês. Não existe header, query param ou site_id que mude isso — a
// documentação oficial também não descreve nenhum, e o site de docs bloqueia acesso automatizado.
// Por isso a tradução das mensagens conhecidas é feita aqui, preservando os números que o ML
// calcula (ex.: as dimensões pós-corte da imagem). Mensagem desconhecida volta no original, para
// nunca esconder do usuário o motivo real da recusa.
const TRADUCOES_ERRO_ML: { padrao: RegExp; traduzir: (m: RegExpMatchArray) => string }[] = [
  {
    // Chave interna que o ML devolve em "message" quando o corpo não tem tudo o que a categoria
    // exige. Só cai aqui quando "cause" veio vazio — com causa, quem fala é ela, que é específica.
    padrao: /^body\.required_fields$/i,
    traduzir: () =>
      "O Mercado Livre recusou o anúncio por campos obrigatórios faltando, mas não informou quais. Verifique os atributos obrigatórios da categoria e se o anúncio tem ao menos uma imagem.",
  },
  {
    // "...La imagen subida, procesados los bordes blancos, tiene un tamaño de 474px x 474px"
    padrao: /m[íi]nimo\s+500\s+p[íi]xeles[\s\S]*?(\d+)\s*px\s*x\s*(\d+)\s*px/i,
    traduzir: (m) =>
      `A imagem precisa ter no mínimo 500px em um dos lados. O Mercado Livre remove as bordas brancas antes de medir (deixando 10% de margem), e depois desse corte a sua ficou com ${m[1]}px x ${m[2]}px. Envie em 1200 x 1200 com o produto preenchendo o quadro — esse tamanho também habilita o zoom no anúncio.`,
  },
  {
    padrao: /m[íi]nimo\s+500\s+p[íi]xeles/i,
    traduzir: () =>
      "A imagem precisa ter no mínimo 500px em um dos lados, medidos depois que o Mercado Livre remove as bordas brancas. Envie em 1200 x 1200 com o produto preenchendo o quadro.",
  },
];

export const traduzirMensagemErroML = (mensagem: unknown): string | null => {
  if (typeof mensagem !== "string" || !mensagem.trim()) return null;

  for (const { padrao, traduzir } of TRADUCOES_ERRO_ML) {
    const encontrado = mensagem.match(padrao);
    if (encontrado) return traduzir(encontrado);
  }

  return null;
};

// ==================== AVISOS (WARNINGS) DO MERCADO LIVRE ====================
//
// Um PUT /items pode responder 200 OK e mesmo assim não ter aplicado tudo o que foi enviado. O caso
// documentado é a automação de preços: desde 18/03/2026, quando o anúncio tem automação ativa e a
// requisição manda "price" junto de outros campos, o ML responde 200, IGNORA o preço e devolve um
// warning avisando. Se "price" for o único campo da requisição a resposta é 400 — situação em que
// este código não cai, porque price e available_quantity sempre viajam juntos (ver editarAnuncio).
//
// Ignorar esses avisos faz o banco local divergir do ML em silêncio: gravaríamos um preço que o ML
// nunca aceitou, e o financeiro calcularia lucro em cima dele. Ver
// documentação/referencias-api-mercado-livre/regras-e-uso-da-api.md.
//
// O formato do array de warnings não é documentado de forma estável, então a leitura é tolerante:
// aceita string solta ou objeto com message/text/cause, tanto em "warnings" quanto em "warning".
// O que não for reconhecido vira JSON, para nunca engolir um aviso por não saber lê-lo.

export type AvisoMercadoLivre = { codigo: string | null; mensagem: string };

const normalizarAviso = (bruto: unknown): AvisoMercadoLivre | null => {
  if (typeof bruto === "string") {
    return bruto.trim() ? { codigo: null, mensagem: bruto.trim() } : null;
  }

  if (bruto && typeof bruto === "object") {
    const obj = bruto as Record<string, unknown>;
    const texto = [obj.message, obj.text, obj.cause, obj.description].find(
      (v): v is string => typeof v === "string" && v.trim() !== "",
    );
    const codigo = typeof obj.code === "string" ? obj.code : null;
    return { codigo, mensagem: texto ?? JSON.stringify(bruto) };
  }

  return null;
};

// Avisos que o ML devolve, a conta nunca vai deixar de receber, e que não pedem nada de quem está
// usando o sistema. Mostrá-los só ensina o usuário a ignorar toast — e aí ele ignora também o que
// importa (preço recusado, item não atualizado).
//
// "User has not mode me1": me1 é o Mercado Envios 1, em que o vendedor usa a própria conta de
// transportadora. A Modamym não tem essa modalidade habilitada e não pretende ter, então o ML
// repete o aviso a cada reativação de anúncio — o envio segue no modo que a conta tem, e não há
// decisão a tomar. Aparece ao despausar porque o ML só reavalia o envio quando o item volta a
// ficar ativo.
const AVISOS_ML_IGNORADOS = [/user has not mode me1/i];

const avisoRelevante = (aviso: AvisoMercadoLivre): boolean =>
  !AVISOS_ML_IGNORADOS.some((padrao) => padrao.test(`${aviso.codigo ?? ""} ${aviso.mensagem}`));

export const extrairAvisosMercadoLivre = (resposta: unknown): AvisoMercadoLivre[] => {
  if (!resposta || typeof resposta !== "object") return [];

  const obj = resposta as Record<string, unknown>;
  const brutos = [obj.warnings, obj.warning].flatMap((v) =>
    Array.isArray(v) ? v : v === undefined || v === null ? [] : [v],
  );

  return brutos
    .map(normalizarAviso)
    .filter((a): a is AvisoMercadoLivre => a !== null)
    .filter(avisoRelevante);
};

// Qualquer aviso que mencione preço é tratado como "o preço não foi aplicado". A checagem é
// deliberadamente ampla: errar para o lado de desconfiar do preço enviado só custa uma mensagem a
// mais ao usuário, enquanto deixar passar grava no banco um valor que o ML recusou.
export const isAvisoDePrecoNaoAplicado = (aviso: AvisoMercadoLivre): boolean =>
  /price|precio|pre[çc]o/i.test(`${aviso.codigo ?? ""} ${aviso.mensagem}`);

// Limites do ML: até 10MB, JPG/JPEG/PNG, mínimo 500x500px.
export const enviarImagemMercadoLivre = async (
  accessToken: string,
  buffer: Buffer,
  nomeArquivo: string,
  tipoMime: string,
): Promise<{ id: string; url: string }> => {
  const formulario = new FormData();
  formulario.append("file", new Blob([new Uint8Array(buffer)], { type: tipoMime }), nomeArquivo);

  const resposta = await fetch(`${mercadoLivreApiUrl}/pictures/items/upload`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: formulario,
  });

  if (!resposta.ok) {
    // JSON, não texto puro: mantém o mesmo formato de `details` usado por tratarErroMercadoLivre,
    // que o frontend já sabe ler (data.details?.message) para mostrar o motivo real ao usuário.
    const detalhes = (await resposta.json().catch(() => undefined)) as { message?: string } | undefined;
    const traduzida = traduzirMensagemErroML(detalhes?.message);

    const erro: ErroMercadoLivre = {
      status: resposta.status,
      message: traduzida ?? "Erro ao enviar imagem ao Mercado Livre",
      // Sobrescreve a mensagem em espanhol do ML pela tradução: é este campo que o frontend mostra.
      details: traduzida && detalhes ? { ...detalhes, message: traduzida } : detalhes,
    };
    throw erro;
  }

  const dados = (await resposta.json()) as {
    id: string;
    variations?: { url?: string; secure_url?: string }[];
  };

  const variacao = dados.variations?.[0];
  const url = variacao?.secure_url || variacao?.url || "";

  return { id: dados.id, url };
};

// A árvore inteira de categorias do site MLB num arquivo só (JSON comprimido em gzip, ~1,5 MB,
// ~12 mil nós), usada pela busca por nome de categoria — ver utils/arvoreCategoriasML.ts.
// Substituiu a varredura nó a nó (/sites/MLB/categories + /categories/{id} por filho), que fazia
// uma requisição por nó e levava minutos na primeira busca depois de cada reinício do backend.
// O ML serve o gzip como application/json sem Content-Encoding, então a descompressão é manual.
// O Authorization vai junto porque o /sites/MLB/categories, documentado como público, já foi
// bloqueado pelo PolicyAgent do ML (403) sem ele.
export const buscarArvoreCompletaCategoriasMercadoLivre = async (
  accessToken: string,
): Promise<Record<string, NoArvoreCategoriaMercadoLivre>> => {
  try {
    const resposta = await axios.get<ArrayBuffer>(`${mercadoLivreApiUrl}/sites/MLB/categories/all`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      responseType: "arraybuffer",
      timeout: 60_000,
    });

    const bruto = Buffer.from(resposta.data);
    const ehGzip = bruto[0] === 0x1f && bruto[1] === 0x8b;
    return JSON.parse((ehGzip ? gunzipSync(bruto) : bruto).toString("utf8"));
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

// Busca uma categoria do ML pelo id — usado só pra exibir o nome de uma categoria já vinculada
// (codigo_categoria_ml) ao abrir a tela de edição.
export const buscarCategoriaMercadoLivrePorId = async (
  accessToken: string,
  idCategoriaMl: string,
): Promise<{ id: string; name: string }> => {
  try {
    const resposta = await axios.get(`${mercadoLivreApiUrl}/categories/${idCategoriaMl}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    return resposta.data;
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

// Busca os atributos aceitos por uma categoria do ML (obrigatoriedade, se permite variação e,
// para atributos do tipo "list", os valores possíveis) — usado para importar atributos reais do
// ML em vez de depender só do que foi digitado manualmente na categoria local.
export const buscarAtributosCategoriaMercadoLivre = async (
  accessToken: string,
  codigoCategoriaMl: string,
): Promise<AtributoCategoriaMercadoLivre[]> => {
  try {
    const resposta = await axios.get<AtributoCategoriaMercadoLivre[]>(
      `${mercadoLivreApiUrl}/categories/${codigoCategoriaMl}/attributes`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    );

    return resposta.data;
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

// ==================== TABELA DE MEDIDAS (GUIA DE TAMANHOS) ====================
//
// Categoria de moda ("vertical": "apparel", com o atributo SIZE_GRID_ID na ficha) não publica sem
// apontar para uma tabela de medidas da conta: SIZE_GRID_ID no item e SIZE_GRID_ROW_ID na linha do
// tamanho. Sem eles o ML responde 400 missing.fashion_grid.grid_id.values / grid_row_id.values —
// verificado com POST /items/validate na conta em 09/09/2026. Ver seção 12 da referência do ML.

// Domínio de catálogo da categoria (ex.: "MLB-PANTS"), que é a chave da tabela de medidas — a
// grade não é por categoria, é por domínio, e o mesmo domínio serve várias categorias.
export const buscarDominioCategoriaMercadoLivre = async (
  accessToken: string,
  codigoCategoriaMl: string,
): Promise<string | null> => {
  try {
    const resposta = await axios.get(`${mercadoLivreApiUrl}/categories/${codigoCategoriaMl}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    return (resposta.data?.settings?.catalog_domain as string | undefined) ?? null;
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

// Grades de tamanho que a conta já tem para um domínio. Três detalhes que a API cobra e não
// perdoa, todos confirmados contra a conta real:
//   - domain_id vai SEM o prefixo do site ("PANTS", não "MLB-PANTS"); com prefixo o ML responde
//     400 chart_not_available_for_invalid_domain, porque concatena o site de novo;
//   - os filtros são obrigatórios e são exatamente os atributos com tag grid_filter da categoria
//     (em Calças: BRAND e GENDER). Faltando um, 400 filters_validation_error;
//   - lista vazia não é erro: significa que a conta ainda não criou grade para esse filtro.
export const buscarGradesMercadoLivre = async (
  accessToken: string,
  parametros: {
    dominio: string;
    siteId?: string;
    sellerId: number;
    filtros: { id: string; valor: string }[];
  },
): Promise<GradeMercadoLivre[]> => {
  const siteId = parametros.siteId ?? "MLB";
  const dominioSemPrefixo = parametros.dominio.replace(new RegExp(`^${siteId}-`), "");

  try {
    const resposta = await axios.post(
      `${mercadoLivreApiUrl}/catalog/charts/search`,
      {
        domain_id: dominioSemPrefixo,
        site_id: siteId,
        seller_id: parametros.sellerId,
        attributes: parametros.filtros.map((f) => ({ id: f.id, values: [{ name: f.valor }] })),
      },
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
      },
    );

    return (resposta.data?.charts ?? []) as GradeMercadoLivre[];
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

// Ficha técnica da tabela de medidas do domínio: diz quais colunas a grade tem (tamanho da
// etiqueta, contorno do quadril, comprimento...), quais são obrigatórias e quais valores o filtro
// aceita. É um POST porque a ficha depende do atributo com tag grid_template_required (em roupa, o
// gênero) — a mesma consulta com "Feminino" e "Masculino" pode devolver colunas diferentes.
//
// O corpo tem de usar "value_name"; com "values": [{ "name": ... }] o ML responde 200 com {} —
// silenciosamente vazio, sem erro. Verificado na conta em 09/09/2026.
export const buscarFichaGradeMercadoLivre = async (
  accessToken: string,
  dominio: string,
  atributosTemplate: { id: string; value_name: string }[],
): Promise<unknown> => {
  try {
    const resposta = await axios.post(
      `${mercadoLivreApiUrl}/domains/${dominio}/technical_specs?section=grids`,
      { attributes: atributosTemplate },
      { headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" } },
    );

    return resposta.data;
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

// Cria uma tabela de medidas na conta do vendedor. Não há edição de linha nem exclusão de tabela na
// API do ML: dá para acrescentar linha (POST /catalog/charts/{id}/rows) e nada mais. Por isso a
// tela avisa antes de gravar.
export const criarGradeMercadoLivre = async (
  accessToken: string,
  payload: Record<string, unknown>,
): Promise<GradeMercadoLivre> => {
  try {
    const resposta = await axios.post(`${mercadoLivreApiUrl}/catalog/charts`, payload, {
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    });

    return resposta.data as GradeMercadoLivre;
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

// Exclui uma tabela de medidas. A API responde 200 na hora, mas a remoção é assíncrona: o ML
// primeiro confere se a tabela não está vinculada a algum anúncio — a resposta traz esse aviso, e
// a tabela some da busca ficando com chart_status "INACTIVE" (o GET direto continua devolvendo).
// Se depois de 24h ela ainda aparecer, é porque algum anúncio a usa. Verificado em 09/09/2026 —
// DELETE e PUT existem, embora a página "Gerenciar tabela de medidas" da doc só descreva criar.
export const excluirGradeMercadoLivre = async (
  accessToken: string,
  codigoGrade: string,
): Promise<{ message?: string }> => {
  try {
    const resposta = await axios.delete(`${mercadoLivreApiUrl}/catalog/charts/${codigoGrade}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    return (resposta.data ?? {}) as { message?: string };
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

// Uma grade específica, com todas as linhas. Usada na publicação para validar a linha escolhida e
// para descobrir sozinho qual linha corresponde ao tamanho do produto.
export const buscarGradeMercadoLivrePorId = async (
  accessToken: string,
  codigoGrade: string,
): Promise<GradeMercadoLivre> => {
  try {
    const resposta = await axios.get(`${mercadoLivreApiUrl}/catalog/charts/${codigoGrade}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    return resposta.data as GradeMercadoLivre;
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

// Busca a descrição (texto puro) de um anúncio. Endpoint separado: GET /items/{id}/description.
// Retorna "" quando o anúncio não tem descrição (ML responde 404 nesse caso).
export const buscarDescricaoMercadoLivre = async (
  accessToken: string,
  codigoAnuncio: string,
): Promise<string> => {
  try {
    const resposta = await axios.get<{ plain_text?: string; text?: string }>(
      `${mercadoLivreApiUrl}/items/${codigoAnuncio}/description`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    return resposta.data?.plain_text || resposta.data?.text || "";
  } catch (error) {
    if ((error as AxiosError).response?.status === 404) return "";
    return tratarErroMercadoLivre(error);
  }
};

// Atualiza a descrição de um anúncio. Endpoint separado: PUT /items/{id}/description.
export const atualizarDescricaoMercadoLivre = async (
  accessToken: string,
  codigoAnuncio: string,
  textoSimples: string,
) => {
  try {
    const resposta = await axios.put(
      `${mercadoLivreApiUrl}/items/${codigoAnuncio}/description`,
      { plain_text: textoSimples },
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
      },
    );

    return resposta.data;
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

// Busca detalhes de múltiplos anúncios de uma vez (limite de 20 por chamada na API do ML).
export const buscarAnunciosEmLoteMercadoLivre = async (
  accessToken: string,
  codigos: string[],
): Promise<AnuncioML[]> => {
  if (codigos.length === 0) return [];

  try {
    // Sem "attributes" o multiget devolve um conjunto reduzido de campos e NÃO traz "variations",
    // fazendo anúncios com variação serem tratados como item único. include_attributes=all garante
    // os nomes dos atributos das variações (attribute_combinations).
    //
    // family_id/family_name/user_product_id identificam anúncios que são variações (tamanho/cor)
    // do MESMO produto publicadas como MLBs separados — o ML não usa "variations" nesse caso, só
    // agrupa pelo family_id. "attributes" traz SIZE/COLOR de cada membro para nomear a variação.
    const resposta = await axios.get(`${mercadoLivreApiUrl}/items`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      params: {
        ids: codigos.join(","),
        attributes: "id,title,price,available_quantity,sold_quantity,status,sub_status,listing_type_id,permalink,thumbnail,category_id,variations,family_id,family_name,user_product_id,catalog_product_id,attributes,pictures",
        include_attributes: "all",
      },
    });

    const resultados: { code: number; body: AnuncioML }[] = resposta.data;
    return resultados.filter((r) => r.code === 200).map((r) => r.body);
  } catch (error) {
    return tratarErroMercadoLivre(error);
  }
};

export type AnuncioML = {
  id: string;
  title: string;
  price: number;
  available_quantity: number;
  // Quantidade já vendida no ML. Uma vez > 0, o ML passa a rejeitar alteração de título
  // (title), condition e buying_mode via PUT /items/{id} — ver anuncioPossuiVenda em services/anuncios.ts.
  sold_quantity?: number;
  status: string;
  // Detalhamento do status. Um item excluído pelo vendedor continua sendo devolvido pelo GET como
  // status "closed" com "deleted" aqui dentro — é a única forma de distinguir um anúncio apenas
  // encerrado de um que já foi apagado no ML (ver removerAnuncioExcluidoNoML em services/anuncios.ts).
  sub_status?: string[];
  listing_type_id: string;
  permalink: string;
  thumbnail: string;
  variations: { id: number; attribute_combinations: { name: string; value_name: string }[]; price: number; available_quantity: number; sold_quantity?: number; attribute_combinations_as_string?: string }[];
  category_id: string;
  description?: { plain_text?: string };
  // Agrupamento de variações publicadas como MLBs separados (ver buscarAnunciosEmLoteMercadoLivre).
  family_id?: number | string | null;
  family_name?: string | null;
  user_product_id?: string | null;
  // Produto de catálogo do ML; membros de uma mesma família que o compartilham (sem SIZE/COLOR
  // distintos) são duplicações/republicações do mesmo produto, não variações.
  catalog_product_id?: string | null;
  // Atributos do anúncio (SIZE, COLOR, MAIN_COLOR, ...) usados para nomear cada variação.
  attributes?: { id: string; name?: string; value_name: string | null }[];
  // Galeria completa do anúncio (não só a capa). secure_url é a URL HTTPS em tamanho cheio.
  pictures?: { id?: string; url?: string; secure_url?: string }[];
};
