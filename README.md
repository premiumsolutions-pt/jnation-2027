# Jnation 2027 · Stays

Site de reservas de alojamento para a Jnation 2027 (Coimbra, 24–27 maio 2027). Pangea, Lda · RNAVT 2887.

- `index.html`: site público + painel da agência (`#admin`), ligado ao Supabase (projeto `jnation-2027`).
- `demo.html`: versão de demonstração com dados de exemplo (sem base de dados).
- `supabase/`: esquema da base de dados e funções (pagamento por cartão via Stripe Checkout, só cartão).

Pagamentos: transferência direta para o IBAN da agência (desconto configurável) ou cartão via Stripe.
Chaves secretas da Stripe NUNCA ficam neste repositório: são guardadas como segredos no Supabase.
