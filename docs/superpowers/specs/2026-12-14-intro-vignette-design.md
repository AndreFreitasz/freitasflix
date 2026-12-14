# Vinheta de abertura (3,5 s) — design

Data: 2026-12-14 · Aprovado na conversa (André aprovou a prévia "encaixe" com pincelada, 3,5 s, F sem risco; "pode publicar").

## Intenção
Toda vez que um **episódio ou filme** começa, tocar uma vinheta curta da marca, como Netflix/HBO: FREITAS montando letra por letra, o F roxo encaixando por último com um grave forte, uma pincelada roxa atravessando "REITAS" (o F fica 100% visível) e a logo parada meio segundo antes de escurecer.

## Regras (do André)
- Aparece em **todos** os episódios e filmes, **inclusive na maratona** (episódio emendando no próximo).
- Som grave e marcante. Sem botão de pular (é curta).
- Todos os aparelhos que usam a interface web: navegador, celular, Fire TV (player web), TV Samsung.

## Não-objetivos / anti-objetivos
- Não tocar em músicas, trailers, TV ao vivo, livros ou fotos.
- **Não** repetir a vinheta quando o mesmo título só troca de fluxo (áudio, qualidade, legenda queimada, pulo num vídeo convertido pelo servidor) — isso seria irritante e quebraria o "continuar de onde parou".
- Não atrasar o título mais do que o necessário: o título carrega **por baixo** enquanto a vinheta toca.
- Não mexer nos arquivos da biblioteca.

## Abordagens
1. **Tocar o vídeo da vinheta (MP4 com som) por cima do player — escolhida.** Fica idêntico à prévia aprovada, um arquivo (~0,3 MB), igual em todo aparelho.
2. Recriar a animação em CSS/JS: mais trabalho, risco de diferir da prévia e de engasgar na TV.
3. "Intros" do Jellyfin (modo cinema): só filmes, vira item no histórico, soma tempo de carregamento.

## Design
- **Arquivo:** `src/assets/freitas/intro.mp4`, 1920×1080, 30 fps, 3,5 s, H.264 + AAC, `+faststart`. Gerado por `brand/intro.py` (copiado do gerador da prévia, com escala para 1080p) a partir de `brand/reitas.png` e da logo.
- **Quem leva vinheta:** `shouldPlayIntro(item)` em `src/apps/freitas/intro.ts`: `MediaType === 'Video'` e `Type` é `Movie` ou `Episode`.
- **Onde se decide:** em `playbackmanager.js`, no início de um título (`playAfterBitrateDetect`, caminho de item do servidor), `streamInfo.freitasIntro = shouldPlayIntro(item)`. O caminho de troca de fluxo (`changeStream`/`changeStreamToUrl`) não define a marca, então não toca.
- **Como toca:** `playIntro()` em `intro.ts` cria uma camada em tela cheia (fundo preto, acima de tudo, inclusive do carregamento) com um `<video playsinline>` da vinheta; tenta tocar com som e, se o navegador bloquear som automático, toca sem som. Resolve quando termina, quando dá erro ou depois de no máximo 5 s; aí a camada some com um fade curto.
- **Segurar o título:** um "portão" (`createIntroGate()` em `intro.ts`, lógica pura e testada). O player HTML5 (`htmlVideoPlayer/plugin.js`) começa a vinheta logo depois de criar o elemento de vídeo e segue carregando o título normalmente. Se o título começar a tocar antes da vinheta acabar, o portão o pausa e silencia; quando a vinheta termina, devolve o som original e dá play. Se o título for parado/fechado durante a vinheta, a camada é removida.

## O que fica para quem implementa
- Nomes internos, desde que sigam os vizinhos. Testes de unidade para `shouldPlayIntro` e para o portão; o resto por build/sintaxe e verificação visual.

## Limites conhecidos
- Em navegadores que bloqueiam som automático sem toque (ex.: Safari no iPhone na maratona), a vinheta toca sem som.
- Fire TV configurado para o player nativo (ExoPlayer) não passa pelo player web: sem vinheta.
- TV Samsung/LG (Tizen/webOS): muitas têm um só decodificador de vídeo, então lá o título só começa a carregar depois da vinheta (decisão do Claude após a revisão final); nos outros aparelhos ele carrega por baixo.
- iPhone em tela cheia nativa na maratona: a camada da vinheta fica escondida pelo player do sistema; ouve-se a vinheta com o título parado por ~3,5 s.
