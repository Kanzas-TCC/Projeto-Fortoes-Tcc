import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import toast from "react-hot-toast";
import { ArrowLeft, ArrowClockwise, ArrowSquareOut, FloppyDisk, Megaphone, UploadSimple, Star, CaretLeft, CaretRight, Trash, WarningCircle } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { useAnuncioContext } from "@/Context/AdsContext";
import { useUnsavedChanges } from "@/Context/UnsavedChangesContext";
import type { AnuncioDetalheModel, AnuncioItemDetalhe, ImagemAnuncioModel, StatusAnuncio } from "@/model/anuncioModel";

const MAX_IMAGEM_BYTES = 10 * 1024 * 1024; // 10MB (limite do ML)
const TIPOS_IMAGEM = ["image/jpeg", "image/png"];

const STATUS_OPCOES: { value: StatusAnuncio; label: string }[] = [
  { value: "ativo", label: "Ativo" },
  { value: "pausado", label: "Pausado" },
  { value: "encerrado", label: "Encerrado" },
];

// Status por item só aceita ativo/pausado por aqui: reabrir um item encerrado no ML normalmente
// não é possível, então esse estado fica só informativo (ver STATUS_ITEM_CLASSE abaixo).
const STATUS_ITEM_OPCOES: { value: "ativo" | "pausado"; label: string }[] = [
  { value: "ativo", label: "Ativo" },
  { value: "pausado", label: "Pausado" },
];

const STATUS_ITEM_CLASSE: Record<"ativo" | "pausado" | "encerrado", string> = {
  ativo: "bg-emerald-100 text-emerald-700 border-emerald-200",
  pausado: "bg-amber-100 text-amber-700 border-amber-200",
  encerrado: "bg-muted text-muted-foreground border-border",
};

const STATUS_DOT_CLASSE: Record<"ativo" | "pausado" | "encerrado", string> = {
  ativo: "bg-emerald-500",
  pausado: "bg-amber-500",
  encerrado: "bg-muted-foreground",
};

// Atributos de variação guardados por item (ver mapearAtributosVariacao no backend). Cor cai em
// COLOR ou MAIN_COLOR conforme o que o ML devolveu — nunca os dois ao mesmo tempo.
const LABEL_ATRIBUTO: Record<string, string> = {
  COLOR: "Cor",
  MAIN_COLOR: "Cor",
  SIZE: "Tamanho",
  GENDER: "Gênero",
};

const valorCor = (atributos: Record<string, string> | null): string | null =>
  atributos?.COLOR ?? atributos?.MAIN_COLOR ?? null;

const badgesAtributos = (atributos: Record<string, string> | null): { chave: string; label: string; valor: string }[] => {
  if (!atributos) return [];
  const chaves = ["COLOR", "MAIN_COLOR", "SIZE", "GENDER"].filter((c) => atributos[c]);
  const vistos = new Set<string>();
  const badges: { chave: string; label: string; valor: string }[] = [];
  for (const chave of chaves) {
    const label = LABEL_ATRIBUTO[chave];
    if (vistos.has(label)) continue; // COLOR e MAIN_COLOR mapeiam pro mesmo rótulo "Cor"
    vistos.add(label);
    badges.push({ chave, label, valor: atributos[chave] });
  }
  return badges;
};

// Agrupa variações que só diferem por tamanho (mesma cor + gênero) num único card com abas — sem
// isso, um calçado com 8 tamanhos da mesma cor virava 8 cards idênticos empilhados na tela. Item
// sem cor identificada (produto único, ou variação legada sem atributos) fica no seu próprio grupo.
const chaveGrupo = (item: AnuncioItemDetalhe): string => {
  const cor = valorCor(item.atributos_anuncio_item);
  if (!cor) return `item-${item.id_anuncio_item}`;
  const genero = item.atributos_anuncio_item?.GENDER ?? "";
  return `${cor}|${genero}`;
};

const agruparItens = (itens: AnuncioItemDetalhe[]): [string, AnuncioItemDetalhe[]][] => {
  const grupos = new Map<string, AnuncioItemDetalhe[]>();
  for (const item of itens) {
    const chave = chaveGrupo(item);
    const lista = grupos.get(chave);
    if (lista) lista.push(item);
    else grupos.set(chave, [item]);
  }
  return [...grupos.entries()];
};

const labelTamanho = (item: AnuncioItemDetalhe, indice: number): string =>
  item.atributos_anuncio_item?.SIZE ?? item.nome_anuncio_item ?? `Var. ${indice + 1}`;

