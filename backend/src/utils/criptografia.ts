import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const algoritmo = "aes-256-gcm";

const obterChaveCriptografia = () => {
    const chaveBase64 = process.env.APP_ENCRYPTION_KEY;

    if (!chaveBase64) {
        throw new Error("Configure APP_ENCRYPTION_KEY no .env");
    }

    const chave = Buffer.from(chaveBase64, "base64");

    if (chave.length !== 32) {
        throw new Error("APP_ENCRYPTION_KEY deve ser uma chave base64 de 32 bytes");
    }

    return chave;
};

export const criptografarTexto = (texto: string) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv(algoritmo, obterChaveCriptografia(), iv);
    const criptografado = Buffer.concat([
        cipher.update(texto, "utf8"),
        cipher.final(),
    ]);
    const tag = cipher.getAuthTag();

    return [
        "v1",
        iv.toString("base64"),
        tag.toString("base64"),
        criptografado.toString("base64"),
    ].join(":");
};

export const descriptografarTexto = (valorCriptografado: string) => {
    const [versao, ivBase64, tagBase64, conteudoBase64] = valorCriptografado.split(":");

    if (versao !== "v1" || !ivBase64 || !tagBase64 || !conteudoBase64) {
        throw new Error("Valor criptografado em formato invalido");
    }

    const decipher = createDecipheriv(
        algoritmo,
        obterChaveCriptografia(),
        Buffer.from(ivBase64, "base64"),
    );

    decipher.setAuthTag(Buffer.from(tagBase64, "base64"));

    return Buffer.concat([
        decipher.update(Buffer.from(conteudoBase64, "base64")),
        decipher.final(),
    ]).toString("utf8");
};
