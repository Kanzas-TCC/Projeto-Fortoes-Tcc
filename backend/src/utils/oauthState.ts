import { randomBytes } from "node:crypto";

// Defesa contra CSRF no callback OAuth do Mercado Livre: sem isso, um atacante pode autorizar a
// própria conta ML e mandar o próprio "code" direto para /api/anuncios/callback (rota pública, sem
// exigirAutenticacao — o ML não manda cookie nenhum de volta) e sequestrar a única integração ML
// do sistema. O state é gerado só quando uma rota autenticada (gerarUrlAutorizacao/iniciarLogin)
// inicia o fluxo, e o callback só troca o code se o state bater com um valor emitido por nós — uso
// único, expira sozinho.
const TTL_MS = 10 * 60_000; // 10 min: tempo de sobra para o usuário autorizar no ML e voltar

const statesEmitidos = new Map<string, number>(); // state -> expira em (timestamp ms)

const limparExpirados = () => {
    const agora = Date.now();
    for (const [state, expiraEm] of statesEmitidos) {
        if (agora >= expiraEm) statesEmitidos.delete(state);
    }
};

export const emitirState = (): string => {
    limparExpirados();
    const state = randomBytes(24).toString("base64url");
    statesEmitidos.set(state, Date.now() + TTL_MS);
    return state;
};

// Uso único: consome o state ao validar, para o mesmo link de callback não poder ser reaproveitado.
export const consumirState = (state: string | undefined | null): boolean => {
    if (!state) return false;
    const expiraEm = statesEmitidos.get(state);
    statesEmitidos.delete(state);
    if (!expiraEm) return false;
    return Date.now() < expiraEm;
};
