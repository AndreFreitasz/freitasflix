# Legenda externa em português como padrão — design curto

## Intenção
A família assiste legendado. Hoje, quando ninguém escolhe a legenda, quem decide é o
servidor, e ele costuma ficar com uma legenda *interna* (muitas vezes a "Forçado", que o
lançamento marca como padrão). Legendas internas demoram a abrir na primeira vez: o
Jellyfin lê o arquivo inteiro (dezenas de GB pelo USB) para extraí-las. A legenda externa
(o `.srt` que o Bazarr baixa) abre na hora. Objetivo: **abrir sempre com a legenda externa
em português quando existir uma**, o que também resolve a demora.

## Objetivos
- Ao dar play sem escolher legenda, usar a legenda externa em português, se houver.
- Vale para todos os jeitos de começar a assistir: botão Assistir da página do título,
  episódio da lista, cartões ("Continuar assistindo"), destaque da Home e o **próximo
  episódio que começa sozinho**.
- Igual na TV Samsung, na Fire TV e no celular (todos usam o mesmo player web).
- A página do título mostra, no seletor de legenda, a legenda que de fato vai tocar.

## Não-objetivos
- Pré-extrair legendas internas no servidor (opção C, descartada por ora).
- Mudar as preferências de legenda do usuário no Jellyfin.

## Anti-objetivos (seria falha mesmo "funcionando")
- Passar por cima de uma escolha feita à mão: se a pessoa escolheu uma legenda (ou
  "Desligada") na página do título ou no player, essa escolha vale.
- Ligar legenda quando a pessoa desligou no episódio anterior e o próximo começa sozinho.

## Regra
Ao começar a tocar um item:
1. Se a legenda foi escolhida explicitamente (página do título), usa ela.
2. Se a escolha "lembrada" do item anterior é *desligada* (-1), mantém desligada.
3. Senão, se o item tem legenda **externa** em português, usa ela. Entre várias: prefere
   a não forçada, depois a que não é para deficiência auditiva, depois pt-BR.
4. Senão, segue o comportamento atual (escolha lembrada ou padrão do servidor).

"Português" = código de idioma `pt`, `pt-BR`, `pt-PT`, `por`, `pob`, `ptb` (sem
diferenciar maiúsculas).

## Abordagens consideradas
- **A. O Freitas+ escolhe ao dar play (escolhida).** Uma função pura
  `preferredSubtitleIndex(streams)` + um ponto único no player
  (`playAfterBitrateDetect` do `playbackManager`) que cobre todos os jeitos de começar,
  inclusive o próximo episódio automático; a página do título usa a mesma função para
  mostrar a legenda certa.
- B. Ajustar preferências do usuário no Jellyfin: o servidor respeita a marcação
  "padrão" de dentro do arquivo, então a externa seguiria perdendo. Descartada.
- C. A + pré-extração das internas pela ponte após o download. Mais custo; adiada.

## Decisões deixadas ao construtor
- Onde exatamente pendurar a função (arquivo novo em `src/apps/freitas/` reutilizado
  pelo player legado).
- Testes: unitários da função pura (vitest) e do ponto de decisão no player.
