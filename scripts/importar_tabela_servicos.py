"""
Lê as abas de SERVIÇOS de um orçamento de instalações e gera o CSV de tarefas e preços para o Atarefando
(obra → Tarefas e preços). Usa os valores SEM IMPOSTO (SI) quando a planilha separa com/sem imposto.

Como entende a planilha (conferido nos orçamentos do site de Instalação, dez/2026):
  * Abas: toda aba com "SERVIÇO" no nome. O resto do nome diz o que ela é:
      - "SERVIÇOS"                          → a obra inteira (seções ÁREA COMUM / TORRE A… dentro dela);
      - "SERVIÇOS TORRE A", "SERVIÇOS TAB", "SERVIÇOS TC" → uma torre (TAB = Torre AB, TC = Torre C);
      - "SERVIÇOS ASC", "SERVIÇOS EMBASAMENTO"            → área comum;
      - "SERVIÇOS - <NOME DA OBRA>"                       → a obra (se o nome está no nome do arquivo);
        "SERVIÇOS - <SIGLA>" de outra obra no orçamento   → referência de outra obra: ignorada;
      - "(2)", "PASSAR P/…", "RASCUNHO"                    → cópia/rascunho: ignorada se houver a original.
    Se existem abas por torre/área comum, a aba geral "SERVIÇOS" é ignorada (costuma ser cópia de outra obra).
  * Colunas: achadas pelo cabeçalho, em qualquer posição: APTO (ou CASA / RATEIO POR APARTAMENTO),
    PAVIMENTO (PVTO / RATEIO POR PAVIMENTO) e TORRE(S) (ou TOTAL / EMPREENDIMENTO / RATEIO TOTAL).
    Quando há dois grupos (sem e com imposto), usa o de "SEM IMPOSTO" / "SI" / "S/I".
    Se a coluna da torre é na verdade o total das torres (orçamentos antigos), divide pelo nº de torres.
  * Linhas de SUBTOTAL / VALOR TOTAL e serviços sem valor são puladas.

Regra de nível (revisável no app):
  * serviço de área comum (ASC) → 'verba', valor = valor total do serviço;
  * serviço da torre → 'pavimento', valor = valor do pavimento; o líder escolhe os aptos e o app sugere o %;
  * serviço da torre que só existe uma vez (cobertura, barrilete, casa de bombas…) → 'torre', valor = valor da torre.

Uso (ou pela Central de Comandos → Orçamentos → Tabela de preços do Atarefando):
  python importar_tabela_servicos.py --planilha "<arquivo.xlsx>" [--obra S36] [--saida saida.csv] [--abas "SERVIÇOS TAB, SERVIÇOS TC"]
  python importar_tabela_servicos.py "<arquivo.xlsx>" <SIGLA_OBRA> saida.csv   (forma antiga)

Cópia do script do repositório do Atarefando (scripts/importar_tabela_servicos.py), ampliada para todos os layouts.
"""
import csv
import re
import statistics
import sys
import unicodedata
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

LINHA_TOTAL = re.compile(r"^(SUB)?TOTAL|VALOR TOTAL|^AREA COMUM DA TORRE - ASC$|^TOTAL\b")
AREA_COMUM = re.compile(r"\bASC\b|AREA COMUM|EMBASAMENTO")
SECAO_AREA_COMUM = re.compile(r"^(AREAS? COMU(M|NS)|ASC|EMBASAMENTO)$")   # título de seção inteiro
RASCUNHO = re.compile(r"\(\d+\)|PASSAR|RASCUNHO|ANTIG|OBSOLET|TESTE|COPIA")


def disciplina(texto):
    for padrao, sigla in DISCIPLINAS:
        if re.search(padrao, texto, re.I):
            return sigla
    return "OUTROS"


def norm(v):
    """Maiúsculas, sem acento e espaços simples (para comparar rótulos)."""
    if v is None:
        return ""
    s = unicodedata.normalize("NFKD", str(v)).encode("ascii", "ignore").decode()
    return " ".join(s.upper().split())


def limpa(v):
    return " ".join(str(v).split()) if v is not None else ""


def num(v):
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


