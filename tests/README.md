# Testes locais

Esta pasta não faz parte do site publicado. Serve para testar o painel da agência e as funções da base de dados
sem tocar no projeto Supabase real.

O que é testado:

- `occupancy.sql`: a função `admin_set_occupancy` (mudança individual ↔ duplo), numa base de dados PostgreSQL local
  com o esquema de `supabase/`.
- `live_admin.test.js`: o `index.html` real, no browser, ligado à base de dados local através de `shim.js`
  (imita a API REST do Supabase, com as mesmas regras de acesso por perfil).
- `panel_extras.test.js`: no `index.html` real, a pesquisa e os filtros das reservas, a exportação Excel,
  a conta corrente por hotel (tabela privada `hotel_accounts`), a rooming list, os prazos,
  os pagamentos registados à mão (MB WAY e outros), as transferências em atraso e a faturação.
- `emails.test.js`: os emails ao cliente da função `notify` (sem enviar nada), com as condições gerais nas 4 línguas.
- `build_terms.js`: gera `supabase/functions/notify/terms.ts` a partir das condições do `index.html`. Correr depois de mudar
  as condições e publicar de novo a função `notify`; com `--check` só confirma se estão iguais.
- `demo.test.js`: o `demo.html` (alteração de ocupação, dados guardados no browser, páginas públicas com 3 hotéis).

## Como correr

Precisa de PostgreSQL 16 ou superior, Node.js e Playwright com Chromium.

```bash
# 1. Base de dados local temporária (porta 54329, socket em /tmp/pgrun)
PGB=/usr/lib/postgresql/16/bin
mkdir -p /tmp/pgtest /tmp/pgrun && chown postgres:postgres /tmp/pgtest /tmp/pgrun
runuser -u postgres -- $PGB/initdb -D /tmp/pgtest -A trust -U postgres
runuser -u postgres -- $PGB/pg_ctl -D /tmp/pgtest -o "-p 54329 -c listen_addresses='' -k /tmp/pgrun" -l /tmp/pgrun/pg.log -w start

# 2. Esquema: objetos de apoio do Supabase + migrações do repositório
P="psql -h /tmp/pgrun -p 54329 -U postgres -v ON_ERROR_STOP=1 -q"
$P -c "create database jn"
$P -d jn -f tests/stubs.sql
for f in supabase/001_schema.sql supabase/002_seed.sql supabase/003_new_ref_search_path.sql; do $P -d jn -f $f; done
grep -v "create extension if not exists pg_net" supabase/004_notify_emails.sql | $P -d jn -f -
for f in supabase/005_i18n_es_fr.sql supabase/006_vilagale.sql supabase/007_admin_set_occupancy.sql supabase/008_hotel_accounts.sql supabase/009_payments_invoices.sql; do $P -d jn -f $f; done
$P -d jn -c "grant usage on schema public to anon, authenticated; grant all on all tables in schema public to anon, authenticated; grant all on all sequences in schema public to anon, authenticated;"

# 3. Testes da função (tudo é desfeito no fim)
$P -d jn -f tests/occupancy.sql | grep -E "PASS|FAIL"

# 4. Testes no browser
cd tests && npm install && cd ..
node tests/shim.js &                                   # API local na porta 8790
node tests/live_admin.test.js "$PWD"
node tests/panel_extras.test.js "$PWD"
git show 429af7a:demo.html > /tmp/old-demo.html        # demo antiga, para o teste dos dados guardados
node tests/demo.test.js "$PWD" /tmp/old-demo.html
node tests/build_terms.js --check
node tests/emails.test.js                              # Node 22.6 ou superior
```

Cada teste escreve `PASS` ou `FAIL` por verificação e termina com `ALL PASSED` quando está tudo certo.
Os dados de teste usam endereços `example.com`; o email de administrador é lido da tabela `admins` local.
