/** The soldier talks to the base by radio. What is heard is what comes out of the small speaker at the other end. */

/** Seconds between pressing the button and speaking, and of noise after letting it go. */
export const KEY = { before: 0.14, after: 0.2 };
/** Loudness of the noise when the button is pressed, under the voice, and when it is let go. */
const HISS = { press: 0.3, under: 0.05, release: 0.26 };
/** How hard the voice is pushed into the microphone. */
const DRIVE = 4.5;
const LOUDNESS = 0.37;

const noises = new WeakMap<BaseAudioContext, AudioBuffer>();

/** Static, with a crackle now and then. */
function staticOf(context: BaseAudioContext): AudioBuffer {
  const made = noises.get(context);
  if (made) return made;
  const { sampleRate } = context;
  const buffer = context.createBuffer(1, sampleRate * 3, sampleRate);
  const data = buffer.getChannelData(0);
  let crackle = 0;
  for (let i = 0; i < data.length; i++) {
    if (Math.random() < 9 / sampleRate) crackle = 2 + Math.random() * 3;
    crackle *= 1 - 300 / sampleRate;
    data[i] = (Math.random() * 2 - 1) * (0.8 + crackle);
  }
  noises.set(context, buffer);
  return buffer;
}

/** A small speaker: no lows, no highs, and it breaks up when someone shouts. Connect to `input`, and `output` to the rest. */
export function createRadio(context: BaseAudioContext): { input: AudioNode; output: AudioNode } {
  const filter = (type: BiquadFilterType, frequency: number, q: number, gain = 0) => {
    const node = context.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.Q.value = q;
    node.gain.value = gain;
    return node;
  };
  const input = filter('highpass', 430, 0.8);
  // Everything at about the same loudness, as a radio does, so whispers and shouts both get through.
  const level = context.createDynamicsCompressor();
  level.threshold.value = -28;
  level.ratio.value = 6;
  level.attack.value = 0.003;
  level.release.value = 0.12;
  const rough = context.createWaveShaper();
  const curve = new Float32Array(1025);
  // Not the same up and down, which is what makes it harsh instead of only loud.
  for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i - 512) / 512) * DRIVE + 0.25) - Math.tanh(0.25);
  rough.curve = curve;
  rough.oversample = '2x';
  const output = context.createGain();
  output.gain.value = LOUDNESS;
  input.connect(filter('highpass', 430, 0.7)).connect(filter('peaking', 1750, 0.9, 7)).connect(level).connect(rough)
    .connect(filter('lowpass', 3000, 0.8)).connect(filter('lowpass', 3300, 0.7)).connect(filter('highpass', 350, 0.7)).connect(output);
  return { input, output };
}

/** The noise of a line on the air from `start` to `end`, with the button pressed and let go. Goes in after the radio. */
export function transmit(context: BaseAudioContext, start: number, end: number, to: AudioNode): AudioScheduledSourceNode {
  const source = context.createBufferSource();
  source.buffer = staticOf(context);
  source.loop = true;
  const band = context.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 2100;
  band.Q.value = 0.6;
  const level = context.createGain();
  const { gain } = level;
  const released = end - KEY.after;
  gain.setValueAtTime(HISS.press, start);
  gain.setTargetAtTime(HISS.under, start + 0.03, 0.02);
  gain.setValueAtTime(HISS.release, released);
  // Cut short, as the receiver does when nobody is there.
  gain.setValueAtTime(0, end - 0.005);
  source.connect(band).connect(level).connect(to);
  source.onended = () => level.disconnect();
  source.start(start, Math.random() * 2);
  source.stop(end);
  return source;
}