# ---------------------------------------------------------------------------
# Nome da aba
# ---------------------------------------------------------------------------
def classificar_aba(titulo, nome_arquivo):
    """Devolve dict com tipo ('geral' | 'torre' | 'asc' | 'referencia' | 'resumo'), torre e rascunho."""
    t = norm(titulo)
    info = {"titulo": titulo, "tipo": "geral", "torre": "", "rascunho": bool(RASCUNHO.search(t)), "obs": ""}
    if "RESUMO" in t:
        info["tipo"] = "resumo"
        return info
    resto = re.sub(r"^.*?SERVICOS?\b", "", t).strip()
    resto = re.sub(r"\(\d+\).*$", "", resto).strip()           # "(2)- PASSAR P LEID"
    resto_sem_traco = resto.lstrip("- ").strip()
    m = re.match(r"^TORRE\s+([A-Z0-9]{1,3})\b", resto_sem_traco)
    m2 = re.match(r"^T([A-Z]{1,2}|\d{1,2})$", resto_sem_traco)
    if m or m2:
        info["tipo"] = "torre"
        info["torre"] = "TORRE " + (m or m2).group(1)
    elif AREA_COMUM.search(resto_sem_traco):
        info["tipo"] = "asc"
    elif resto.startswith("-") and resto_sem_traco:
        # "SERVIÇOS - <NOME DA OBRA>": é desta obra se o nome aparece no nome do arquivo
        arq = norm(nome_arquivo)
        palavras = [p for p in re.split(r"\W+", resto_sem_traco) if len(p) >= 3]
        if palavras and all(p in arq for p in palavras):
            info["obs"] = "nome da obra"
        else:
            info["tipo"] = "referencia"
    return info


# ---------------------------------------------------------------------------
# Cabeçalho: onde estão descrição, código e as colunas apto/pavimento/torre
# ---------------------------------------------------------------------------
def tipo_rotulo(r):
    if re.match(r"^(APTO|APARTAMENTO|CASA|RATEIO POR APARTAMENTO)\b", r):
        return "apto"
    if re.match(r"^(PAV|PVTO|RATEIO POR PAVIMENTO)", r):
        return "pav"
    if re.match(r"^TORRES?\b", r):
        return "torre"
    if re.match(r"^(TOTAL|EMPREENDIMENTO|VALOR DO RATEIO TOTAL)", r):
        return "total"
    return None


def achar_cabecalho(linhas):
    for i, r in enumerate(linhas[:45]):
        rot = [norm(v) for v in r]
        tipos = [tipo_rotulo(x) for x in rot]
        if "apto" not in tipos or "pav" not in tipos:
            continue
        # grupos apto → pav → torre/total, da esquerda para a direita
        grupos = []
        for j, tp in enumerate(tipos):
            if tp != "apto":
                continue
            pav = next((k for k in range(j + 1, min(j + 4, len(tipos))) if tipos[k] == "pav"), None)
            if pav is None:
                continue
            tor = next((k for k in range(pav + 1, min(pav + 4, len(tipos))) if tipos[k] in ("torre", "total")), None)
            si = bool(re.search(r"\bS/?I\b", rot[j]))
            grupos.append({"apto": j, "pav": pav, "torre": tor,
                           "total": tor is not None and tipos[tor] == "total",
                           "rotulo_torre": rot[tor] if tor is not None else "", "si": si})
        if not grupos:
            continue
        # SEM IMPOSTO / COM IMPOSTO numa das 3 linhas acima (ou na mesma)
        sem = com = None
        for k in range(max(0, i - 3), i + 1):
            for j, v in enumerate(linhas[k]):
                x = norm(v)
                if "SEM IMPOSTO" in x and sem is None:
                    sem = j
                elif "COM IMPOSTO" in x and com is None:
                    com = j
        escolhido, sem_imposto = None, None
        com_si = [g for g in grupos if g["si"]]
        if com_si:
            escolhido, sem_imposto = com_si[0], True
        elif sem is not None:
            dentro = [g for g in grupos if g["apto"] >= sem and (com is None or com < sem or g["apto"] < com)]
            if dentro:
                escolhido, sem_imposto = dentro[0], True
        if escolhido is None:
            escolhido = grupos[0]
            sem_imposto = False if com is not None and com <= escolhido["apto"] else None
        # descrição / código / indicador: na linha do rótulo ou até 3 acima
        desc = cod = ind = None
        for k in range(i, max(-1, i - 4), -1):
            for j, v in enumerate(linhas[k]):
                x = norm(v)
                if desc is None and x.startswith("DESCRI"):
                    desc = j
                elif cod is None and x.startswith("CODIGO"):
                    cod = j
                elif ind is None and x in ("INDICADOR", "INDICADOR BASE"):
                    ind = j
        if desc is None:
            continue
        return {"linha": i, "grupo": escolhido, "sem_imposto": sem_imposto, "desc": desc, "cod": cod, "ind": ind}
    return None


