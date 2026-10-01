import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { UploadSimple, Star, CaretLeft, CaretRight, Trash, ArrowClockwise, ArrowLeft, ArrowRight, Package, Ruler } from "@phosphor-icons/react";

import { Button } from "@/components/ui/button";
import { OpcaoCombobox } from "@/components/OpcaoCombobox";
import AnaliseFinanceira, { type ItemAnalise } from "./AnaliseFinanceira";
import { useAnuncioContext } from "@/Context/AdsContext";
import { chaveAtributo, chaveCusto, chaveEmbalagem, useAutoSalvarDadosProduto } from "@/hooks/useAutoSalvarDadosProduto";
import { useUnsavedChanges } from "@/Context/UnsavedChangesContext";
import type { AtributoProdutoMLModel, CriacaoAnuncioModel, SituacaoGradeModel } from "@/model/anuncioModel";
import type { AtributoOpcaoModel } from "@/model/categoriaModel";

// Medidas da embalagem: colunas do produto, não atributos da categoria — o pacote é do produto
// físico. O Mercado Livre as exige só em parte das categorias (o fluxo do Mercado Envios que pede
// dimensão), então nada aqui bloqueia; quem cobra é a validação do anúncio no ML.
const CAMPOS_EMBALAGEM = [
  { campo: "altura_embalagem_produto", rotulo: "Altura", unidade: "cm" },
  { campo: "largura_embalagem_produto", rotulo: "Largura", unidade: "cm" },
  { campo: "comprimento_embalagem_produto", rotulo: "Comprimento", unidade: "cm" },
  { campo: "peso_embalagem_produto", rotulo: "Peso", unidade: "g" },
] as const;

type CampoEmbalagem = (typeof CAMPOS_EMBALAGEM)[number]["campo"];

// Atributo do ML que a linha da tabela de medidas usa como tamanho da etiqueta — é por ele que a
// linha certa de cada variação é escolhida sozinha.
const ATRIBUTO_TAMANHO_ML = "SIZE";

const medidasDoProduto = (produto: Partial<Record<CampoEmbalagem, number | null>> | undefined) =>
  Object.fromEntries(
    CAMPOS_EMBALAGEM.map(({ campo }) => [campo, produto?.[campo] == null ? "" : String(produto[campo])]),
  ) as Record<CampoEmbalagem, string>;

const MAX_IMAGEM_BYTES = 10 * 1024 * 1024;
const TIPOS_IMAGEM = ["image/jpeg", "image/png"];

type AtributoCategoria = {
  id_atributo: number;
  nome_atributo: string;
  codigo_atributo_ml: string | null;
  // Unidade padrão do ML para atributos number_unit (UNIT_VOLUME, WEIGHT...), gravada na
  // importação dos atributos da categoria a partir do default_unit. Null nos demais tipos.
  nome_unidade: string | null;
  // Valores da lista do ML (value_type "list"), importados junto com a categoria.
  // Vazio quando o atributo é texto ou número livre.
  opcoes: AtributoOpcaoModel[];
  obrigatorio_categoria_atributo: boolean | number;
  variante_categoria_atributo: boolean | number;
};

// Quem escreve a unidade no valor enviado ao ML é o backend (formatarValorAtributoML, em
// services/anuncios.ts), que só a acrescenta se ainda não estiver lá. O campo aqui guarda apenas o
// número — mas valores antigos podem ter sido digitados com a unidade junto, e devolvê-los assim
// deixaria o usuário editando "100 mL" num campo que promete só o número. Tira a unidade na
// exibição e na gravação, para que os dois lados concordem sobre quem a escreve.
function semUnidade(valor: string, nomeUnidade: string | null): string {
  if (!nomeUnidade) return valor;
  const limpo = valor.trim();
  if (!limpo.toLowerCase().endsWith(nomeUnidade.toLowerCase())) return valor;
  return limpo.slice(0, limpo.length - nomeUnidade.length).trim();
}

function fmt(n: number) {
  return "R$ " + n.toFixed(2).replace(".", ",");
}

// Galeria de imagens já hospedadas no ML. Extraída em componente porque a família precisa de uma
// galeria por variação além da comum do anúncio — no modelo User Products cada variação é um
// anúncio próprio, com fotos próprias, e repetir a mesma foto em todas fazia quem escolhia "Azul"
// ver a peça vermelha.
type GaleriaProps = {
  imagens: string[];
  setImagens: React.Dispatch<React.SetStateAction<string[]>>;
  enviar: (arquivo: File) => Promise<{ id: string; url: string }>;
  aoAlterar: () => void;
  vazio: string;
  compacta?: boolean;
};

