# WATERFIX AI — projeto completo (MVP)

Aplicação web responsiva com cadastro/login, créditos, editor com pincel para selecionar a região, processamento por OpenAI Images API e checkout via Mercado Pago.

## Importante

- O editor foi pensado para imagens próprias ou para as quais o usuário tenha autorização expressa. Não use para apagar créditos, assinaturas, marcas de fotógrafos, bancos de imagem ou avisos de direitos de terceiros sem permissão.
- A aplicação está entregue com integrações reais preparadas, mas **não existe processamento de IA nem cobrança real até você inserir suas próprias credenciais** no `.env`.
- O cadastro novo recebe 1 crédito de teste. Cada edição bem-sucedida consome 1 crédito.
- Este MVP usa um arquivo JSON como banco local e não está pronto para receber clientes em produção. Antes de publicar, troque por banco gerenciado, configure HTTPS, rate limit, backups, armazenamento privado, validação de webhook e termos/privacidade.

## Rodar no computador ou Termux

Requer Node.js 20 ou superior.

```bash
cd waterfix-ai
cp .env.example .env
npm install
npm start
```

Abra `http://localhost:3000` no navegador do próprio aparelho.

## Ativar IA

1. Crie uma chave de API na plataforma OpenAI.
2. Abra `.env` e preencha `OPENAI_API_KEY=...`.
3. Reinicie o servidor (`Ctrl+C` e `npm start`).

A rota usa `gpt-image-1` no endpoint de edição de imagens. O uso da API pode gerar custos separados do pacote de créditos vendido pelo site. Defina limites e monitore o consumo antes de oferecer a clientes.

## Ativar Pix / Mercado Pago

1. Configure uma aplicação no Mercado Pago e obtenha o Access Token.
2. Publique o site em um domínio com HTTPS.
3. No `.env`, configure `MERCADOPAGO_ACCESS_TOKEN=...` e `BASE_URL=https://seu-dominio.com`.
4. Configure a URL de notificação `/api/mercadopago/webhook` no painel do Mercado Pago.
5. Teste com credenciais de teste antes de ativar pagamentos reais.

O site cria uma preferência de checkout. O webhook consulta o pagamento diretamente na API do Mercado Pago e só então credita a conta. Não compartilhe seu Access Token.

## Estrutura

- `server.js` — API, autenticação, créditos, processamento e checkout.
- `public/index.html` — interface.
- `public/style.css` — identidade visual responsiva.
- `public/app.js` — editor, autenticação e integração da interface.
- `data/db.json` — criado automaticamente com os usuários e pagamentos.
- `uploads/` — arquivos temporários removidos após o processamento.

## Segurança antes de produção

Este projeto é um MVP demonstrativo. Para produção, implemente banco de dados PostgreSQL, rate limiting, proteção CSRF conforme arquitetura, logs sem dados sensíveis, política de retenção/exclusão, verificação de assinatura do webhook, limites por usuário, fila de processamento, moderação/validação de conteúdo e termos de uso/LGPD. Não coloque chaves no frontend nem no repositório.