def metadados(linhas, ate):
    """TORRE:, NÚMERO DE UNIDADES, APTOS POR PAVIMENTO… do topo da aba."""
    m = {}
    chaves = {"TORRE": "torres", "NUMERO DE UNIDADES": "unidades", "NUMERO DE PAVIMENTOS": "pavimentos",
              "APTOS POR PAVIMENTO": "aptos_pav", "PAVIMENTO POR TORRE": "pav_torre"}
    for r in linhas[:ate]:
        for j, v in enumerate(r):
            x = norm(v).rstrip(":").strip()
            if x in chaves and chaves[x] not in m:
                val = next((num(w) for w in r[j + 1:j + 3] if num(w) is not None), None)
                if val:
                    m[chaves[x]] = val
    return m


# ---------------------------------------------------------------------------
# Leitura de uma aba
# ---------------------------------------------------------------------------
def ler_aba(ws, info):
    linhas = [list(r) + [None] * 40 for r in ws.iter_rows(values_only=True, max_col=40)]
    cab = achar_cabecalho(linhas)
    if not cab:
        return None, "não achei o cabeçalho (APTO / PAVIMENTO / DESCRIÇÃO)"
    g = cab["grupo"]
    meta = metadados(linhas, cab["linha"])
    itens = []
    area = "asc" if info["tipo"] == "asc" else "torre"
    torre = info["torre"]
    grupo = ""
    # a seção inicial pode estar logo acima do cabeçalho (ex.: "ÁREA COMUM" na linha logo acima)
    if info["tipo"] == "geral":
        for r in linhas[max(0, cab["linha"] - 4):cab["linha"]]:
            if any(SECAO_AREA_COMUM.match(norm(v)) for v in r):
                area = "asc"

    for i in range(cab["linha"] + 1, len(linhas)):
        r = linhas[i]
        desc = limpa(r[cab["desc"]])
        cod = limpa(r[cab["cod"]]) if cab["cod"] is not None else ""
        apto, pav = num(r[g["apto"]]), num(r[g["pav"]])
        tor = num(r[g["torre"]]) if g["torre"] is not None else None
        tem_valor = any(v for v in (apto, pav, tor))
        # texto da linha (descrição ou, se vazia, a 1ª célula com texto: títulos de seção ficam em A ou B)
        texto = desc or next((limpa(v) for v in r[:cab["desc"] + 1] if isinstance(v, str) and v.strip()), "")
        if not texto:
            continue
        nt = norm(texto)
        if LINHA_TOTAL.search(nt) or LINHA_TOTAL.search(norm(cod)):
            continue
        if not tem_valor:
            if not nt.startswith("SERVI") and not re.match(r"^[\d.,]+$", nt):
                # título de seção
                grupo = texto
                if info["tipo"] == "geral":
                    mt = re.match(r"^TORRE\s+([A-Z0-9]{1,3})$", nt)
                    if mt:
                        area, torre = "torre", "TORRE " + mt.group(1)
                    elif SECAO_AREA_COMUM.match(nt):
                        area, torre = "asc", ""
                    elif nt in ("TORRE", "TORRES"):
                        area = "torre"
            continue
        if not desc or re.match(r"^[\d.,]+$", nt):
            continue
        itens.append({"linha": i + 1, "desc": desc, "cod": cod if re.match(r"^\d+(\.\d+)+$", cod) else "",
                      "ind": limpa(r[cab["ind"]]) if cab["ind"] is not None else "",
                      # "- ASC" na descrição vale como área comum, exceto dentro da seção de uma torre nomeada
                      "grupo": grupo,
                      "area": "asc" if (area == "asc" or (not torre and re.search(r"\bASC\b", nt))) else "torre",
                      "torre": torre, "apto": apto, "pav": pav, "tor": tor})

    # a coluna "TORRE(S)" é o total do empreendimento? (ex.: 3 torres e TORRES = soma das 3)
    n_torres = int(meta.get("torres") or 1)
    divide = 1
    if g["torre"] is not None and n_torres > 1:
        if g["total"]:
            divide = n_torres
        else:
            razoes = [x["tor"] / x["pav"] for x in itens if x["area"] == "torre" and x["pav"] and x["tor"]]
            if razoes and meta.get("unidades") and meta.get("aptos_pav"):
                r = statistics.median(razoes)
                pav_total = meta["unidades"] / meta["aptos_pav"]
                if abs(r - pav_total) < abs(r - pav_total / n_torres):
                    divide = n_torres
    return {"itens": itens, "cab": cab, "meta": meta, "divide": divide, "n_torres": n_torres}, None