function GaleriaImagens({ imagens, setImagens, enviar, aoAlterar, vazio, compacta }: GaleriaProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [enviando, setEnviando] = useState(false);

  async function adicionar(arquivos: FileList | null) {
    if (!arquivos || arquivos.length === 0) return;
    setEnviando(true);
    try {
      for (const arquivo of Array.from(arquivos)) {
        if (!TIPOS_IMAGEM.includes(arquivo.type)) {
          toast.error(`"${arquivo.name}": use JPG, JPEG ou PNG.`);
          continue;
        }
        if (arquivo.size > MAX_IMAGEM_BYTES) {
          toast.error(`"${arquivo.name}": máximo 10MB.`);
          continue;
        }
        const { url } = await enviar(arquivo);
        setImagens((prev) => [...prev, url]);
        aoAlterar();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao enviar imagem.");
    } finally {
      setEnviando(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  function mover(indice: number, direcao: -1 | 1) {
    setImagens((prev) => {
      const destino = indice + direcao;
      if (destino < 0 || destino >= prev.length) return prev;
      const copia = [...prev];
      [copia[indice], copia[destino]] = [copia[destino], copia[indice]];
      return copia;
    });
    aoAlterar();
  }

  function definirCapa(indice: number) {
    setImagens((prev) => {
      const copia = [...prev];
      const [img] = copia.splice(indice, 1);
      copia.unshift(img);
      return copia;
    });
    aoAlterar();
  }

  function remover(indice: number) {
    setImagens((prev) => prev.filter((_, i) => i !== indice));
    aoAlterar();
  }

  return (
    <>
      <div className="flex items-center justify-end mb-2">
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png"
          multiple
          className="hidden"
          onChange={(e) => adicionar(e.target.files)}
        />
        <button
          type="button"
          disabled={enviando}
          onClick={() => inputRef.current?.click()}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline disabled:opacity-50"
        >
          {enviando ? <ArrowClockwise size={14} className="animate-spin" /> : <UploadSimple size={14} />}
          {enviando ? "Enviando..." : "Adicionar"}
        </button>
      </div>

      {imagens.length === 0 ? (
        <div className={`flex flex-col items-center gap-2 text-muted-foreground border border-dashed border-border rounded-lg ${compacta ? "py-4" : "py-8"}`}>
          <Package className="h-5 w-5" />
          <span className="text-sm text-center px-3">{vazio}</span>
        </div>
      ) : (
        <div className={`grid gap-3 ${compacta ? "grid-cols-4 sm:grid-cols-6" : "grid-cols-3 sm:grid-cols-4 md:grid-cols-5"}`}>
          {imagens.map((url, i) => (
            <div key={url} className={`group relative aspect-square rounded-lg overflow-hidden border ${i === 0 ? "border-primary ring-1 ring-primary" : "border-border"}`}>
              <img src={url} alt={`Imagem ${i + 1}`} className="h-full w-full object-cover" loading="lazy" />
              {i === 0 && (
                <span className="absolute top-1 left-1 flex items-center gap-1 rounded bg-primary/90 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  <Star size={10} weight="fill" /> Capa
                </span>
              )}
              <div className="absolute inset-0 flex flex-col justify-between p-1 opacity-0 group-hover:opacity-100 transition-opacity bg-black/30">
                <div className="flex justify-end">
                  <button type="button" onClick={() => remover(i)} title="Remover" className="p-1 rounded bg-card/90 text-destructive hover:bg-card">
                    <Trash size={13} />
                  </button>
                </div>
                <div className="flex items-center justify-between gap-1">
                  <button type="button" onClick={() => mover(i, -1)} disabled={i === 0} title="Mover para trás" className="p-1 rounded bg-card/90 text-foreground hover:bg-card disabled:opacity-30">
                    <CaretLeft size={13} />
                  </button>
                  {i !== 0 && (
                    <button type="button" onClick={() => definirCapa(i)} title="Definir como capa" className="p-1 rounded bg-card/90 text-primary hover:bg-card">
                      <Star size={13} />
                    </button>
                  )}
                  <button type="button" onClick={() => mover(i, 1)} disabled={i === imagens.length - 1} title="Mover para frente" className="p-1 rounded bg-card/90 text-foreground hover:bg-card disabled:opacity-30">
                    <CaretRight size={13} />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

const Configurar = () => {
  const { selecaoCriacao, setCurrentStep, setDadosCriacao, enviarImagemAnuncio, validarAnuncio } = useAnuncioContext();
  const { setDirty } = useUnsavedChanges();

  const nome = selecaoCriacao?.tipo === "produto" ? selecaoCriacao.produto.nome_produto : selecaoCriacao?.familia.familia.nome_familia ?? "";
  const idCategoria = selecaoCriacao?.tipo === "produto"
    ? selecaoCriacao.produto.id_categoria
    : selecaoCriacao?.familia.produtos[0]?.id_categoria;

  const [titulo, setTitulo] = useState(nome.slice(0, 60));
  const [descricao, setDescricao] = useState("");
  const [tipoAnuncio, setTipoAnuncio] = useState<"classico" | "premium">("classico");
  const [imagens, setImagens] = useState<string[]>([]);
  // Fotos exclusivas de cada variação (id_produto -> urls). Vazio = a variação herda as comuns
  // acima, que é o certo quando a variação é só de tamanho e a peça fotografada é a mesma.
  const [imagensProduto, setImagensProduto] = useState<Record<number, string[]>>({});

  // Produto único
  const [preco, setPreco] = useState("");
  const [quantidade, setQuantidade] = useState(
    selecaoCriacao?.tipo === "produto" ? selecaoCriacao.produto.quantidade_produto : 0,
  );

  // Família: preço/quantidade por membro
  const [itensFamilia, setItensFamilia] = useState<Record<number, { preco: string; quantidade: number }>>(
    selecaoCriacao?.tipo === "familia"
      ? Object.fromEntries(selecaoCriacao.familia.produtos.map((p) => [p.id_produto, { preco: "", quantidade: p.quantidade_produto }]))
      : {},
  );

  const [atributosCategoria, setAtributosCategoria] = useState<AtributoCategoria[] | null>(null);
  const [nomeCategoria, setNomeCategoria] = useState("");
  const [carregandoCategoria, setCarregandoCategoria] = useState(true);

  // Tabela de medidas (guia de tamanhos). Em categoria de moda o Mercado Livre recusa a publicação
  // sem ela — e não é um valor digitável: é uma tabela criada na conta, que o backend lista aqui.
  // Fora de moda o backend responde exige_grade:false e nada disto aparece.
  const [situacaoGrade, setSituacaoGrade] = useState<SituacaoGradeModel | null>(null);
  const [carregandoGrades, setCarregandoGrades] = useState(false);
  // Só o que o usuário escolheu à mão: a tabela usada e a linha de cada variação são derivadas
  // disto na renderização (uma tabela só = seleção automática; linha = tamanho do produto), sem
  // estado espelhado que precisaria ser sincronizado a cada recarga da lista.
  const [gradeEscolhida, setGradeEscolhida] = useState("");
  // Validação no ML antes de avançar: enquanto roda, o botão não pode disparar de novo.
  const [validando, setValidando] = useState(false);
  const [linhasEscolhidas, setLinhasEscolhidas] = useState<Record<number, string>>({});


  // Edição ao vivo dos dados do produto (id_produto -> id_atributo -> valor) e do custo unitário.
  // O payload que vai ao ML é montado no backend a partir do produto, então ajustar aqui exige
  // gravar no produto: a gravação é automática (useAutoSalvarDadosProduto), campo a campo.
  // A família já chega com os atributos de cada membro; o produto único é semeado quando o fetch
  // abaixo responde.
  const [valoresAtributos, setValoresAtributos] = useState<Record<number, Record<number, string>>>(() =>
    selecaoCriacao?.tipo === "familia"
      ? Object.fromEntries(
          selecaoCriacao.familia.produtos.map((p) => [
            p.id_produto,
            Object.fromEntries(p.atributos.map((a) => [a.id_atributo, a.valor ?? ""])),
          ]),
        )
      : {},
  );
  // Medidas da embalagem por produto (texto, como digitado). O Mercado Envios as pede na publicação
  // em parte das categorias; são do produto físico, então ficam no cadastro dele e não em atributo
  // de categoria — e como todo o resto deste cartão, gravam sozinhas.
  // Medidas da embalagem por produto (texto, como digitado). São do produto físico, então moram no
  // cadastro dele e não em atributo de categoria — e, como o resto deste cartão, gravam sozinhas.
  const [embalagens, setEmbalagens] = useState<Record<number, Record<CampoEmbalagem, string>>>(() =>
    selecaoCriacao?.tipo === "familia"
      ? Object.fromEntries(selecaoCriacao.familia.produtos.map((p) => [p.id_produto, medidasDoProduto(p)]))
      : {},
  );
  const [custos, setCustos] = useState<Record<number, string>>(() =>
    selecaoCriacao?.tipo === "familia"
      ? Object.fromEntries(selecaoCriacao.familia.produtos.map((p) => [p.id_produto, String(p.custo_produto ?? "")]))
      : {},
  );
  // Um valor digitado fora da lista vira opção do atributo local no backend. Marcar aqui e reler a
  // categoria depois da gravação faz a opção aparecer nas sugestões dos outros produtos da família
  // sem recarregar a tela. Atributo do ML tem lista fechada e não gera opção nova, então não conta.
  const recarregarOpcoes = useRef(false);
  // Marca que um atributo que filtra as tabelas de medidas (Marca, Gênero...) foi editado: a lista
  // de tabelas depende deles, então precisa ser buscada de novo depois que o valor grava.
  const recarregarGrades = useRef(false);

  const idsProdutos = selecaoCriacao?.tipo === "produto"
    ? [selecaoCriacao.produto.id_produto]
    : selecaoCriacao?.familia.produtos.map((p) => p.id_produto) ?? [];
  const chaveProdutos = idsProdutos.join(",");

  const { status: statusSalvamento, agendar, descarregar } = useAutoSalvarDadosProduto(async () => {
    if (recarregarGrades.current) {
      recarregarGrades.current = false;
      carregarGrades();
    }
    if (!recarregarOpcoes.current || !idCategoria) return;
    recarregarOpcoes.current = false;
    try {
      const res = await fetch(`/api/categorias/${idCategoria}`, { credentials: "include" });
      const data = await res.json();
      if (res.ok) setAtributosCategoria(data.atributos ?? []);
    } catch {
      // sugestões seguem com a lista anterior — o valor já foi gravado no produto
    }
  });

  // Pergunta ao backend se esta categoria usa guia de tamanhos e, se usar, quais tabelas a conta já
  // tem para a Marca/Gênero destes produtos. Um erro aqui não trava a tela: a publicação ainda
  // valida no ML, e a mensagem de lá diz o mesmo.
  async function carregarGrades() {
    if (!chaveProdutos) return;
    setCarregandoGrades(true);
    try {
      const res = await fetch(`/api/anuncios/grades?ids=${chaveProdutos}`, { credentials: "include" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao carregar as tabelas de medidas.");
      setSituacaoGrade(data as SituacaoGradeModel);
    } catch (err) {
      setSituacaoGrade(null);
      toast.error(err instanceof Error ? err.message : "Erro ao carregar as tabelas de medidas.");
    } finally {
      setCarregandoGrades(false);
    }
  }

  useEffect(() => {
    if (!idCategoria) return;
    (async () => {
      setCarregandoCategoria(true);
      try {
        const res = await fetch(`/api/categorias/${idCategoria}`, { credentials: "include" });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Erro ao carregar categoria.");
        setAtributosCategoria(data.atributos ?? []);
        setNomeCategoria(data.categoria?.nome_categoria ?? "");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Erro ao carregar atributos da categoria.");
      } finally {
        setCarregandoCategoria(false);
      }
    })();
  }, [idCategoria]);

  useEffect(() => {
    if (selecaoCriacao?.tipo !== "produto") return;
    const idProduto = selecaoCriacao.produto.id_produto;
    const custoProduto = selecaoCriacao.produto.custo_produto;
    (async () => {
      try {
        const res = await fetch(`/api/produtos/${idProduto}`, { credentials: "include" });
        const data = await res.json();
        if (res.ok) {
          const atributos: AtributoProdutoMLModel[] = data.atributos ?? [];
          setValoresAtributos({
            [idProduto]: Object.fromEntries(atributos.map((a) => [a.id_atributo, a.valor ?? ""])),
          });
          setCustos({ [idProduto]: String(custoProduto ?? "") });
          setEmbalagens({ [idProduto]: medidasDoProduto(data.produto ?? data) });
        }
      } catch {
        // segue sem atributos — o bloqueio de obrigatórios abaixo cobre o caso
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selecaoCriacao?.tipo === "produto" ? selecaoCriacao.produto.id_produto : null]);

  useEffect(() => {
    carregarGrades();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chaveProdutos]);

  if (!selecaoCriacao) {
    return <p className="text-sm text-muted-foreground">Nenhum item selecionado. Volte e escolha um produto ou família.</p>;
  }

  // Atributo Tamanho da categoria: é o valor que casa com a linha da tabela de medidas.
  const idAtributoTamanho = (atributosCategoria ?? []).find((a) => a.codigo_atributo_ml === ATRIBUTO_TAMANHO_ML)?.id_atributo ?? null;

  function tamanhoDoProduto(idProduto: number): string {
    if (!idAtributoTamanho) return "";
    return (valoresAtributos[idProduto]?.[idAtributoTamanho] ?? "").trim();
  }

  const exigeGrade = situacaoGrade?.exige_grade === true;
  const gradesDisponiveis = situacaoGrade?.grades ?? [];
  // Gênero do produto: leva a tela de criação já aberta no valor certo, que é o que separa uma
  // tabela de medidas da outra no Mercado Livre.
  const generoDoProduto = (situacaoGrade?.filtros ?? []).find((f) => f.codigo_atributo_ml === "GENDER")?.valor ?? "";

  // Ordem de preferência: o que o usuário escolheu aqui, a tabela usada da última vez nesta
  // modelagem e, por fim, a única da conta. A sugestão vem antes do "só tem uma" porque quando há
  // várias é justamente onde errar é fácil: nomes como "Tamanho" e "Medida" não dizem de qual peça
  // são. Uma escolha que sumiu da lista (recarga com outra Marca/Gênero) cai fora sozinha.
  const gradePreferida = situacaoGrade?.grade_preferida ?? null;
  const gradeSelecionada = gradesDisponiveis.some((g) => g.codigo_grade_ml === gradeEscolhida)
    ? gradeEscolhida
    : gradePreferida && gradesDisponiveis.some((g) => g.codigo_grade_ml === gradePreferida.codigo_grade_ml)
      ? gradePreferida.codigo_grade_ml
      : gradesDisponiveis.length === 1
        ? gradesDisponiveis[0].codigo_grade_ml
        : "";
  const gradeAtual = gradesDisponiveis.find((g) => g.codigo_grade_ml === gradeSelecionada) ?? null;

  // A linha de cada variação sai do tamanho preenchido no produto — o mesmo dado que o Mercado
  // Livre usa para montar a tabela. Escolher à mão só é preciso quando o tamanho não bate com
  // nenhuma linha (ou não foi preenchido).
  function linhaDoProduto(idProduto: number): string {
    if (!gradeAtual) return "";
    const escolhida = linhasEscolhidas[idProduto];
    if (escolhida && gradeAtual.linhas.some((l) => l.codigo_linha_grade_ml === escolhida)) return escolhida;
    const tamanho = tamanhoDoProduto(idProduto);
    if (!tamanho) return "";
    return gradeAtual.linhas.find((l) => (l.tamanho ?? "").toLowerCase() === tamanho.toLowerCase())?.codigo_linha_grade_ml ?? "";
  }

  const atributosObrigatorios = (atributosCategoria ?? []).filter((a) => a.obrigatorio_categoria_atributo);

  // Dois bloqueios diferentes, com culpados diferentes — separá-los importa porque a mensagem
  // única mandava corrigir "no cadastro do produto" mesmo quando o valor estava preenchido e o
  // que faltava era o código do ML no atributo da categoria.
  const atributosSemCodigoML = atributosObrigatorios.filter((a) => !a.codigo_atributo_ml).map((a) => a.nome_atributo);

  const produtosAlvo = selecaoCriacao.tipo === "produto"
    ? [{ id_produto: selecaoCriacao.produto.id_produto, nome_produto: selecaoCriacao.produto.nome_produto }]
    : selecaoCriacao.familia.produtos.map((p) => ({ id_produto: p.id_produto, nome_produto: p.nome_produto }));

  // Lê do estado editável, não do que veio da API: assim o aviso some assim que o campo é
  // preenchido e salvo, sem precisar recarregar a tela.
  function faltantesDoProduto(idProduto: number): string[] {
    const valores = valoresAtributos[idProduto] ?? {};
    return atributosObrigatorios
      .filter((a) => a.codigo_atributo_ml && !(valores[a.id_atributo] ?? "").trim())
      .map((a) => a.nome_atributo);
  }

  const faltantes = selecaoCriacao.tipo === "produto"
    ? faltantesDoProduto(produtosAlvo[0].id_produto)
    : Array.from(new Set(produtosAlvo.flatMap((p) => faltantesDoProduto(p.id_produto).map((n) => `${p.nome_produto}: ${n}`))));

  const categoriaDivergente = selecaoCriacao.tipo === "familia" &&
    selecaoCriacao.familia.produtos.some((p) => p.id_categoria !== idCategoria);

  // Não marca `setDirty`: o campo se grava sozinho, e o aviso de alterações não salvas ficaria
  // mentindo. O que continua não salvo até "Avançar" são os dados do anúncio (título, fotos, preço).
  function definirValorAtributo(attr: AtributoCategoria, idProduto: number, valor: string) {
    const anterior = valoresAtributos[idProduto]?.[attr.id_atributo] ?? "";
    setValoresAtributos((prev) => ({ ...prev, [idProduto]: { ...(prev[idProduto] ?? {}), [attr.id_atributo]: valor } }));

    if (!attr.codigo_atributo_ml && attr.opcoes.length > 0) recarregarOpcoes.current = true;
    // Marca e Gênero (os filtros da tabela de medidas) mudam quais tabelas o ML devolve.
    if (attr.codigo_atributo_ml && (situacaoGrade?.filtros ?? []).some((f) => f.codigo_atributo_ml === attr.codigo_atributo_ml)) {
      recarregarGrades.current = true;
    }

    agendar(
      chaveAtributo(idProduto, attr.id_atributo),
      {
        idProduto,
        // Só o campo editado: o PATCH faz upsert por atributo, e mandar a ficha inteira a cada tecla
        // reescreveria linhas que ninguém tocou.
        corpo: { atributos: [{ id_atributo: attr.id_atributo, valor: semUnidade(valor.trim(), attr.nome_unidade) }] },
        valor: semUnidade(valor.trim(), attr.nome_unidade),
        reverter: (valorAnterior) =>
          setValoresAtributos((prev) => ({ ...prev, [idProduto]: { ...(prev[idProduto] ?? {}), [attr.id_atributo]: valorAnterior } })),
      },
      semUnidade(anterior.trim(), attr.nome_unidade),
    );
  }

  function definirCusto(idProduto: number, valor: string) {
    const anterior = custos[idProduto] ?? "";
    setCustos((prev) => ({ ...prev, [idProduto]: valor }));

    const texto = valor.replace(",", ".").trim();
    // Campo vazio é "sem custo informado" (null); texto inválido não vira requisição nenhuma — o
    // usuário ainda está no meio da digitação e um 400 a cada tecla só atrapalharia.
    if (texto && !(Number(texto) >= 0)) return;

    agendar(
      chaveCusto(idProduto),
      {
        idProduto,
        corpo: { custo_produto: texto ? Number(texto) : null },
        valor,
        reverter: (valorAnterior) => setCustos((prev) => ({ ...prev, [idProduto]: valorAnterior })),
      },
      anterior.replace(",", ".").trim(),
    );
  }

  function definirMedida(idProduto: number, campo: CampoEmbalagem, valor: string) {
    const anterior = embalagens[idProduto]?.[campo] ?? "";
    setEmbalagens((prev) => ({
      ...prev,
      [idProduto]: { ...(prev[idProduto] ?? medidasDoProduto(undefined)), [campo]: valor },
    }));

    const texto = valor.replace(",", ".").trim();
    // Texto inválido não vira requisição: o usuário ainda está digitando. Campo vazio é "não
    // medido" (null) — não zero, que o ML recusaria como embalagem de 0 cm.
    if (texto && !(Number(texto) > 0)) return;

    agendar(
      chaveEmbalagem(idProduto, campo),
      {
        idProduto,
        corpo: { embalagem: { [campo]: texto ? Number(texto) : null } },
        valor,
        reverter: (valorAnterior) =>
          setEmbalagens((prev) => ({
            ...prev,
            [idProduto]: { ...(prev[idProduto] ?? medidasDoProduto(undefined)), [campo]: valorAnterior },
          })),
      },
      anterior,
    );
  }

  function RotuloSalvamento({ chave }: { chave: string }) {
    const estado = statusSalvamento[chave];
    if (!estado) return null;
    const texto = estado === "salvando" ? "Salvando..." : estado === "salvo" ? "Salvo" : "Não salvo";
    const cor = estado === "erro" ? "text-destructive" : estado === "salvo" ? "text-emerald-700" : "text-muted-foreground";
    return <span className={`normal-case text-[10px] font-medium ${cor}`}>{texto}</span>;
  }

  // Cada galeria mexe numa fatia do mapa por produto; o setter compatível com useState deixa o
  // componente de galeria não saber se está editando as fotos comuns ou as de uma variação.
  const setImagensDaVariacao = (idProduto: number): React.Dispatch<React.SetStateAction<string[]>> =>
    (acao) =>
      setImagensProduto((prev) => {
        const atual = prev[idProduto] ?? [];
        const proximo = typeof acao === "function" ? (acao as (p: string[]) => string[])(atual) : acao;
        return { ...prev, [idProduto]: proximo };
      });

  // Entradas do cálculo de lucro. Lê o estado editável (custo digitado neste cartão, preço em
  // digitação) e não o que veio da API: a margem tem de reagir ao campo, não à última recarga.
  const numeroOuNulo = (valor: string | null | undefined): number | null => {
    const texto = (valor ?? "").replace(",", ".").trim();
    if (!texto) return null;
    const n = Number(texto);
    return Number.isFinite(n) ? n : null;
  };

  const itensAnalise: ItemAnalise[] = selecaoCriacao.tipo === "produto"
    ? [{
        id: selecaoCriacao.produto.id_produto,
        rotulo: selecaoCriacao.produto.nome_produto,
        preco: numeroOuNulo(preco) ?? 0,
        custo: numeroOuNulo(custos[selecaoCriacao.produto.id_produto]) ?? selecaoCriacao.produto.custo_produto ?? null,
      }]
    : selecaoCriacao.familia.produtos.map((p) => ({
        id: p.id_produto,
        rotulo: p.nome_produto,
        preco: numeroOuNulo(itensFamilia[p.id_produto]?.preco) ?? 0,
        custo: numeroOuNulo(custos[p.id_produto]) ?? p.custo_produto ?? null,
      }));

  async function avancar() {
    if (!selecaoCriacao) return;

    // Quem digita um atributo e clica em "Avançar" no mesmo segundo ainda tem gravação no debounce.
    // Sem esperar aqui, a validação de obrigatórios passaria com um valor que o banco não tem e o
    // anúncio iria ao ML sem ele.
    await descarregar();

    if (!titulo.trim()) {
      toast.error("Informe o nome do anúncio.");
      return;
    }
    if (imagens.length === 0) {
      toast.error("Adicione ao menos uma imagem.");
      return;
    }
    if (atributosSemCodigoML.length > 0) {
      toast.error(`Sem código do ML na categoria "${nomeCategoria}": ${atributosSemCodigoML.join(", ")}. Importe os atributos do ML na categoria.`);
      return;
    }
    if (faltantes.length > 0) {
      toast.error(`Preencha os atributos obrigatórios em "Dados do Produto": ${faltantes.join(", ")}.`);
      return;
    }
    if (categoriaDivergente) {
      toast.error("Os produtos da família precisam estar na mesma categoria para anunciar juntos.");
      return;
    }
    // Guia de tamanhos: o Mercado Livre reprova a publicação em categoria de moda sem a tabela e
    // sem a linha de cada variação. Barrar aqui troca o erro cru do ML ("Attribute [SIZE_GRID_ID]
    // is missing") por um campo que dá para preencher.
    if (exigeGrade) {
      if ((situacaoGrade?.filtros_faltando.length ?? 0) > 0) {
        toast.error(`Preencha ${situacaoGrade?.filtros_faltando.join(" e ")} em "Dados do Produto" para o Mercado Livre encontrar as tabelas de medidas.`);
        return;
      }
      if (!gradeSelecionada) {
        toast.error("Escolha a tabela de medidas do anúncio.");
        return;
      }
      const semLinha = produtosAlvo.filter((p) => !linhaDoProduto(p.id_produto));
      if (semLinha.length > 0) {
        toast.error(`Escolha a linha da tabela de medidas para: ${semLinha.map((p) => p.nome_produto).join(", ")}.`);
        return;
      }
    }

    const imagensPayload = imagens.map((url_imagem, i) => ({ url_imagem, ordem_exibicao_imagem: i }));

    let dados: CriacaoAnuncioModel;

    if (selecaoCriacao.tipo === "produto") {
      const precoNum = parseFloat(preco.replace(",", "."));
      if (!precoNum || precoNum <= 0) {
        toast.error("Informe um valor de venda válido.");
        return;
      }
      if (quantidade <= 0 || quantidade > selecaoCriacao.produto.quantidade_produto) {
        toast.error(`Quantidade deve ser entre 1 e ${selecaoCriacao.produto.quantidade_produto} (estoque do produto).`);
        return;
      }
      dados = {
        tipo_origem_anuncio: "produto",
        id_produto: selecaoCriacao.produto.id_produto,
        titulo_anuncio: titulo.trim(),
        descricao_anuncio: descricao || undefined,
        tipo_anuncio: tipoAnuncio,
        valor_venda_anuncio_item: precoNum,
        quantidade_anuncio_item: quantidade,
        imagens: imagensPayload,
        codigo_grade_ml: exigeGrade ? gradeSelecionada : null,
        codigo_linha_grade_ml: exigeGrade ? linhaDoProduto(selecaoCriacao.produto.id_produto) || null : null,
      };
    } else {
      const itens = selecaoCriacao.familia.produtos.map((p) => {
        const item = itensFamilia[p.id_produto];
        const proprias = imagensProduto[p.id_produto] ?? [];
        return {
          id_produto: p.id_produto,
          valor_venda_anuncio_item: parseFloat((item?.preco ?? "").replace(",", ".")),
          quantidade_anuncio_item: item?.quantidade ?? 0,
          imagens: proprias.map((url_imagem, i) => ({ url_imagem, ordem_exibicao_imagem: i })),
          codigo_linha_grade_ml: exigeGrade ? linhaDoProduto(p.id_produto) || null : null,
        };
      });
      if (itens.some((i) => !i.valor_venda_anuncio_item || i.valor_venda_anuncio_item <= 0)) {
        toast.error("Informe um valor de venda válido para todos os produtos da família.");
        return;
      }
      if (itens.some((i) => i.quantidade_anuncio_item <= 0)) {
        toast.error("Informe uma quantidade válida para todos os produtos da família.");
        return;
      }
      dados = {
        tipo_origem_anuncio: "familia",
        id_familia: selecaoCriacao.familia.familia.id_familia,
        titulo_anuncio: titulo.trim(),
        descricao_anuncio: descricao || undefined,
        tipo_anuncio: tipoAnuncio,
        itens,
        imagens: imagensPayload,
        codigo_grade_ml: exigeGrade ? gradeSelecionada : null,
      };
    }

    // Só agora o Mercado Livre entra: as checagens acima são as que dá para fazer aqui, e esta é a
    // única que sabe o que a categoria realmente exige. Rodá-la antes da revisão (e não na
    // publicação) faz o erro aparecer com o formulário ainda aberto — antes era preciso avançar,
    // tentar publicar, falhar e voltar.
    setValidando(true);
    const toastId = toast.loading("Validando no Mercado Livre...");
    try {
      const avisos = await validarAnuncio(dados);
      toast.success("Tudo certo com o Mercado Livre.", { id: toastId });
      // Avisos não barram: são coisas que o ML muda por conta própria (frete grátis obrigatório,
      // atributo ignorado). Barrar por eles impediria de publicar um anúncio que passaria.
      for (const aviso of avisos) toast(aviso, { duration: 10000 });

      setDadosCriacao(dados);
      setCurrentStep(3);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "O Mercado Livre recusou o anúncio.", { id: toastId, duration: 12000 });
    } finally {
      setValidando(false);
    }
  }

  return (
    <div onChangeCapture={() => setDirty(true)}>
      {/* Selected item bar */}
      <div className="flex items-center gap-3 bg-card border border-border shadow-sm rounded-xl px-4 py-3 mb-5">
        <div className="flex-1 min-w-0">
          <div className="text-sm font-bold text-foreground truncate">{nome}</div>
          <div className="text-xs text-muted-foreground mt-0.5">
            {selecaoCriacao.tipo === "familia" ? "Família" : "Individual"} · {carregandoCategoria ? "carregando categoria..." : nomeCategoria}
          </div>
        </div>
        <button type="button" onClick={() => setCurrentStep(1)} className="text-xs font-semibold text-primary hover:underline flex-shrink-0">Trocar</button>
      </div>

      {atributosSemCodigoML.length > 0 && !carregandoCategoria && (
        <div className="mb-5 rounded-xl border border-destructive/25 bg-destructive/10 p-4 text-sm">
          <p className="font-bold mb-1 text-destructive">Atributos da categoria sem código do Mercado Livre</p>
          <p className="text-xs leading-relaxed text-foreground/80">
            {atributosSemCodigoML.join(", ")} {atributosSemCodigoML.length === 1 ? "é obrigatório" : "são obrigatórios"} na categoria
            "{nomeCategoria}", mas {atributosSemCodigoML.length === 1 ? "não tem" : "não têm"} código do ML — não adianta preencher no
            produto, o valor não tem para onde ir. Corrija na <strong>categoria</strong>, importando os atributos do Mercado Livre.
          </p>
        </div>
      )}

      {faltantes.length > 0 && !carregandoCategoria && (
        <div className="mb-5 rounded-xl border border-warning-foreground/25 bg-warning p-4 text-sm text-warning-foreground">
          <p className="font-bold mb-1">Atributos obrigatórios pendentes</p>
          <p className="text-xs leading-relaxed">
            Falta preencher: {faltantes.join(", ")}. Dá para completar aqui mesmo, no cartão "Dados do Produto" abaixo.
          </p>
        </div>
      )}

      {/* Dados do produto — editáveis aqui para ajustar ao ML sem sair do fluxo do anúncio. */}
      {!carregandoCategoria && (atributosCategoria ?? []).length > 0 && (
        <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden mb-5">
          <div className="px-5 py-4 border-b border-border">
            <div className="text-sm font-bold text-foreground">Dados do Produto</div>
            <div className="text-xs text-muted-foreground mt-0.5">
              Editável aqui e gravado no cadastro do produto automaticamente, campo a campo. <span className="text-emerald-700 font-semibold">ML</span> vai junto do anúncio;
              <span className="text-muted-foreground font-semibold"> Local</span> fica só na ferramenta.
            </div>
          </div>

          <div className="p-6 flex flex-col gap-6">
            {produtosAlvo.map((prod) => (
              <div key={prod.id_produto} className="flex flex-col gap-4">
                {selecaoCriacao.tipo === "familia" && (
                  <div className="text-xs font-bold text-foreground/80 border-b border-border pb-2">{prod.nome_produto}</div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {(atributosCategoria ?? []).map((attr) => (
                    <div key={attr.id_atributo}>
                      <label className="flex items-center gap-2 text-xs font-bold text-foreground/80 mb-1.5">
                        <span>
                          {attr.nome_atributo}
                          {attr.obrigatorio_categoria_atributo && attr.codigo_atributo_ml ? <span className="text-destructive"> *</span> : null}
                        </span>
                        {attr.codigo_atributo_ml ? (
                          <span className="normal-case text-[10px] font-medium text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded">
                            ML: {attr.codigo_atributo_ml}
                          </span>
                        ) : (
                          <span className="normal-case text-[10px] font-medium text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                            Local
                          </span>
                        )}
                        <RotuloSalvamento chave={chaveAtributo(prod.id_produto, attr.id_atributo)} />
                      </label>
                      {attr.opcoes.length > 0 ? (
                        <OpcaoCombobox
                          opcoes={attr.opcoes}
                          restrito={!!attr.codigo_atributo_ml}
                          value={valoresAtributos[prod.id_produto]?.[attr.id_atributo] ?? ""}
                          onChange={(valor) => definirValorAtributo(attr, prod.id_produto, valor)}
                          placeholder={attr.codigo_atributo_ml ? "Escolha um valor da lista" : "Escolha ou digite um valor"}
                          inputClassName="w-full px-4 py-2.5 border border-border rounded-lg text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring transition-all"
                        />
                      ) : (
                        <div className="relative">
                          <input
                            type="text"
                            inputMode={attr.nome_unidade ? "decimal" : undefined}
                            value={semUnidade(valoresAtributos[prod.id_produto]?.[attr.id_atributo] ?? "", attr.nome_unidade)}
                            onChange={(e) => definirValorAtributo(attr, prod.id_produto, e.target.value)}
                            placeholder={
                              attr.nome_unidade
                                ? `Somente o número, em ${attr.nome_unidade}`
                                : attr.codigo_atributo_ml
                                  ? "Valor enviado ao Mercado Livre"
                                  : "Uso interno"
                            }
                            className={`w-full pl-4 py-2.5 border border-border rounded-lg text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring transition-all ${attr.nome_unidade ? "pr-14" : "pr-4"}`}
                          />
                          {attr.nome_unidade && (
                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground font-medium pointer-events-none">
                              {attr.nome_unidade}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  ))}

                  <div>
                    <label className="flex items-center gap-2 text-xs font-bold text-foreground/80 mb-1.5">
                      <span>Custo Unitário</span>
                      <span className="normal-case text-[10px] font-medium text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                        Local
                      </span>
                      <RotuloSalvamento chave={chaveCusto(prod.id_produto)} />
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground font-medium pointer-events-none">R$</span>
                      <input
                        type="text"
                        value={custos[prod.id_produto] ?? ""}
                        onChange={(e) => definirCusto(prod.id_produto, e.target.value)}
                        placeholder="0,00"
                        className="w-full pl-9 pr-4 py-2.5 border border-border rounded-lg text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring transition-all"
                      />
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">Opcional. Não vai para o Mercado Livre — serve ao cálculo de lucro.</p>
                  </div>

                  {CAMPOS_EMBALAGEM.map(({ campo, rotulo, unidade }) => (
                    <div key={campo}>
                      <label className="flex items-center gap-2 text-xs font-bold text-foreground/80 mb-1.5">
                        <span>{rotulo} da embalagem</span>
                        <span className="normal-case text-[10px] font-medium text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded">
                          ML: envio
                        </span>
                        <RotuloSalvamento chave={chaveEmbalagem(prod.id_produto, campo)} />
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={embalagens[prod.id_produto]?.[campo] ?? ""}
                          onChange={(e) => definirMedida(prod.id_produto, campo, e.target.value)}
                          placeholder="Do pacote pronto para envio"
                          className="w-full pl-4 pr-14 py-2.5 border border-border rounded-lg text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring transition-all"
                        />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground font-medium pointer-events-none">
                          {unidade}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Fotos da variação: no modelo User Products cada variação é um anúncio próprio no
                    ML, com galeria própria. Sem isso, quem escolhia "Azul" via a foto da vermelha. */}
                {selecaoCriacao.tipo === "familia" && (
                  <div>
                    <label className="block text-xs font-bold text-foreground/80">Fotos desta variação</label>
                    <p className="text-xs text-muted-foreground mb-1">
                      Opcional. Sem foto própria, esta variação usa as imagens do anúncio.
                    </p>
                    <GaleriaImagens
                      compacta
                      imagens={imagensProduto[prod.id_produto] ?? []}
                      setImagens={setImagensDaVariacao(prod.id_produto)}
                      enviar={enviarImagemAnuncio}
                      aoAlterar={() => setDirty(true)}
                      vazio="Usando as imagens do anúncio."
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tabela de medidas: só existe em categoria de moda, onde o Mercado Livre recusa a
          publicação sem ela. A tabela é criada na conta do Mercado Livre; aqui só se escolhe. */}
      {exigeGrade && (
        <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden mb-5">
          <div className="px-5 py-4 border-b border-border flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-bold text-foreground">Tabela de Medidas</div>
              <div className="text-xs text-muted-foreground mt-0.5">
                Obrigatória nesta categoria: o Mercado Livre só publica roupa com um guia de tamanhos. A tabela fica na
                conta do Mercado Livre e vale para todo o tipo de peça
                {situacaoGrade?.dominio_ml ? ` (${situacaoGrade.dominio_ml})` : ""} — escolha a tabela da modelagem desta peça, no gênero dela.
              </div>
            </div>
            <div className="flex-shrink-0 flex items-center gap-4">
              {/* Link permanente, não só quando a lista está vazia: com tabela cadastrada não havia
                  como chegar na tela para conferir, copiar ou excluir. Outra aba de propósito —
                  sair daqui descarta o anúncio em edição. */}
              <a
                href={`/anuncios/tabelas-medidas?ids=${chaveProdutos}${generoDoProduto ? `&template=${encodeURIComponent(generoDoProduto)}` : ""}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
              >
                <Ruler size={14} /> Gerenciar tabelas
              </a>
              <button
                type="button"
                onClick={() => carregarGrades()}
                disabled={carregandoGrades}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline disabled:opacity-50"
              >
                <ArrowClockwise size={14} /> {carregandoGrades ? "Buscando..." : "Atualizar"}
              </button>
            </div>
          </div>

          <div className="p-6 flex flex-col gap-5">
            {(situacaoGrade?.filtros_faltando.length ?? 0) > 0 ? (
              <p className="text-xs leading-relaxed text-warning-foreground bg-warning rounded-lg p-3">
                Preencha <strong>{situacaoGrade?.filtros_faltando.join(" e ")}</strong> em "Dados do Produto" acima: é
                por esses atributos que o Mercado Livre encontra as tabelas de medidas da conta.
              </p>
            ) : gradesDisponiveis.length === 0 ? (
              <div className="text-xs leading-relaxed text-destructive bg-destructive/10 rounded-lg p-3">
                <p>
                  A conta não tem nenhuma tabela de medidas para {situacaoGrade?.filtros.map((f) => `${f.nome_atributo} "${f.valor}"`).join(" + ")}.
                </p>
                <p className="mt-2">
                  {/* Abre em outra aba de propósito: sair daqui descarta o anúncio em edição
                      (o wizard zera a seleção ao desmontar). Cria-se a tabela ao lado e volta-se
                      para "Atualizar". */}
                  <a
                    href={`/anuncios/tabelas-medidas?ids=${chaveProdutos}${generoDoProduto ? `&template=${encodeURIComponent(generoDoProduto)}` : ""}`}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold underline"
                  >
                    Criar tabela de medidas
                  </a>{" "}
                  (abre em outra aba) e depois clique em "Atualizar" aqui.
                </p>
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-bold text-foreground/80 mb-1.5">
                    Tabela do anúncio <span className="text-destructive">*</span>
                  </label>
                  <select
                    value={gradeSelecionada}
                    onChange={(e) => { setGradeEscolhida(e.target.value); setDirty(true); }}
                    className="w-full px-4 py-2.5 border border-border rounded-lg text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring transition-all"
                  >
                    <option value="">Escolha uma tabela</option>
                    {gradesDisponiveis.map((g) => (
                      <option key={g.codigo_grade_ml} value={g.codigo_grade_ml}>
                        {g.nome_grade} ({g.linhas.length} {g.linhas.length === 1 ? "tamanho" : "tamanhos"})
                        {gradePreferida?.codigo_grade_ml === g.codigo_grade_ml ? " — usada da última vez" : ""}
                      </option>
                    ))}
                  </select>
                  {gradePreferida && (
                    <p className="text-xs text-muted-foreground mt-1.5">
                      Sugerida por ser a tabela do último anúncio {gradePreferida.origem === "familia" ? "desta família" : "deste produto"}.
                      Confira se é a modelagem certa: as medidas da peça mudam entre modelagens no mesmo tamanho.
                    </p>
                  )}
                </div>

                {gradeAtual && (
                  <div>
                    <label className="block text-xs font-bold text-foreground/80 mb-1.5">
                      Linha de cada variação <span className="text-destructive">*</span>
                    </label>
                    <p className="text-xs text-muted-foreground mb-2">
                      Escolhida pelo Tamanho preenchido no produto. Ajuste se a peça usar outra linha da tabela.
                    </p>
                    <div className="flex flex-col gap-2">
                      {produtosAlvo.map((prod) => (
                        <div key={prod.id_produto} className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-lg border border-border p-3">
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-foreground truncate">{prod.nome_produto}</p>
                            <p className="text-[11px] text-muted-foreground">
                              Tamanho no cadastro: {tamanhoDoProduto(prod.id_produto) || "não preenchido"}
                            </p>
                          </div>
                          <select
                            value={linhaDoProduto(prod.id_produto)}
                            onChange={(e) => { setLinhasEscolhidas((prev) => ({ ...prev, [prod.id_produto]: e.target.value })); setDirty(true); }}
                            className="w-full sm:w-72 flex-shrink-0 px-3 py-2 border border-border rounded-lg text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring"
                          >
                            <option value="">Escolha a linha</option>
                            {gradeAtual.linhas.map((l) => (
                              <option key={l.codigo_linha_grade_ml} value={l.codigo_linha_grade_ml}>
                                {l.tamanho ?? l.codigo_linha_grade_ml}
                                {l.descricao ? ` — ${l.descricao}` : ""}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Form card */}
      <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden mb-5">
        <div className="px-5 py-4 border-b border-border">
          <div className="text-sm font-bold text-foreground">Dados do Anúncio</div>
          <div className="text-xs text-muted-foreground mt-0.5">Preencha as informações que aparecerão no Mercado Livre</div>
        </div>
        <div className="p-6 flex flex-col gap-5">

          {/* Title */}
          <div>
            <label className="block text-xs font-bold text-foreground/80 mb-1.5">
              Nome do Anúncio <span className="text-destructive">*</span>
            </label>
            <input
              type="text"
              value={titulo}
              onChange={(e) => setTitulo(e.target.value)}
              maxLength={60}
              className="w-full px-4 py-2.5 border border-border rounded-lg text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring transition-all"
            />
            <div className="flex justify-between mt-1">
              <p className="text-xs text-muted-foreground">
                Nome genérico, <strong>sem cor e sem tamanho</strong>: o Mercado Livre monta o título
                final acrescentando os atributos de variação. Máximo 60 caracteres.
              </p>
              <span className="text-xs text-muted-foreground flex-shrink-0">{titulo.length}/60</span>
            </div>
          </div>

          {/* Description */}
          <div>
            <label className="block text-xs font-bold text-foreground/80 mb-1.5">Descrição Detalhada</label>
            <textarea
              value={descricao}
              onChange={(e) => setDescricao(e.target.value)}
              rows={4}
              className="w-full px-4 py-2.5 border border-border rounded-lg text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring transition-all resize-none"
              placeholder="Descrição do anúncio..."
            />
          </div>

          {/* Preço + Qty (produto único) */}
          {selecaoCriacao.tipo === "produto" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-foreground/80 mb-1.5">
                  Valor de Venda (R$) <span className="text-destructive">*</span>
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground font-medium pointer-events-none">R$</span>
                  <input
                    type="text"
                    value={preco}
                    onChange={(e) => setPreco(e.target.value)}
                    placeholder="0,00"
                    className="w-full pl-9 pr-4 py-2.5 border border-border rounded-lg text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring transition-all"
                  />
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  Custo: <span className="font-semibold text-muted-foreground">{fmt(selecaoCriacao.produto.custo_produto)}</span>
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-foreground/80 mb-1.5">
                  Quantidade a Anunciar <span className="text-destructive">*</span>
                </label>
                <input
                  type="number"
                  min={1}
                  max={selecaoCriacao.produto.quantidade_produto}
                  value={quantidade}
                  onChange={(e) => setQuantidade(Number(e.target.value))}
                  className="w-full px-4 py-2.5 border border-border rounded-lg text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring transition-all"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Estoque disponível: <span className="font-semibold text-muted-foreground">{selecaoCriacao.produto.quantidade_produto}</span> un.
                </p>
              </div>
            </div>
          )}

          {/* Preço + Qty por variação (família) */}
          {selecaoCriacao.tipo === "familia" && (
            <div>
              <label className="block text-xs font-bold text-foreground/80 mb-2">Preço e estoque por variação</label>
              <div className="flex flex-col gap-2">
                {selecaoCriacao.familia.produtos.map((p) => (
                  <div key={p.id_produto} className="flex items-center gap-3 rounded-lg border border-border p-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-foreground truncate">{p.nome_produto}</p>
                      <p className="text-[11px] text-muted-foreground">SKU: {p.sku_produto}</p>
                    </div>
                    <div className="flex flex-col gap-1 w-28 flex-shrink-0">
                      <label className="text-[10px] font-semibold text-muted-foreground uppercase">Preço (R$)</label>
                      <input
                        type="text"
                        value={itensFamilia[p.id_produto]?.preco ?? ""}
                        onChange={(e) => setItensFamilia((prev) => ({ ...prev, [p.id_produto]: { ...prev[p.id_produto], preco: e.target.value, quantidade: prev[p.id_produto]?.quantidade ?? p.quantidade_produto } }))}
                        placeholder="0,00"
                        className="w-full border border-border rounded-lg px-2 py-1.5 text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                    </div>
                    <div className="flex flex-col gap-1 w-24 flex-shrink-0">
                      <label className="text-[10px] font-semibold text-muted-foreground uppercase">Estoque ({p.quantidade_produto})</label>
                      <input
                        type="number"
                        min={1}
                        max={p.quantidade_produto}
                        value={itensFamilia[p.id_produto]?.quantidade ?? p.quantidade_produto}
                        onChange={(e) => setItensFamilia((prev) => ({ ...prev, [p.id_produto]: { ...prev[p.id_produto], preco: prev[p.id_produto]?.preco ?? "", quantidade: Number(e.target.value) } }))}
                        className="w-full border border-border rounded-lg px-2 py-1.5 text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Ad type */}
          <div>
            <label className="block text-xs font-bold text-foreground/80 mb-2">
              Tipo de Anúncio <span className="text-destructive">*</span>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(["classico", "premium"] as const).map((t) => {
                const isChecked = tipoAnuncio === t;
                return (
                  <label
                    key={t}
                    onClick={() => { setTipoAnuncio(t); setDirty(true); }}
                    className={`flex gap-3 p-4 border-2 rounded-xl cursor-pointer ${isChecked ? "border-primary bg-primary/10" : "border-border"}`}
                  >
                    <input type="radio" readOnly checked={isChecked} className="mt-0.5 flex-shrink-0 accent-primary" />
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-foreground">{t === "classico" ? "Clássico" : "Premium"}</span>
                        {t === "premium" && (
                          <span className="px-1.5 py-0.5 bg-warning text-warning-foreground text-xs font-bold rounded">Recomendado</span>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                        Comissão de <strong className="text-foreground/80">{t === "classico" ? "11%" : "16%"}</strong> sobre a venda.{" "}
                        {t === "classico" ? "Posicionamento padrão, ideal para iniciar." : "Melhor posicionamento e visibilidade."}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Imagens */}
          <div>
            <label className="block text-xs font-bold text-foreground/80">
              Imagens <span className="text-destructive">*</span>
            </label>
            <p className="text-xs text-muted-foreground mb-1">
              JPG/PNG, até 10MB, mín. 500×500px. A primeira imagem é a capa.
              {selecaoCriacao.tipo === "familia" && " Valem para as variações que não tiverem foto própria."}
            </p>
            <GaleriaImagens
              imagens={imagens}
              setImagens={setImagens}
              enviar={enviarImagemAnuncio}
              aoAlterar={() => setDirty(true)}
              vazio="Nenhuma imagem. Adicione ao menos uma."
            />
          </div>

        </div>
      </div>

      <AnaliseFinanceira itens={itensAnalise} tipoAnuncio={tipoAnuncio} idCategoria={idCategoria} />

      {/* Navigation */}
      <div className="flex items-center justify-between">
        <Button variant="outline" onClick={() => setCurrentStep(1)} disabled={validando} className="px-5">
          <ArrowLeft data-icon="inline-start" />
          Voltar
        </Button>
        <Button onClick={avancar} disabled={validando} className="px-6">
          {validando ? "Validando..." : "Próximo"}
          {validando
            ? <ArrowClockwise data-icon="inline-end" className="animate-spin" />
            : <ArrowRight data-icon="inline-end" />}
        </Button>
      </div>
    </div>
  );
};

export default Configurar;
