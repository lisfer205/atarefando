"""
Lê a aba SERVIÇOS de um orçamento (modelo antigo) ou de uma tabela ajustada e gera o CSV de tarefas e preços
para o Bora Tarefa. Usa sempre os valores SEM IMPOSTO (SI), que são os pagos ao colaborador.

Dois layouts conhecidos:
  * "Now Laguna" (orçamento/ajuste): seções em A (ÁREA COMUM, TORRE A…), descrição em B, indicador em C,
    unidade em D, valor do indicador em E e SI por apto/pavimento/torre em F/G/H.
  * "Wish Gran Six": código em A (01.05), descrição em C, peso em D e SI por apto/pavimento/torre em E/F/G.

Regra de nível (revisável no app):
  * serviço de área comum (ASC) → 'verba', valor = SI da torre (total);
  * serviço da torre → 'pavimento', valor = SI do pavimento; o líder escolhe os aptos e o app sugere o %;
  * serviço da torre que só existe uma vez (cobertura, barrilete, casa de bombas…) → 'torre', valor = SI da torre.

Uso:
  python importar_tabela_servicos.py "<arquivo.xlsx>" <SIGLA_OBRA> saida.csv
"""
import csv
import re
import sys
import warnings

import openpyxl

warnings.filterwarnings("ignore")

UMA_VEZ_POR_TORRE = re.compile(
    r"COBERTURA|BARRILETE|CASA DE (BOMBAS|M[ÁA]QUINAS)|RESERVAT[ÓO]RIO|\bDG\b|FOSSO|ANEL DE EQUALIZA|"
    r"ENTERRADO NO SOLO|BOMBA DE INC[ÊE]NDIO|PRUMADAS EL[ÉE]TRICAS DE ALIMENTA",
    re.I,
)

DISCIPLINAS = [
    (r"\bSPDA\b", "SPDA"),
    (r"\bSIS\b|SISTEMAS|INTERFONE|CFTV", "SIS"),
    (r"\bG[ÁA]S\b", "GAS"),
    (r"\bINC\b|INC[ÊE]NDIO", "INC"),
    (r"\bHID\b|\bHDS\b|HIDR|ESGOTO|[ÁA]GUA|PEX|LOU[ÇC]AS|METAIS|PLUVIA", "HDS"),
    (r"\bELE\b|EL[ÉE]TRIC|ENFIA|QDLF|QUADRO|ILUMINA|LUMIN", "ELE"),
]


def disciplina(texto):
    for padrao, sigla in DISCIPLINAS:
        if re.search(padrao, texto, re.I):
            return sigla
    return "OUTROS"


def num(v):
    return float(v) if isinstance(v, (int, float)) else None


def limpa(v):
    return " ".join(str(v).split()) if v is not None else ""


def ler(caminho):
    wb = openpyxl.load_workbook(caminho, data_only=True, read_only=True)
    ws = wb["SERVIÇOS"]
    linhas = [list(r) + [None] * 30 for r in ws.iter_rows(values_only=True)]

    # Detecta o layout pelo cabeçalho
    layout_wgs = any(limpa(r[0]).upper() == "CÓDIGOS" for r in linhas[:30])
    itens, secao, grupo = [], "", ""

    for i, r in enumerate(linhas, 1):
        if layout_wgs:
            codigo, desc = limpa(r[0]), limpa(r[2])
            if codigo and not desc:
                if not re.match(r"^\d", codigo) and codigo.upper() not in ("SUBTOTAL", "CÓDIGOS", "VALOR TOTAL DO APARTAMENTO"):
                    grupo = codigo
                continue
            if not desc or not re.match(r"^\d+\.\d+", codigo):
                continue
            apto, pav, torre = num(r[4]), num(r[5]), num(r[6])
            indicador = ""
            area_comum = bool(re.search(r"\bASC\b", desc))
            secao_item = "ÁREA COMUM" if area_comum else "TORRE"
        else:
            if limpa(r[0]) and not limpa(r[1]):
                secao = limpa(r[0])
                continue
            desc = limpa(r[1])
            if not desc or desc.upper().startswith("DESCRIÇÃO"):
                continue
            apto, pav, torre = num(r[5]), num(r[6]), num(r[7])
            if apto is None and pav is None and torre is None:
                if not limpa(r[3]):
                    grupo = desc
                continue
            codigo, indicador = "", limpa(r[2])
            secao_item = secao
            area_comum = "TORRE" not in secao.upper()

        if area_comum:
            nivel, valor = "verba", torre
        elif UMA_VEZ_POR_TORRE.search(desc):
            nivel, valor = "torre", torre
        else:
            nivel, valor = "pavimento", pav

        if valor is None or valor <= 0:
            continue

        itens.append({
            "linha": i,
            "secao": secao_item,
            "torre": secao_item if secao_item.upper().startswith("TORRE ") else "",
            "grupo": grupo,
            "codigo": codigo,
            "descricao": desc,
            "disciplina": disciplina(f"{desc} {grupo}"),
            "indicador": indicador,
            "nivel": nivel,
            "valor_si": round(valor, 2),
            "si_apto": round(apto, 2) if apto else "",
            "si_pavimento": round(pav, 2) if pav else "",
            "si_torre": round(torre, 2) if torre else "",
        })
    return itens


def main():
    if len(sys.argv) != 4:
        print(__doc__)
        sys.exit(1)
    caminho, obra, saida = sys.argv[1:]
    itens = ler(caminho)
    with open(saida, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=["obra"] + list(itens[0].keys()), delimiter=";")
        w.writeheader()
        for it in itens:
            w.writerow({"obra": obra, **it})

    from collections import Counter
    print(f"{len(itens)} tarefas → {saida}")
    print("por nível:", dict(Counter(i["nivel"] for i in itens)))
    print("por disciplina:", dict(Counter(i["disciplina"] for i in itens)))
    print("por seção:", dict(Counter(i["secao"] for i in itens)))


if __name__ == "__main__":
    main()