// O ML pode responder 200 e ainda assim não aplicar parte do que foi enviado (ver
// extrairAvisosMercadoLivre no backend). Duração longa porque o usuário sai da tela em seguida.
const mostrarAvisos = (avisos: string[]) => {
  for (const aviso of avisos) {
    toast(aviso, { duration: 12000 });
  }
};

const AdsEdit = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { buscarDetalheAnuncio, editarAnuncio, enviarImagemAnuncio } = useAnuncioContext();
  const { setDirty } = useUnsavedChanges();
  const inputImagemRef = useRef<HTMLInputElement>(null);

  const [anuncio, setAnuncio] = useState<AnuncioDetalheModel | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);

  // Campos editáveis
  const [titulo, setTitulo] = useState("");
  const [descricao, setDescricao] = useState("");
  const [status, setStatus] = useState<StatusAnuncio>("ativo");
  const [itens, setItens] = useState<AnuncioItemDetalhe[]>([]);
  const [abaAtiva, setAbaAtiva] = useState<Record<string, number>>({});

  // Imagem sendo enviada agora: qual item é o destino (galeria própria) e se está em andamento.
  const [idItemUpload, setIdItemUpload] = useState<number | null>(null);
  const [enviandoImagemItem, setEnviandoImagemItem] = useState<number | null>(null);

  async function carregar() {
    if (!id) return;
    try {
      setCarregando(true);
      const det = await buscarDetalheAnuncio(id);
      setAnuncio(det);
      setTitulo(det.titulo_anuncio);
      setDescricao(det.descricao_anuncio ?? "");
      setStatus(det.status_anuncio === "rascunho" ? "ativo" : det.status_anuncio);
      setItens(
        det.itens.map((i) => ({
          ...i,
          valor_venda_anuncio_item: Number(i.valor_venda_anuncio_item),
          imagens: [...i.imagens].sort((a, b) => a.ordem_exibicao_imagem - b.ordem_exibicao_imagem),
        })),
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao carregar anúncio.");
      navigate("/anuncios");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    return () => setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function atualizarItem(idItem: number, campo: "valor_venda_anuncio_item" | "quantidade_anuncio_item", valor: number) {
    setItens((prev) => prev.map((i) => (i.id_anuncio_item === idItem ? { ...i, [campo]: valor } : i)));
  }

  function atualizarStatusItem(idItem: number, statusItem: "ativo" | "pausado") {
    setItens((prev) => prev.map((i) => (i.id_anuncio_item === idItem ? { ...i, status_anuncio_item: statusItem } : i)));
    setDirty(true);
  }

  function atualizarImagensItem(idItem: number, atualizador: (imgs: ImagemAnuncioModel[]) => ImagemAnuncioModel[]) {
    setItens((prev) => prev.map((i) => (i.id_anuncio_item === idItem ? { ...i, imagens: atualizador(i.imagens) } : i)));
    setDirty(true);
  }

  async function adicionarImagensItem(idItem: number, arquivos: FileList | null) {
    if (!arquivos || arquivos.length === 0) return;

    setEnviandoImagemItem(idItem);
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
        const { url } = await enviarImagemAnuncio(arquivo);
        atualizarImagensItem(idItem, (imgs) => [
          ...imgs,
          { id_imagem: -Date.now(), url_imagem: url, ordem_exibicao_imagem: imgs.length },
        ]);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao enviar imagem.");
    } finally {
      setEnviandoImagemItem(null);
      if (inputImagemRef.current) inputImagemRef.current.value = "";
    }
  }

  function definirCapaItem(idItem: number, indice: number) {
    atualizarImagensItem(idItem, (imgs) => {
      const copia = [...imgs];
      const [img] = copia.splice(indice, 1);
      copia.unshift(img);
      return copia.map((im, i) => ({ ...im, ordem_exibicao_imagem: i }));
    });
  }

  function moverImagemItem(idItem: number, indice: number, direcao: -1 | 1) {
    atualizarImagensItem(idItem, (imgs) => {
      const destino = indice + direcao;
      if (destino < 0 || destino >= imgs.length) return imgs;
      const copia = [...imgs];
      [copia[indice], copia[destino]] = [copia[destino], copia[indice]];
      return copia.map((im, i) => ({ ...im, ordem_exibicao_imagem: i }));
    });
  }

  function removerImagemItem(idItem: number, indice: number) {
    atualizarImagensItem(idItem, (imgs) => imgs.filter((_, i) => i !== indice).map((im, i) => ({ ...im, ordem_exibicao_imagem: i })));
  }

  async function salvar() {
    if (!anuncio || !id) return;

    if (!titulo.trim()) {
      toast.error("O título não pode ficar vazio.");
      return;
    }
    if (itens.some((i) => i.valor_venda_anuncio_item < 0 || i.quantidade_anuncio_item < 0)) {
      toast.error("Preço e quantidade não podem ser negativos.");
      return;
    }
    if (itens.some((i) => i.status_anuncio_item === "ativo" && i.quantidade_anuncio_item === 0)) {
      toast.error("Informe uma quantidade em estoque antes de ativar uma variação.");
      return;
    }
    if (itens.some((i) => i.status_anuncio_item !== "encerrado" && i.imagens.length === 0)) {
      toast.error("Cada variação precisa de ao menos uma imagem.");
      return;
    }

    setSalvando(true);
    const toastId = toast.loading("Salvando alterações...");
    try {
      const { avisos } = await editarAnuncio(id, {
        titulo_anuncio: titulo.trim(),
        descricao_anuncio: descricao,
        status_anuncio: status,
        itens: itens.map((i) => ({
          id_anuncio_item: i.id_anuncio_item,
          valor_venda_anuncio_item: Number(i.valor_venda_anuncio_item),
          quantidade_anuncio_item: Number(i.quantidade_anuncio_item),
          status_anuncio_item: i.status_anuncio_item === "encerrado" ? undefined : i.status_anuncio_item,
          imagens: i.imagens.map((img, ordem) => ({ url_imagem: img.url_imagem, ordem_exibicao_imagem: ordem })),
        })),
      });

      toast.success("Anúncio atualizado com sucesso.", { id: toastId });
      setDirty(false);
      mostrarAvisos(avisos);
      navigate("/anuncios");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao salvar.", { id: toastId });
    } finally {
      setSalvando(false);
    }
  }

  if (carregando) {
    return (
      <div className="px-4 py-6 md:p-8 flex-1 w-full mx-auto max-w-3xl">
        <div className="flex flex-col items-center justify-center gap-2 text-muted-foreground py-24">
          <ArrowClockwise className="h-6 w-6 animate-spin" />
          <span className="text-sm">Carregando anúncio...</span>
        </div>
      </div>
    );
  }

  if (!anuncio) return null;

  const ehFamilia = anuncio.codigo_anuncio.startsWith("FAM-");
  const resumoStatusItens = ehFamilia
    ? (["ativo", "pausado", "encerrado"] as const)
        .map((s) => ({ s, n: itens.filter((i) => i.status_anuncio_item === s).length }))
        .filter((r) => r.n > 0)
    : [];
  const grupos = agruparItens(itens);

  return (
    <div className="px-4 py-6 md:p-8 pb-24 md:pb-8 flex-1 w-full mx-auto max-w-3xl" onChangeCapture={() => setDirty(true)}>
      <input
        ref={inputImagemRef}
        type="file"
        accept="image/jpeg,image/png"
        multiple
        className="hidden"
        onChange={(e) => idItemUpload !== null && adicionarImagensItem(idItemUpload, e.target.files)}
      />

      {/* Cabeçalho */}
      <div className="flex items-center justify-between mb-6 gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Button variant="outline" size="icon" className="h-9 w-9 flex-shrink-0" onClick={() => navigate("/anuncios")} title="Voltar">
            <ArrowLeft size={16} />
          </Button>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-foreground truncate">Editar Anúncio</h1>
            <p className="text-xs text-muted-foreground font-mono">{anuncio.codigo_anuncio}</p>
          </div>
        </div>
        {anuncio.permalink_anuncio && (
          <a href={anuncio.permalink_anuncio} target="_blank" rel="noopener noreferrer">
            <Button variant="outline" className="gap-2">
              <ArrowSquareOut size={15} />
              <span className="hidden sm:inline">Ver no ML</span>
            </Button>
          </a>
        )}
      </div>

      {/* Dados gerais */}
      <div className="bg-card rounded-xl shadow-sm border border-border p-5 mb-6">
        <h2 className="text-sm font-bold text-foreground mb-4">Informações gerais</h2>

        {/* O campo é o nome (family_name), não o título: o Mercado Livre monta o título somando os
            atributos de variação a este nome. Por isso continua editável mesmo com venda — o que o
            ML congela após a primeira venda é o título derivado, não o nome. */}
        <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1.5">Nome</label>
        <input
          type="text"
          value={titulo}
          onChange={(e) => setTitulo(e.target.value)}
          maxLength={60}
          className="w-full border border-border rounded-lg px-3 py-2.5 text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring transition-all mb-1"
        />
        <p className="text-[11px] text-muted-foreground mb-4">
          {titulo.length}/60 caracteres — nome genérico, sem cor e sem tamanho: o Mercado Livre os
          acrescenta para formar o título.
          {ehFamilia && " A mudança vale para todas as variações da família."}
        </p>

        {ehFamilia ? (
          <>
            <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1.5">Status</label>
            <div className="flex flex-wrap items-center gap-1.5 mb-1">
              {resumoStatusItens.map(({ s, n }) => (
                <span key={s} className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${STATUS_ITEM_CLASSE[s]}`}>
                  {n} {STATUS_OPCOES.find((o) => o.value === s)?.label.toLowerCase()}
                </span>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground mb-4">
              Cada variação da família tem seu próprio status — ajuste em "Variações", mais abaixo.
            </p>
          </>
        ) : (
          <>
            <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1.5">Status</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as StatusAnuncio)}
              className="w-full border border-border rounded-lg px-3 py-2.5 text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring transition-all mb-4"
            >
              {STATUS_OPCOES.map((s) => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>
          </>
        )}

        <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1.5">Descrição</label>
        <textarea
          value={descricao}
          onChange={(e) => setDescricao(e.target.value)}
          rows={6}
          className="w-full border border-border rounded-lg px-3 py-2.5 text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring transition-all resize-y"
          placeholder="Descrição do anúncio..."
        />
      </div>

      {/* Itens / variações — cada variação é o dono da própria galeria no Mercado Livre, o anúncio
          em si não tem imagens. Variações que só diferem por tamanho (mesma cor) ficam agrupadas
          num único card com abas, pra uma família de calçado com 8 numerações não virar 8 cards. */}
      <div className="bg-card rounded-xl shadow-sm border border-border p-5 mb-6">
        <div className="flex items-baseline justify-between mb-1">
          <h2 className="text-sm font-bold text-foreground">
            {ehFamilia ? "Variações" : "Anúncio"}
          </h2>
          {ehFamilia && (
            <span className="text-[11px] text-muted-foreground">{itens.length} {itens.length === 1 ? "variação" : "variações"}</span>
          )}
        </div>
        {ehFamilia && (
          <p className="text-[11px] text-muted-foreground mb-4">
            Preço, estoque, status e imagens de cada variação são independentes no Mercado Livre.
          </p>
        )}

        {itens.length === 0 ? (
          <div className="flex flex-col items-center gap-2 text-muted-foreground py-8">
            <Megaphone className="h-5 w-5" />
            <span className="text-sm">Nenhum item neste anúncio.</span>
          </div>
        ) : (
          <div className={`space-y-3 ${ehFamilia ? "mt-2" : ""}`}>
            {grupos.map(([chave, grupoItens]) => {
              const idAtivo = abaAtiva[chave] ?? grupoItens[0].id_anuncio_item;
              const item = grupoItens.find((i) => i.id_anuncio_item === idAtivo) ?? grupoItens[0];
              const corLabel = valorCor(grupoItens[0].atributos_anuncio_item);
              const generoLabel = grupoItens[0].atributos_anuncio_item?.GENDER;
              const temAbas = grupoItens.length > 1;
              const badges = badgesAtributos(item.atributos_anuncio_item);
              const semEstoque = Number(item.quantidade_anuncio_item) === 0;
              const encerrado = item.status_anuncio_item === "encerrado";

              return (
                <div key={chave} className="rounded-lg border border-border overflow-hidden">
                  {(corLabel || generoLabel) && (
                    <div className="flex flex-wrap gap-1 px-3 pt-3 bg-muted/40">
                      {corLabel && (
                        <span className="inline-flex items-center rounded-md bg-card border border-border px-1.5 py-0.5 text-[10px] font-medium text-foreground">
                          <span className="text-muted-foreground mr-1">Cor:</span>{corLabel}
                        </span>
                      )}
                      {generoLabel && (
                        <span className="inline-flex items-center rounded-md bg-card border border-border px-1.5 py-0.5 text-[10px] font-medium text-foreground">
                          <span className="text-muted-foreground mr-1">Gênero:</span>{generoLabel}
                        </span>
                      )}
                    </div>
                  )}

                  {temAbas && (
                    <div className={`flex flex-wrap gap-1 px-3 pt-2 pb-1 ${corLabel || generoLabel ? "" : "bg-muted/40"}`}>
                      {grupoItens.map((it, i) => (
                        <button
                          key={it.id_anuncio_item}
                          type="button"
                          onClick={() => setAbaAtiva((prev) => ({ ...prev, [chave]: it.id_anuncio_item }))}
                          className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors ${
                            it.id_anuncio_item === idAtivo
                              ? "bg-primary text-white border-primary"
                              : "bg-card text-muted-foreground border-border hover:bg-muted"
                          }`}
                          title={it.status_anuncio_item !== "ativo" ? `Status: ${STATUS_OPCOES.find((o) => o.value === it.status_anuncio_item)?.label}` : undefined}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT_CLASSE[it.status_anuncio_item]}`} />
                          {labelTamanho(it, i)}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className={`p-3 transition-colors ${encerrado ? "bg-muted/40 opacity-70" : ""}`}>
                    <div className="flex items-start gap-3">
                      <div className="h-14 w-14 rounded-lg bg-muted border border-border flex-shrink-0 overflow-hidden">
                        {item.imagens[0] ? (
                          <img src={item.imagens[0].url_imagem} alt="" className="h-full w-full object-cover" loading="lazy" />
                        ) : (
                          <div className="h-full w-full flex items-center justify-center">
                            <Megaphone className="h-4 w-4 text-border" />
                          </div>
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        {!temAbas && !corLabel && badges.length > 0 ? (
                          <div className="flex flex-wrap gap-1 mb-1">
                            {badges.map((b) => (
                              <span
                                key={b.chave}
                                className="inline-flex items-center rounded-md bg-muted border border-border px-1.5 py-0.5 text-[10px] font-medium text-foreground"
                              >
                                <span className="text-muted-foreground mr-1">{b.label}:</span>{b.valor}
                              </span>
                            ))}
                          </div>
                        ) : !temAbas && !corLabel ? (
                          <p className="text-sm font-medium text-foreground truncate" title={item.nome_anuncio_item ?? ""}>
                            {item.nome_anuncio_item || "Item único"}
                          </p>
                        ) : null}
                        {item.permalink_anuncio_item ? (
                          <a
                            href={item.permalink_anuncio_item}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Ver anúncio no Mercado Livre"
                            className="inline-flex items-center gap-1 text-[10px] text-muted-foreground font-mono truncate hover:text-primary hover:underline"
                          >
                            {item.codigo_anuncio_item}
                            <ArrowSquareOut size={10} className="flex-shrink-0" />
                          </a>
                        ) : (
                          <p className="text-[10px] text-muted-foreground font-mono truncate">{item.codigo_anuncio_item}</p>
                        )}
                      </div>

                      {ehFamilia && (
                        <div className="flex-shrink-0">
                          {encerrado ? (
                            <span className={`inline-flex items-center px-2 py-1 rounded-md text-[11px] font-semibold border ${STATUS_ITEM_CLASSE.encerrado}`}>
                              Encerrado
                            </span>
                          ) : (
                            <div className="flex rounded-lg border border-border overflow-hidden text-[11px]">
                              {STATUS_ITEM_OPCOES.map((opt) => (
                                <button
                                  key={opt.value}
                                  type="button"
                                  disabled={opt.value === "ativo" && semEstoque}
                                  title={opt.value === "ativo" && semEstoque ? "Sem estoque: informe uma quantidade para ativar" : undefined}
                                  onClick={() => atualizarStatusItem(item.id_anuncio_item, opt.value)}
                                  className={`px-2.5 py-1.5 font-semibold transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
                                    item.status_anuncio_item === opt.value
                                      ? opt.value === "ativo"
                                        ? "bg-emerald-600 text-white"
                                        : "bg-amber-500 text-white"
                                      : "bg-muted text-muted-foreground hover:bg-muted/70"
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-3 mt-3">
                      <div className="flex flex-col gap-1 flex-1">
                        <label className="text-[10px] font-semibold text-muted-foreground uppercase">Preço (R$)</label>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          disabled={encerrado}
                          value={item.valor_venda_anuncio_item}
                          onChange={(e) => atualizarItem(item.id_anuncio_item, "valor_venda_anuncio_item", Number(e.target.value))}
                          className="w-full border border-border rounded-lg px-2 py-1.5 text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
                        />
                      </div>

                      <div className="flex flex-col gap-1 flex-1">
                        <label className="text-[10px] font-semibold text-muted-foreground uppercase">Estoque</label>
                        <input
                          type="number"
                          min={0}
                          step="1"
                          disabled={encerrado}
                          value={item.quantidade_anuncio_item}
                          onChange={(e) => atualizarItem(item.id_anuncio_item, "quantidade_anuncio_item", Number(e.target.value))}
                          className={`w-full border rounded-lg px-2 py-1.5 text-sm bg-muted focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50 ${
                            semEstoque && !encerrado ? "border-amber-300" : "border-border"
                          }`}
                        />
                      </div>
                    </div>

                    {semEstoque && !encerrado && (
                      <p className="flex items-center gap-1 text-[11px] text-amber-700 mt-2">
                        <WarningCircle size={12} weight="fill" /> Sem estoque{item.status_anuncio_item === "ativo" ? " — o Mercado Livre pausa automaticamente" : ""}.
                      </p>
                    )}

                    {!encerrado && (
                      <div className="mt-3">
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="text-[10px] font-semibold text-muted-foreground uppercase">
                            Imagens {temAbas && `— ${labelTamanho(item, grupoItens.indexOf(item))}`}
                          </label>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-6 px-2 gap-1 text-[11px]"
                            disabled={enviandoImagemItem === item.id_anuncio_item}
                            onClick={() => { setIdItemUpload(item.id_anuncio_item); inputImagemRef.current?.click(); }}
                          >
                            {enviandoImagemItem === item.id_anuncio_item ? <ArrowClockwise size={12} className="animate-spin" /> : <UploadSimple size={12} />}
                            Adicionar
                          </Button>
                        </div>

                        {item.imagens.length === 0 ? (
                          <div className="flex items-center justify-center gap-2 text-muted-foreground py-3 border border-dashed border-border rounded-lg text-[11px]">
                            <Megaphone className="h-4 w-4" /> Sem imagens — adicione ao menos uma
                          </div>
                        ) : (
                          <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
                            {item.imagens.map((img, i) => (
                              <div
                                key={img.id_imagem}
                                className={`group relative aspect-square rounded-lg overflow-hidden border ${i === 0 ? "border-primary ring-1 ring-primary" : "border-border"}`}
                              >
                                <img src={img.url_imagem} alt={`Imagem ${i + 1}`} className="h-full w-full object-cover" loading="lazy" />

                                {i === 0 && (
                                  <span className="absolute top-0.5 left-0.5 flex items-center gap-0.5 rounded bg-primary/90 px-1 py-0.5 text-[9px] font-semibold text-white">
                                    <Star size={9} weight="fill" />
                                  </span>
                                )}

                                <div className="absolute inset-0 flex flex-col justify-between p-0.5 opacity-0 group-hover:opacity-100 transition-opacity bg-black/30">
                                  <div className="flex justify-end">
                                    <button
                                      type="button"
                                      onClick={() => removerImagemItem(item.id_anuncio_item, i)}
                                      title="Remover"
                                      className="p-1 rounded bg-card/90 text-destructive hover:bg-card"
                                    >
                                      <Trash size={11} />
                                    </button>
                                  </div>
                                  <div className="flex items-center justify-between gap-0.5">
                                    <button
                                      type="button"
                                      onClick={() => moverImagemItem(item.id_anuncio_item, i, -1)}
                                      disabled={i === 0}
                                      title="Mover para trás"
                                      className="p-1 rounded bg-card/90 text-foreground hover:bg-card disabled:opacity-30"
                                    >
                                      <CaretLeft size={11} />
                                    </button>
                                    {i !== 0 && (
                                      <button
                                        type="button"
                                        onClick={() => definirCapaItem(item.id_anuncio_item, i)}
                                        title="Definir como capa"
                                        className="p-1 rounded bg-card/90 text-primary hover:bg-card"
                                      >
                                        <Star size={11} />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => moverImagemItem(item.id_anuncio_item, i, 1)}
                                      disabled={i === item.imagens.length - 1}
                                      title="Mover para frente"
                                      className="p-1 rounded bg-card/90 text-foreground hover:bg-card disabled:opacity-30"
                                    >
                                      <CaretRight size={11} />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Ações */}
      <div className="flex justify-end gap-2">
        <Button onClick={salvar} disabled={salvando} className="gap-2">
          <FloppyDisk size={16} />
          {salvando ? "Salvando..." : "Salvar alterações"}
        </Button>
        <Button variant="outline" onClick={() => navigate("/anuncios")} disabled={salvando}>
          Cancelar
        </Button>
      </div>
    </div>
  );
};

export default AdsEdit;
