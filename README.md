# Atarefando

Lançamento de tarefas da mão de obra de instalações da **Surya Instal (CC 951)**.
PWA em React + Vite, publicada no GitHub Pages, com banco, login e permissões no **Supabase**.

> A especificação completa fica no OneDrive: `10 - Automações e Ferramentas/Atarefando/Atarefando — Especificação.md`.

## Onde está cada coisa

| Pasta | Conteúdo |
| --- | --- |
| `supabase/migrations/` | Esquema do banco: tabelas, travas (gatilhos) e permissões (RLS) |
| `supabase/tests/` | Testes das travas e permissões num Postgres em memória (`npm run test:db`) |
| `src/` | O app (telas em `src/pages`) |
| `scripts/importar_tabela_servicos.py` | Lê a aba SERVIÇOS do orçamento e gera o CSV de tarefas e preços |
| `dados/` | CSVs gerados localmente — **fora do Git** (o repositório é público) |

## Segurança

O código é público; os dados não. Tudo que importa é garantido **no banco**:
- quem não está liberado na tabela `usuarios` não lê nada;
- o líder só vê e lança nas obras dele; salário só de quem trabalhou nas obras dele;
- o mesmo item (obra + tarefa + local) não passa de 100%;
- um colaborador não tem duas tarefas abertas nem horários sobrepostos;
- só o gestor aprova; nada é apagado; tudo vai para `historico`.

## Primeira configuração (uma vez)

1. **Supabase**: criar o projeto (região São Paulo). Em *Authentication → Sign In / Providers → Email*,
   desligar **Confirm email**. Copiar *Project URL* e *anon public key* (Project Settings → API).
2. **Banco**: aplicar `supabase/migrations/*.sql` (`npx supabase db push` ou colar no SQL Editor).
3. **Primeiro gestor**: em *Authentication → Users → Add user*, criar `luis@atarefando.app` com senha e
   *Auto Confirm*. Depois, no SQL Editor:
   ```sql
   insert into usuarios (id, nome, login, perfil)
   select id, 'Luis', 'luis', 'gestor' from auth.users where email = 'luis@atarefando.app';
   ```
4. **Local**: copiar `.env.example` para `.env.local` e preencher. `npm install` e `npm run dev`.
5. **GitHub Pages**: no repositório, *Settings → Pages → Source: GitHub Actions*; em *Settings → Secrets and
   variables → Actions → Variables*, criar `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`. Cada push na `main` publica.

## Importar a tabela de preços de uma obra

```bash
python scripts/importar_tabela_servicos.py "<orçamento ou tabela ajustada>.xlsx" WGS dados/precos_WGS.csv
```
No app: *Obras → (obra) → Tarefas e preços → Importar tabela de preços*. Cadastre as torres antes, se a tabela
tiver preço por torre (Now Laguna: Torre A, B, C).
