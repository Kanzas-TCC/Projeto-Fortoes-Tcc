import { useState } from "react";
import { CalendarBlank, CaretDown, Check } from "@phosphor-icons/react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { PeriodoModel, PresetPeriodoModel } from "@/model/periodoModel";

const iso = (data: Date) => {
  // toISOString() converteria para UTC e, à noite no fuso do Brasil, devolveria o dia seguinte.
  // Montar a string a partir dos campos locais mantém a data que o usuário vê na tela.
  const mes = String(data.getMonth() + 1).padStart(2, "0");
  const dia = String(data.getDate()).padStart(2, "0");
  return `${data.getFullYear()}-${mes}-${dia}`;
};

const diasAtras = (dias: number) => {
  const data = new Date();
  data.setDate(data.getDate() - dias);
  return iso(data);
};

const intervaloDoPreset = (preset: Exclude<PresetPeriodoModel, "personalizado">): { de: string; ate: string } => {
  const hoje = iso(new Date());
  switch (preset) {
    case "dia":
      return { de: hoje, ate: hoje };
    case "semana":
      return { de: diasAtras(6), ate: hoje };
    case "mes":
      return { de: diasAtras(29), ate: hoje };
    case "tudo":
    default:
      return { de: "", ate: "" };
  }
};

const PRESETS: { chave: Exclude<PresetPeriodoModel, "personalizado">; label: string }[] = [
  { chave: "tudo", label: "Todo o período" },
  { chave: "dia", label: "Último dia" },
  { chave: "semana", label: "Última semana" },
  { chave: "mes", label: "Último mês" },
];

const formatarDataCurta = (valorIso: string) => {
  const [ano, mes, dia] = valorIso.split("-");
  return `${dia}/${mes}/${ano}`;
};

const rotuloDoPeriodo = (periodo: PeriodoModel) => {
  if (periodo.preset !== "personalizado") {
    return PRESETS.find((p) => p.chave === periodo.preset)?.label ?? "Todo o período";
  }
  if (periodo.de && periodo.ate) return `${formatarDataCurta(periodo.de)} – ${formatarDataCurta(periodo.ate)}`;
  if (periodo.de) return `A partir de ${formatarDataCurta(periodo.de)}`;
  if (periodo.ate) return `Até ${formatarDataCurta(periodo.ate)}`;
  return "Personalizado";
};

const campoData =
  "w-full px-3 py-2 border border-border rounded-lg bg-background text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring";

/**
 * Controle único de período do Financeiro: um botão que abre atalhos prontos (último dia, semana,
 * mês) e, no mesmo painel, o intervalo personalizado. Os dois campos são <input type="date">
 * nativos de propósito — o usuário pode digitar a data ou abrir o calendário do navegador, sem
 * trazer uma biblioteca de calendário só para isso.
 */
const FiltroPeriodo = ({ periodo, onChange }: { periodo: PeriodoModel; onChange: (p: PeriodoModel) => void }) => {
  const [aberto, setAberto] = useState(false);

  const aplicarPreset = (chave: Exclude<PresetPeriodoModel, "personalizado">) => {
    onChange({ preset: chave, ...intervaloDoPreset(chave) });
    setAberto(false);
  };

  // Um lado do intervalo pode ficar vazio de propósito: "a partir de 01/09" e "até 30/09" são
  // filtros válidos, e o backend trata cada limite de forma independente.
  const aplicarPersonalizado = (de: string, ate: string) => onChange({ preset: "personalizado", de, ate });

  return (
    <Popover open={aberto} onOpenChange={setAberto}>
      <PopoverTrigger className="inline-flex items-center gap-2 px-3 py-2.5 border border-border rounded-lg bg-background text-sm text-foreground hover:bg-muted/60 transition-colors cursor-pointer focus:outline-none focus:ring-1 focus:ring-ring">
        <CalendarBlank size={16} className="text-muted-foreground shrink-0" />
        <span className="whitespace-nowrap">{rotuloDoPeriodo(periodo)}</span>
        <CaretDown size={12} className="text-muted-foreground shrink-0" />
      </PopoverTrigger>

      <PopoverContent className="w-72">
        <div className="p-1">
          {PRESETS.map(({ chave, label }) => (
            <button
              key={chave}
              type="button"
              onClick={() => aplicarPreset(chave)}
              className="flex w-full items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-sm text-foreground hover:bg-muted transition-colors cursor-pointer"
            >
              {label}
              {periodo.preset === chave && <Check size={14} className="text-primary" />}
            </button>
          ))}
        </div>

        <div className="border-t border-border mt-1.5 pt-3 px-2.5 pb-2.5">
          <p className="text-xs font-medium text-muted-foreground mb-2">Período personalizado</p>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground">De</span>
              <input
                type="date"
                value={periodo.de}
                max={periodo.ate || undefined}
                onChange={(e) => aplicarPersonalizado(e.target.value, periodo.ate)}
                className={campoData}
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-muted-foreground">Até</span>
              <input
                type="date"
                value={periodo.ate}
                min={periodo.de || undefined}
                onChange={(e) => aplicarPersonalizado(periodo.de, e.target.value)}
                className={campoData}
              />
            </label>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
};

export default FiltroPeriodo;