# ---------------------------------------------------------------------------
# Escolha das abas e montagem do CSV
# ---------------------------------------------------------------------------
def ler(caminho, abas_escolhidas=None, log=print):
    import os
    wb = openpyxl.load_workbook(caminho, data_only=True, read_only=True)
    nome_arq = os.path.basename(caminho)
    candidatas = [ws.title for ws in wb.worksheets if re.search(r"SERVI", norm(ws.title))]
    if not candidatas:
        log("Nenhuma aba com SERVIÇO no nome. Abas da planilha: " + ", ".join(wb.sheetnames))
        if any(norm(t) == "HISTOGRAMA" for t in wb.sheetnames):
            log("Esta planilha é do modelo novo de orçamento: os serviços estão no HISTOGRAMA, em horas, sem preço por "
                "apto/pavimento/torre. Para o Atarefando é preciso a tabela de preços dos serviços.")
        return []

    lidas, ignoradas = [], []
    for t in candidatas:
        info = classificar_aba(t, nome_arq)
        if abas_escolhidas is not None:
            if norm(t) not in abas_escolhidas:
                ignoradas.append((t, "fora da lista de abas pedida"))
                continue
        elif info["tipo"] == "resumo":
            ignoradas.append((t, "resumo"))
            continue
        res, erro = ler_aba(wb[t], info)
        if erro:
            ignoradas.append((t, erro))
            continue
        if not res["itens"]:
            ignoradas.append((t, "nenhum serviço com valor"))
            continue
        lidas.append((info, res))

    if abas_escolhidas is None:
        def tirar(cond, motivo):
            nonlocal lidas
            fora = [x for x in lidas if cond(x)]
            if fora and len(fora) < len(lidas):
                lidas = [x for x in lidas if not cond(x)]
                ignoradas.extend((x[0]["titulo"], motivo) for x in fora)
        tirar(lambda x: x[0]["rascunho"], "cópia ou rascunho de outra aba")
        tirar(lambda x: x[0]["tipo"] == "referencia", "parece ser de outra obra (o nome não está no nome do arquivo)")
        if any(x[0]["tipo"] in ("torre", "asc") for x in lidas):
            tirar(lambda x: x[0]["tipo"] in ("geral", "referencia"),
                  "a planilha tem abas por torre/área comum; esta aba geral fica de fora")
        gerais = [x for x in lidas if x[0]["tipo"] in ("geral", "referencia")]
        if len(gerais) > 1:
            gerais.sort(key=lambda x: (not x[1]["cab"]["sem_imposto"], not norm(x[0]["titulo"]).startswith("SERVI")))
            fica = gerais[0]
            for x in gerais[1:]:
                lidas.remove(x)
                ignoradas.append((x[0]["titulo"], f"mais de uma aba geral; usei \"{fica[0]['titulo']}\""))

    itens, vistos = [], {}
    for info, res in lidas:
        cab, div = res["cab"], res["divide"]
        imposto = {True: "sem imposto", False: "COM imposto (não achei colunas sem imposto)",
                   None: "a planilha não diz se é com ou sem imposto"}[cab["sem_imposto"]]
        extra = f"; coluna da torre = total de {res['n_torres']} torres, dividi por {div}" if div > 1 else ""
        log(f"  ✔ {info['titulo']}: {len(res['itens'])} serviços ({imposto}{extra})")
        for x in res["itens"]:
            por_torre = x["tor"] / div if x["tor"] else None
            # pavimento = torre: o valor é do serviço inteiro (alguns orçamentos), não de cada andar
            valor_unico = bool(x["pav"] and x["tor"] and abs(x["pav"] - x["tor"]) < 0.01)
            if x["area"] == "asc":
                nivel, valor = "verba", x["tor"] or x["pav"]
            elif (UMA_VEZ_POR_TORRE.search(x["desc"]) or valor_unico) and por_torre:
                nivel, valor = "torre", por_torre
            elif x["pav"]:
                nivel, valor = "pavimento", x["pav"]
            else:
                nivel, valor = "torre", por_torre
            if not valor or valor <= 0:
                continue
            torre = "" if nivel == "verba" else x["torre"]
            desc = x["desc"]
            chave = (norm(desc), nivel, torre)
            if chave in vistos:            # mesma descrição repetida na mesma torre/nível
                vistos[chave] += 1
                desc = f"{desc} ({vistos[chave]})"
            else:
                vistos[chave] = 1
            itens.append({
                "aba": info["titulo"],
                "linha": x["linha"],
                "secao": "ÁREA COMUM" if x["area"] == "asc" else (x["torre"] or "TORRE"),
                "torre": torre,
                "grupo": x["grupo"],
                "codigo": x["cod"],
                "descricao": desc,
                "disciplina": disciplina(f"{x['desc']} {x['grupo']}"),
                "indicador": x["ind"],
                "nivel": nivel,
                "valor_si": round(valor, 2),
                "si_apto": round(x["apto"], 2) if x["apto"] else "",
                "si_pavimento": round(x["pav"], 2) if x["pav"] else "",
                "si_torre": round(por_torre, 2) if por_torre else "",
            })
    for t, motivo in ignoradas:
        log(f"  ✘ {t}: ignorada ({motivo})")
    repetidas = sum(v - 1 for v in vistos.values() if v > 1)
    if repetidas:
        log(f"  ⚠ {repetidas} descrição(ões) repetida(s) na mesma torre ganharam (2), (3)… no fim do nome.")
    return itens


