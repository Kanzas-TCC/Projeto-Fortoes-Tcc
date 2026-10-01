const MAX_TENTATIVAS_LIVRES = 3;
const LOCKOUT_BASE_MS = 30_000; // 30s na 4ª tentativa
const LOCKOUT_MAX_MS = 15 * 60_000; // teto de 15 min

interface EntradaIP {
  tentativas: number;
  bloqueadoAte: number; // timestamp ms
}

const tentativas = new Map<string, EntradaIP>();

const calcularLockout = (tentativaAtual: number): number => {
  const fator = tentativaAtual - MAX_TENTATIVAS_LIVRES;
  return Math.min(LOCKOUT_BASE_MS * Math.pow(2, fator - 1), LOCKOUT_MAX_MS);
};

export const verificarRateLimit = (ip: string): void => {
  const agora = Date.now();
  const entrada = tentativas.get(ip);

  if (entrada && agora < entrada.bloqueadoAte) {
    const restanteSegundos = Math.ceil((entrada.bloqueadoAte - agora) / 1000);
    throw {
      status: 429,
      message: `Muitas tentativas. Aguarde ${restanteSegundos} segundo${restanteSegundos !== 1 ? "s" : ""}.`,
      details: { aguardeSegundos: restanteSegundos },
    };
  }
};

export const registrarFalha = (ip: string): void => {
  const agora = Date.now();
  const entrada = tentativas.get(ip) ?? { tentativas: 0, bloqueadoAte: 0 };

  // se o bloqueio anterior já expirou, reseta contagem ao valor limite
  // (mantém o histórico de reincidência sem punir quem esperou muito)
  if (entrada.bloqueadoAte > 0 && agora >= entrada.bloqueadoAte) {
    entrada.tentativas = MAX_TENTATIVAS_LIVRES;
    entrada.bloqueadoAte = 0;
  }

  entrada.tentativas += 1;

  if (entrada.tentativas > MAX_TENTATIVAS_LIVRES) {
    entrada.bloqueadoAte = agora + calcularLockout(entrada.tentativas);
  }

  tentativas.set(ip, entrada);
};

export const registrarSucesso = (ip: string): void => {
  tentativas.delete(ip);
};
