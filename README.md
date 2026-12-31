# Zombie Game (Blood)

Um jogo de zumbis visto de cima, para o navegador, com todas as regras e a física escritas em
[Blood](https://github.com/anomalyco/blood) e compiladas para WebAssembly. O navegador só desenha (Three.js), lê teclado e mouse e mostra as telas.

## Rodar

Precisa do Blood 0.0.28 em `~/.blood`, do Clang 16+ e do `wasm-ld` (do pacote `lld` ou do Rust, que o script encontra sozinho).

```bash
npm install
npm run dev     # compila o Blood e abre o jogo em desenvolvimento
npm test        # testes das regras em Blood e da ponte com o navegador
npm run build   # versão final em dist/
```

Depois de mudar um arquivo `.blood` com o jogo aberto, rode `npm run build:sim` e recarregue a página.

## Onde mexer

- `sim/config.blood`: todos os números de balanceamento.
- `sim/rank.blood`: ranks, custos e ganhos de PR.
- `sim/sim.blood`: regras da partida. `crowd.blood` é a colisão da horda, `corpse.blood` a queda dos corpos,
  `medkit_tests.blood`, `minigun_tests.blood` e os outros `*_tests.blood` são os testes, `map.blood` a geração dos mapas e `flow.blood` o caminho até o jogador.
- `sim/exports.blood` e `src/sim.ts`: a ponte. As colunas de um lado precisam bater com as do outro.
- `src/assets/`: modelos 3D (GLB) e texturas. Para trocar um modelo, substitua o arquivo mantendo o nome.
  O soldado e os zumbis precisam trazer uma animação de andar. O jogo ajusta o tamanho sozinho.
- `src/render/models.ts`: carrega e prepara os modelos. `horde.ts` anima a horda na placa de vídeo.
- `src/render/street.ts`: a avenida, com chão, prédios, carros, contêineres, barreiras e mato.
- `src/sound.ts`: os sons e a música, com o volume de cada um. Os arquivos ficam em `src/assets/sounds/`:
  `menu.mp3` e `match.mp3` são as músicas.
- `src/ui.ts` e `src/style.css`: HUD, menus, a contagem de PR do fim da partida e a animação de subir de nível.
  Os emblemas dos ranks, a arte do menu e a chapa de metal ficam em `src/assets/ui/`, e os cursores do mouse em
  `src/assets/cursors/`. Um cursor maior que 32 px some perto das bordas da janela no Chrome.
- `src/storage.ts`: o progresso salvo no `localStorage`: PR, recorde, volumes e a partida em andamento, que continua do
  começo da fase, no mesmo mapa.
- `src/render/view.ts`: câmera (a área em que o soldado anda sem ela se mexer, `FREE_*`, os tremores e a aproximação na morte), efeitos e a luz de dia e de noite (`LIGHTS`). `isNight`, em
  `src/phase.ts`, escolhe as fases noturnas.

No modo de desenvolvimento, `__game.jump(12)` no console pula para a fase 12 durante uma partida.

O Blood ainda é pré-alfa e muda sem compatibilidade. Ao atualizar, rode `blood rewrite --to X.Y.Z` e `npm test`.

## Metralhadora

Cada zumbi morto enche a barra de fúria, e cada golpe levado tira metade dela. Com a barra cheia, uma metralhadora cai
perto do jogador e espera 20 segundos. Ela atira mais rápido e mais forte, mas deixa o soldado mais lento e quebra depois
de 300 tiros. Só atirar gasta a arma. A cada metralhadora pega na partida, a próxima pede mais 15 mortes.
Os números ficam em `sim/config.blood`.

## Créditos

As imagens, os modelos 3D, as músicas e a maior parte dos efeitos sonoros foram gerados com IA, no [Higgsfield](https://higgsfield.ai).
As fontes são Barlow Condensed e Saira Stencil One, com licença OFL.

## Licença

Todos os direitos reservados. O código está aqui só para leitura: não é permitido usar, copiar, modificar nem distribuir
o jogo ou os materiais dele sem autorização por escrito. Os termos completos estão em [LICENSE](LICENSE).
