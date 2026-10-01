export type PresetPeriodoModel = "tudo" | "dia" | "semana" | "mes" | "personalizado";

export interface PeriodoModel {
  preset: PresetPeriodoModel;
  // Sempre no formato ISO (aaaa-mm-dd), que é o que a API espera e o que <input type="date"> usa.
  // Vazio significa "sem limite" desse lado do intervalo.
  de: string;
  ate: string;
}

export const PERIODO_PADRAO: PeriodoModel = { preset: "tudo", de: "", ate: "" };
