# Watchlist e sinopse completa — design

Data: 2026-12-13 · Aprovado na conversa (André): "perfeito, ao terminar de assistir, pode remover sozinho".

## Intenção

1. **Sinopse completa.** Nas páginas de título (biblioteca e Descobrir) a sinopse é cortada em 4 linhas com "…" mesmo sobrando espaço. O André quer ler sempre a sinopse inteira, com visual moderno e minimalista, sem corte no meio.
2. **Watchlist.** Hoje a aba "Favoritos" mistura o ♥ do Jellyfin com a "Minha lista" (uma playlist do Jellyfin), e só guarda o que já está baixado. O André quer guardar títulos para assistir depois direto do Descobrir, baixados ou não, numa aba **Watchlist** que substitui Favoritos. Vale para todos os aparelhos (web, celular, Fire TV, TV Samsung) — todos usam a mesma interface.

## Objetivos

- Sinopse inteira nas duas páginas de título, em todos os tamanhos de tela.
- Uma Watchlist por usuário do Jellyfin, igual em todos os aparelhos, que aceita filmes e séries do Descobrir (TMDB) e da biblioteca.
- Botão **+** (adicionar/remover da Watchlist) na página de título do Descobrir, na página de título da biblioteca e no banner do Início.
- Aba **Watchlist** no menu no lugar de Favoritos.
- Item terminado de assistir sai sozinho da Watchlist.
- O que hoje está na "Minha lista" e nos ♥ (filmes e séries) entra na Watchlist sozinho, uma vez por usuário.

## Fora do escopo

- Ordenar ou reorganizar a Watchlist manualmente; compartilhar listas entre usuários.
- Episódios avulsos na Watchlist (só filmes e séries).
- Apagar a playlist "Minha lista" ou os ♥ no Jellyfin (a migração só copia).

## Anti-objetivos (seria falha mesmo funcionando)

- Abrir o app ou a aba ficar mais lento de forma perceptível (servidor de 3,7 GB; a ponte já tem cache de 3 min da biblioteca).
- Perder itens da Watchlist ao atualizar a ponte (o `freitas-update.sh` sobrescreve o `.mjs`) ou ao reiniciar o container.
- Na TV, a sinopse longa esconder os botões ou quebrar a navegação pelo controle.

## Restrições

- A ponte continua sem dependências (Node builtins + `fetch`), textos em português.
- Sem a ponte configurada (`hasBridge` falso) o app se comporta como hoje: a aba continua "Favoritos" com Minha lista + ♥.
- Não publicar sem perguntar (push no `freitas` publica para todos os aparelhos).

## Abordagens consideradas

1. **Arquivo JSON na ponte, por usuário (escolhida).** A ponte já autentica o usuário pelo token do Jellyfin e já sabe, para cada título TMDB, se está na biblioteca, baixando ou não (`stateFor`). Guardar `/app/watchlist.json` (pasta `/DATA/AppData/freitas-bridge`, já montada) dá a mesma lista em todos os aparelhos e aceita o que não está baixado.
2. **Playlist do Jellyfin (como a Minha lista de hoje).** Não aceita títulos que não estão no servidor — não atende o pedido.
3. **localStorage no aparelho.** Cada aparelho teria uma lista diferente — não atende "todos os dispositivos".

## Design

### Sinopse (frontend)

- `.fp-hero__syn--wide` (usada em `routes/titulo.tsx` e `routes/catalogo.tsx`) deixa de cortar: sem `-webkit-line-clamp`/`overflow: hidden`, `display: block`, `max-width` de leitura (~u(640)), `text-wrap: pretty`, cor um pouco mais suave que o título e entrelinha confortável. A classe base `.fp-hero__syn` do banner rotativo do Início continua com 3 linhas (decisão do Claude: o banner troca sozinho e tem altura fixa).
- A sinopse dos episódios (`.fp-ep__syn`) não muda.
- TV: a página de título já rola; os botões continuam alcançáveis pelo controle. Verificar o layout em 1920×1080 com uma sinopse longa.

### Watchlist na ponte (`bridge/freitas-bridge.mjs`)

