import { buscarArvoreCompletaCategoriasMercadoLivre, obterTokenAcessoMercadoLivre } from "./mercadoLivre.js";

// Busca por nome de categoria de verdade (não por predição de título de anúncio, que é o que faz
// o endpoint /sites/MLB/domain_discovery/search — usado antes aqui e trocado por isso porque
// termos curtos como "roupa" ou "perfume" acertavam domínios de nicho em vez da categoria principal).
// A árvore do site MLB vem inteira de /sites/MLB/categories/all (um download só); guardamos em
// memória só as folhas (as categorias postáveis) e refazemos a busca localmente por nome.

type NoFolhaCategoriaML = { id: string; name: string; caminho: string };

let cacheArvore: NoFolhaCategoriaML[] | null = null;
let cacheCarregadaEm = 0;
let carregamentoEmAndamento: Promise<NoFolhaCategoriaML[]> | null = null;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const normalizar = (texto: string) => texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

async function carregarArvoreCategorias(accessToken: string): Promise<NoFolhaCategoriaML[]> {
  const nos = await buscarArvoreCompletaCategoriasMercadoLivre(accessToken);

  return Object.values(nos)
    .filter((no) => !no.children_categories?.length)
    .map((no) => ({
      id: no.id,
      name: no.name,
      caminho: (no.path_from_root ?? [{ id: no.id, name: no.name }]).map((p) => p.name).join(" > "),
    }));
}

async function obterArvoreCategorias(accessToken: string): Promise<NoFolhaCategoriaML[]> {
  const agora = Date.now();
  if (cacheArvore && agora - cacheCarregadaEm < CACHE_TTL_MS) return cacheArvore;
  if (carregamentoEmAndamento) return carregamentoEmAndamento;

  carregamentoEmAndamento = carregarArvoreCategorias(accessToken)
    .then((arvore) => {
      cacheArvore = arvore;
      cacheCarregadaEm = Date.now();
      return arvore;
    })
    .finally(() => {
      carregamentoEmAndamento = null;
    });

  return carregamentoEmAndamento;
}

export async function buscarCategoriasPorNomeML(
  accessToken: string,
  termo: string,
): Promise<{ category_id: string; category_name: string; domain_name?: string }[]> {
  const termoNormalizado = normalizar(termo.trim());
  if (!termoNormalizado) return [];

  const arvore = await obterArvoreCategorias(accessToken);

  const pontuar = (no: NoFolhaCategoriaML): number => {
    const nomeNormalizado = normalizar(no.name);
    if (nomeNormalizado === termoNormalizado) return 0;
    if (nomeNormalizado.startsWith(termoNormalizado)) return 1;
    if (nomeNormalizado.includes(termoNormalizado)) return 2;
    return -1;
  };

  return arvore
    .map((no) => ({ no, pontuacao: pontuar(no) }))
    .filter((x) => x.pontuacao >= 0)
    .sort((a, b) => a.pontuacao - b.pontuacao || a.no.caminho.split(" > ").length - b.no.caminho.split(" > ").length)
    .slice(0, 8)
    .map((x) => ({ category_id: x.no.id, category_name: x.no.name, domain_name: x.no.caminho }));
}

// Chamado ao subir o servidor: carrega a árvore em segundo plano para a primeira busca da tela de
// categorias não pagar o download. Sem Mercado Livre conectado não há o que carregar, e a busca
// tenta de novo quando for usada.
export function aquecerArvoreCategoriasML(): void {
  obterTokenAcessoMercadoLivre()
    .then((token) => obterArvoreCategorias(token))
    .then((arvore) => console.log(`Árvore de categorias do Mercado Livre carregada (${arvore.length} categorias).`))
    .catch(() => { /* sem conexão com o ML ainda; a busca carrega sob demanda */ });
}