def main():
    import argparse
    from collections import Counter
    from pathlib import Path

    p = argparse.ArgumentParser(description="Gera o CSV de tarefas e preços do Atarefando a partir das abas de SERVIÇOS.")
    p.add_argument("planilha_pos", nargs="?", help=argparse.SUPPRESS)
    p.add_argument("obra_pos", nargs="?", help=argparse.SUPPRESS)
    p.add_argument("saida_pos", nargs="?", help=argparse.SUPPRESS)
    p.add_argument("--planilha", help="Orçamento .xlsx com as abas de SERVIÇOS")
    p.add_argument("--obra", default="", help="Sigla da obra (só informativa no CSV)")
    p.add_argument("--saida", help="CSV de saída (padrão: ao lado da planilha)")
    p.add_argument("--abas", help="Ler só estas abas, separadas por vírgula (padrão: escolha automática)")
    a = p.parse_args()

    caminho = a.planilha or a.planilha_pos
    obra = a.obra or a.obra_pos or ""
    if not caminho:
        print("Escolha a planilha do orçamento (.xlsx) no campo Planilha.")
        sys.exit(1)
    caminho = Path(caminho.strip('"'))
    if not caminho.exists():
        print(f"Não achei o arquivo: {caminho}")
        sys.exit(1)
    saida = a.saida or a.saida_pos or str(caminho.with_name(f"{caminho.stem} - tarefas Atarefando.csv"))
    abas = {norm(x) for x in a.abas.split(",") if x.strip()} if a.abas else None

    print(f"Lendo {caminho.name}…")
    itens = ler(str(caminho), abas)
    if not itens:
        print("\nNenhum serviço com valor foi encontrado. Confira se é o orçamento certo ou indique as abas no campo Abas.")
        sys.exit(1)
    with open(saida, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=["obra"] + list(itens[0].keys()), delimiter=";")
        w.writeheader()
        for it in itens:
            w.writerow({"obra": obra, **it})

    print(f"\n{len(itens)} tarefas → {saida}")
    print("por nível:", dict(Counter(i["nivel"] for i in itens)))
    print("por torre:", dict(Counter(i["torre"] or "(todas / área comum)" for i in itens)))
    print("por disciplina:", dict(Counter(i["disciplina"] for i in itens)))
    torres = sorted({i["torre"] for i in itens if i["torre"]})
    print()
    if torres:
        print("Antes de importar, cadastre no Atarefando as torres: " + ", ".join(torres) + ".")
    print("Próximo passo: no Atarefando, abra a obra → Tarefas e preços → envie este CSV.")


if __name__ == "__main__":
    main()