- **Arquivo:** `WATCHLIST_FILE` (padrão: `watchlist.json` na mesma pasta do `.mjs`). Formato: `{ "users": { "<jellyfinUserId>": { "migrated": bool, "items": [ { "type": "movie"|"tv", "tmdbId": n, "addedAt": iso } ] } } }`. Lido uma vez na subida (arquivo ausente = vazio; arquivo inválido = log e começa vazio sem sobrescrever até a primeira gravação, guardando uma cópia `.bad`). Gravado de forma atômica (arquivo temporário + rename), em fila, para gravações concorrentes não se perderem.
- **`GET /api/watchlist`** → `{ migrated, items: CatalogItem[] }` em ordem de `addedAt` (mais recente primeiro). Cada item vem com título, pôster, ano e o mesmo estado do Descobrir (`library` / `partial` / `downloading` + progresso / `none`), reaproveitando a montagem de itens e `stateFor`. Detalhes TMDB vêm do cache existente.
  - **Auto-remoção:** para os itens com `jellyfinId`, uma única consulta `/Items?Ids=…&userId=…&EnableUserData=true` (token do usuário). Sai da lista (e do arquivo, antes da resposta) o item que foi **terminado depois de entrar na Watchlist**: `UserData.Played === true` e `UserData.LastPlayedDate` posterior ao `addedAt`. Assim, adicionar um título já visto antes não o faz sumir na hora (decisão do Claude).
    - Filme: assistido até o fim.
    - Série: o Jellyfin marca a série como assistida quando todos os episódios no servidor foram vistos. Ela só sai se também não houver mais episódios a caminho: estado `library` e não `ongoing` (série ainda no ar), `partial` ou `downloading` (decisão do Claude: quem está em dia com uma série que continua quer continuar vendo-a na lista).
- **`POST /api/watchlist`** `{ type, tmdbId, on }` → adiciona (sem duplicar) ou remove; responde `{ on }`.
- **`POST /api/watchlist/import`** `{ items: [{ type, tmdbId }] }` → adiciona os que faltam e marca `migrated: true` para o usuário. Chamado uma vez pelo app.
- **`GET /api/watchlist/ids`** (leve) → `{ ids: ["movie:123", "tv:456"] }` para o app saber se o + está marcado sem montar a lista inteira.

### Frontend

- `bridge.ts`: hooks `useWatchlist()`, `useWatchlistIds()`, `useToggleWatchlist()` (atualização otimista; invalida as duas consultas).
- **Botão +** (mesmo visual do + atual, ícone check quando marcado, rótulo "Adicionar à Watchlist" / "Remover da Watchlist"):
  - `catalogo.tsx`: na fileira de ações.
  - `titulo.tsx` e `Hero.tsx`: troca a Minha lista pela Watchlist, usando `ProviderIds.Tmdb` do item (`Movie` → movie, `Series` → tv). Item sem TMDB id: o botão some. O botão ♥ sai da página de título.
  - Sem ponte: mantém o comportamento de hoje (Minha lista + ♥).
- **Menu** (`Header.tsx`): com ponte, "Favoritos" vira **Watchlist** (ícone de marcador, `#/home?tab=watchlist`; `tab=favoritos` continua abrindo a mesma aba).
- **Aba Watchlist** (`home.tsx`):
  - Fileira **"Para assistir"**: itens com `jellyfinId` (`library`/`partial`); o card abre a página do título da biblioteca.
  - Fileira **"Ainda não baixados"**: os demais; o card abre a página do Descobrir; selo "Baixando 42%" quando `downloading`.
  - "Continuar assistindo" continua embaixo.
  - Vazio: "Sua Watchlist está vazia. Use o + num título para guardar."
  - **Migração:** se `migrated` for falso, o app lê a Minha lista e os ♥ (filmes e séries com TMDB id; episódio favorito vira a série dele), chama `/api/watchlist/import` uma vez e recarrega. Itens já assistidos (`UserData.Played`) não são importados (decisão do Claude).
- Cards reaproveitam o card do Descobrir (pôster TMDB) para manter o visual.

## O que fica para quem implementar

- Nome e posição exatos dos componentes novos, desde que sigam os padrões dos arquivos vizinhos.
- Testes: lógica pura (armazenamento, add/remove, import, auto-remoção, escrita atômica) com vitest na ponte; o resto por build e verificação de sintaxe, como nas tarefas anteriores.
