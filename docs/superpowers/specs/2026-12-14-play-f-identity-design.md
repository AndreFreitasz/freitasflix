# Identidade Play-F — design curto

Data: 2026-12-14 · Aprovado na conversa (André escolheu "o play-f" entre três conceitos).

## Intenção
Trocar a marca "+" do Freitas+ por um **F** em toda a identidade, para a marca conversar com o roxo do app (inspiração HBO Max). No header, a logo vira a palavra **FREITAS** em que o F é a nova marca roxa; o "+" sai.

## A marca
**Play-F**: F de cantos arredondados em que o braço do meio é o próprio botão de play (um triângulo apontando para a direita, preso à haste). Preenchimento em degradê roxo diagonal `#d8b4fe → #a855f7 → #7c3aed → #4338ca`. Desenho-mestre em SVG (viewBox 100×100), de onde saem todos os PNGs.

## Onde muda
- Logo do header (`logo.png`, `logo-large.png`): F roxo + "REITAS" em branco (as letras atuais), fundo transparente, F com a mesma altura das letras. `Header.tsx` recebe as novas proporções.
- Marca sozinha (`icon-transparent.png`, `favicon.png`, `favicon.ico`): o F sobre transparente. O carregamento usa `icon-transparent.png`, então passa a mostrar o F sem mudança de código.
- Ícones com fundo (touch icons, Tizen `icon.png`, Android `ic_launcher*` em todas as densidades): F sobre o fundo preto-violeta com brilho roxo vindo de cima; cada arquivo mantém o formato que tinha (quadrado, quadrado arredondado ou círculo).
- Banner do Fire TV (`freitas_banner.png`, 320×180): a nova logo FREITAS centralizada no fundo escuro.

## Fora do escopo
- O nome do app ("Freitas+") nos sistemas da TV e do celular não muda.
- Nenhuma mudança de comportamento.

## Abordagens consideradas
Monolito (F sólido com play recortado), Itálico (F inclinado com brilho) e Play-F. Escolhido Play-F: lê como letra e como "play", funciona pequeno.

## Decisões do Claude
- O desenho-mestre e o gerador ficam em `brand/` no repositório, para regenerar os PNGs se a marca mudar.
- Os PNGs são renderizados no Chrome a partir do SVG (antialias e degradê iguais em todos os tamanhos).
