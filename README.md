# Zombie Game (Blood)

O mesmo jogo de `../zombie-game`, com todas as regras e a física escritas em [Blood](https://github.com/anomalyco/blood)
e compiladas para WebAssembly. O navegador só desenha (Three.js), lê teclado e mouse e mostra as telas.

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
  `map.blood` a geração dos mapas e `flow.blood` o caminho até o jogador.
- `sim/exports.blood` e `src/sim.ts`: a ponte. As colunas de um lado precisam bater com as do outro.
- `src/assets/`: modelos 3D (GLB) e texturas. Para trocar um modelo, substitua o arquivo mantendo o nome.
  O soldado e os zumbis precisam trazer uma animação de andar. O jogo ajusta o tamanho sozinho.
- `src/render/models.ts`: carrega e prepara os modelos. `horde.ts` anima a horda na placa de vídeo.
- `src/render/street.ts`: a avenida, com chão, prédios, carros, contêineres, barreiras e mato.
- `src/render/view.ts`: câmera, efeitos e a luz de dia e de noite (`LIGHTS`). `isNight` escolhe as fases noturnas.

No modo de desenvolvimento, `__game.jump(12)` no console pula para a fase 12 durante uma partida.

O Blood ainda é pré-alfa e muda sem compatibilidade. Ao atualizar, rode `blood rewrite --to X.Y.Z` e `npm test`.
