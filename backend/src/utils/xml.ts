import { XMLParser } from "fast-xml-parser";
import { NFeItem, NFeParsed } from "../models/utils.js";

const nfeParser = () =>
    new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: "@_",
        isArray: (name) => name === "det",
        removeNSPrefix: true,
        textNodeName: "#text",
    });

function formatarCnpj(raw: string): string {
    return raw
        .replace(/\D/g, "")
        .replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
}

function extrairDadosInfNFe(infNFe: any): NFeParsed {
    const chNFe: string = String(infNFe["@_Id"] ?? "").replace("NFe", "");
    const fornecedor: string = infNFe.emit?.xNome ?? "Desconhecido";
    const cnpjFornecedor: string = formatarCnpj(String(infNFe.emit?.CNPJ ?? ""));
    const dataEmissao: string = String(infNFe.ide?.dhEmi ?? infNFe.ide?.dEmi ?? "").substring(0, 10);
    const numeroNota: string = String(infNFe.ide?.nNF ?? "").padStart(9, "0");
    const valorTotal: number = Number(infNFe.total?.ICMSTot?.vNF ?? 0);

    const detArray: any[] = Array.isArray(infNFe.det)
        ? infNFe.det
        : [infNFe.det].filter(Boolean);

    const itens: NFeItem[] = detArray.map((det: any) => {
        const prod = det.prod;
        const nItem: number = Number(det["@_nItem"] ?? 0);
        const id_item = Number(
            `${Number(chNFe.substring(9, 23)) % 1000000}${String(nItem).padStart(3, "0")}`,
        );
        const ean = String(prod.cEAN ?? "").replace(/\D/g, "") || null;
        const ncm = String(prod.NCM ?? "").replace(/\D/g, "") || null;
        const cest = String(prod.CEST ?? "").replace(/\D/g, "") || null;
        // cProd = código do produto no fornecedor; serve de SKU natural para casar reimportações.
        const codigoFornecedor = String(prod.cProd ?? "").trim() || null;

        return {
            id_item,
            nome: prod.xProd ?? "",
            quantidade: Number(prod.qCom ?? 0),
            valor: Number(prod.vUnCom ?? 0),
            ean: ean ? ean.substring(0, 13) : null,
            ncm: ncm ? ncm.substring(0, 8) : null,
            cest: cest ? cest.substring(0, 7) : null,
            codigo_fornecedor: codigoFornecedor ? codigoFornecedor.substring(0, 80) : null,
        };
    });

    return { codigo_nfe: chNFe, fornecedor, cnpj_fornecedor: cnpjFornecedor, data_emissao: dataEmissao, numero_nota: numeroNota, valor_total: valorTotal, itens };
}

// Aceita procNFe (com protocolo) ou NFe puro
export const parseNFeXmlDireto = (xmlString: string): NFeParsed => {
    const parsed = nfeParser().parse(xmlString);

    const infNFe =
        parsed?.nfeProc?.NFe?.infNFe ??
        parsed?.NFe?.infNFe;

    if (!infNFe) {
        throw new Error(
            "XML inválido ou não reconhecido. Envie o arquivo XML da NF-e (procNFe).",
        );
    }

    return extrairDadosInfNFe(infNFe);
};
