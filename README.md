# Hype Secreto

Site de amigo secreto com criptografia ponta a ponta (E2EE) dos dados de entrega e tamanhos, chat anônimo e painel `/admin` sem spoilers.

## Como funciona a criptografia

Todo o código de criptografia está isolado em `src/shared/crypto.ts` usando apenas Web Crypto API (`RSA-OAEP-256` + `AES-256-GCM`):

1. **Cadastro (Fase 1):** o navegador gera um par RSA-2048 (`public_key`, `private_key`) ou aceita uma `chave_publica` PEM gerada externamente pelo participante (modo BYOK).
2. **Proteção da chave privada (modo automático):** da senha simples de login, o navegador deriva duas chaves independentes (`PBKDF2-SHA256`, 250k iterações): `authVerifier` vai para o servidor e `keyWrapKey` fica somente no navegador para cifrar/decifrar a chave privada em `AES-256-GCM`.
3. **Sorteio (Fase 2):** disparado no `/admin` sem exibir os pares sorteados na tela.
4. **Envio de endereço:** o servidor entrega ao participante apenas a chave pública anônima de quem o tirou. O navegador cifra o JSON de endereço + tamanhos em `AES-256-GCM` e cifra a chave AES com a chave pública RSA-OAEP de quem o tirou. O banco salva somente o pacote cifrado.
5. **Leitura:** somente a chave privada de quem tirou consegue descriptografar o pacote (automaticamente no navegador ou colando/rodando offline no modo BYOK).

## Rodar localmente

```bash
bun install
bun run db:up
cp .env.example .env
```

Gere os hashes SHA-256 da senha grandona do site e da senha de admin e cole no `.env`:

```bash
bun run hash:password "sua-senha-grandona-aqui"
bun run hash:password "sua-senha-admin-aqui"
```

Aplique as migrations e inicie em modo dev:

```bash
bun run db:migrate
bun run dev
```

- Frontend: `http://localhost:5173`
- Admin: `http://localhost:5173/admin`
- API: `http://localhost:8812`

## Deploy (Dokploy + Hostinger)

A infraestrutura em `infra/main.tf` segue o padrão do `hypeinvest`:

1. Crie o repositório `amigo-secreto` no GitHub e faça push na branch `main`.
2. Copie `infra/.env.example` para `infra/.env` e preencha os tokens e hashes.
3. Carregue o `.env` e execute:

```bash
cd infra
set -a && source .env && set +a
terraform init
terraform plan
terraform apply
```

## Conta restrita no Dokploy para auditoria

Para que os participantes possam verificar que o container rodando em produção corresponde ao código do repositório sem vazar a tabela `draws` (quem tirou quem) nem o chat:

1. No painel do Dokploy, acesse **Settings -> Users -> Invite User** e crie uma conta de membro (`Member`).
2. Na edição de permissões desse usuário (**Permissions**):
   - Habilite acesso **somente ao projeto `amigo-secreto`**.
   - Selecione **apenas a aplicação `amigo-secreto`** (para visualizar repositório, branch, commits/deployments e logs).
   - **Deixe desmarcado** o serviço `amigo-secreto-db` (Postgres), criação/remoção de serviços, acesso a Docker/Traefik e edição de variáveis de ambiente.
3. No próprio site, o selo **E2EE** no topo exibe o hash do commit deployado (`/api/build-meta`, gravado via `SOURCE_COMMIT` no build Docker), permitindo conferir contra o GitHub.
