import backdrop from './assets/ui/menu.webp?url';

/** Where who sees the picture can play. */
const ADDRESS = 'marcos-venicius.github.io/zombie-game-blood';
const WIDTH = 1080;
const HEIGHT = 1350;
const INK = '#e9e4d8';
const MUTED = '#a39d8f';

export interface Achievement {
  /** Like "Subiu de nível". */
  title: string;
  /** Like "Ouro 3". */
  name: string;
  emblem: string;
  color: string;
  /** How many are filled, and of how many. */
  pips: [number, number];
  facts: [string, string][];
}

async function load(url: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

/** Draws the achievement as a PNG, in the 4:5 shape social networks show whole. */
export async function draw({ title, name, emblem, color, pips, facts }: Achievement): Promise<Blob> {
  const stencil = (size: number) => `400 ${size}px 'Saira Stencil One'`;
  const plain = (size: number, weight = 500) => `${weight} ${size}px 'Barlow Condensed'`;
  const fonts = [stencil(40), plain(40), plain(40, 700)].map((font) => document.fonts.load(font));
  const [scene, badge] = await Promise.all([load(backdrop), load(emblem), ...fonts]);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const g = canvas.getContext('2d')!;
  const middle = WIDTH / 2;

  const cover = Math.max(WIDTH / scene.naturalWidth, HEIGHT / scene.naturalHeight);
  const [w, h] = [scene.naturalWidth * cover, scene.naturalHeight * cover];
  g.drawImage(scene, (WIDTH - w) * 0.7, (HEIGHT - h) / 2, w, h);
  const shade = g.createRadialGradient(middle, 560, 80, middle, 560, 900);
  shade.addColorStop(0, 'rgb(8 9 9 / 0.62)');
  shade.addColorStop(1, 'rgb(4 4 4 / 0.95)');
  g.fillStyle = shade;
  g.fillRect(0, 0, WIDTH, HEIGHT);

  // The same rays of the screen in the game.
  g.save();
  g.translate(middle, 500);
  const glow = g.createRadialGradient(0, 0, 0, 0, 0, 720);
  glow.addColorStop(0, color);
  glow.addColorStop(1, 'transparent');
  g.fillStyle = glow;
  g.globalAlpha = 0.24;
  for (let i = 0; i < 20; i++) {
    const at = (i / 20) * Math.PI * 2;
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, 720, at, at + 0.087);
    g.fill();
  }
  g.restore();

  const write = (text: string, x: number, y: number, font: string, fill: string) => {
    g.font = font;
    g.fillStyle = fill;
    g.fillText(text, x, y);
  };
  g.textAlign = 'center';
  write('ZOMBIE GAME', middle, 118, stencil(64), INK);

  g.save();
  g.shadowColor = '#000';
  g.shadowBlur = 50;
  g.shadowOffsetY = 20;
  const size = 620 / Math.max(badge.naturalWidth, badge.naturalHeight);
  const [bw, bh] = [badge.naturalWidth * size, badge.naturalHeight * size];
  g.drawImage(badge, middle - bw / 2, 490 - bh / 2, bw, bh);
  g.restore();

  write(title, middle, 870, plain(46), INK);
  g.save();
  g.shadowColor = color;
  g.shadowBlur = 40;
  write(name, middle, 990, stencil(128), color);
  g.restore();

  const [done, all] = pips;
  for (let i = 0; i < all; i++) {
    g.fillStyle = i < done ? color : 'rgb(255 255 255 / 0.16)';
    g.fillRect(middle - (all * 82 - 12) / 2 + i * 82, 1030, 70, 20);
  }

  facts.forEach(([what, value], i) => {
    const x = middle + (i - (facts.length - 1) / 2) * 300;
    write(value, x, 1168, stencil(62), INK);
    write(what, x, 1212, plain(36), MUTED);
  });
  write(ADDRESS, middle, 1302, plain(34, 700), MUTED);

  return new Promise((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error('empty picture'))), 'image/png'));
}
