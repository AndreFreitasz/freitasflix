# Legendas: externa em português como padrão + preparação noturna — design curto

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

- **Preparar as legendas internas antes** (opção C, aprovada após o teste de
  13/12): toda madrugada, a ponte pede ao Jellyfin as legendas internas de texto de
  cada filme/episódio, para que a extração (que lê o arquivo inteiro pelo USB) já
  tenha acontecido quando alguém for assistir.

## Evidência (teste de 13/12)
House of the Dragon S01E05 (WEB-DL 2160p, sem legenda externa): ao pedir uma legenda
interna, o Jellyfin extraiu as 12 legendas de texto do arquivo numa só leitura
(`SubtitleEncoder: ffmpeg subtitle extraction completed ... /config/data/data/subtitles/...`)
e só então a legenda apareceu. Ao reabrir, foi instantâneo (cache do servidor). Ou seja,
a demora é a primeira extração, e pedir **uma** legenda interna prepara **todas**.

## Não-objetivos
- Mudar as preferências de legenda do usuário no Jellyfin.
- Preparar legendas de imagem (PGS/VobSub): não são extraídas como texto.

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

## Preparação noturna (C)
- Janela: começa às 4h (depois da geração de quadros das 3h) e não começa itens novos
  depois das 8h; horários configuráveis (`SUBTITLE_PREP_HOUR`, `SUBTITLE_PREP_END_HOUR`).
- Um item por vez (o gargalo é o HD USB). Para cada filme/episódio com legenda interna
  de texto, pede essa legenda ao Jellyfin (`/Videos/{id}/{fonte}/Subtitles/{índice}/Stream.srt`);
  já preparados respondem do cache, rápido. Itens já confirmados na noite anterior são
  pulados (memória da ponte).
- Precisa de uma chave de API do Jellyfin (`JELLYFIN_API_KEY`); sem ela, a preparação
  fica desligada e a ponte avisa uma vez no log.
- Falha em um item não para os outros; registra no log.

## Abordagens consideradas
- **A. O Freitas+ escolhe ao dar play (escolhida).** Uma função pura
  `preferredSubtitleIndex(streams)` + um ponto único no player
  (`playAfterBitrateDetect` do `playbackManager`) que cobre todos os jeitos de começar,
  inclusive o próximo episódio automático; a página do título usa a mesma função para
  mostrar a legenda certa.
- B. Ajustar preferências do usuário no Jellyfin: o servidor respeita a marcação
  "padrão" de dentro do arquivo, então a externa seguiria perdendo. Descartada.
- C. A + pré-extração das internas pela ponte. **Escolhida junto com A** depois do teste:
  sem ela, títulos sem legenda externa continuariam demorando na primeira vez.

## Decisões deixadas ao construtor
- Onde exatamente pendurar a função (arquivo novo em `src/apps/freitas/` reutilizado
  pelo player legado).
- Testes: unitários da função pura (vitest) e do ponto de decisão no player.
